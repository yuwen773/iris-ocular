#!/usr/bin/env python3
"""Enforce PostgreSQL + MyBatis Plus + Flyway contracts that previously lived in prose.

Checks:
1. `src/main/resources/application.yml` keeps Flyway on `db/postgresql` (not frozen
   `db/migration`), `map-underscore-to-camel-case: false`, and `stringtype=unspecified`
   on the default datasource URL.
2. Frozen MySQL history `src/main/resources/db/migration/` stays capped at V47.
3. Active PostgreSQL migrations `src/main/resources/db/postgresql/V*.sql` have unique
   version numbers (no duplicate V<n>__ collisions).
4. Active backend Java/SQL/Mapper sources contain zero non-comment calls to retired
   MySQL-only functions (`JSON_OBJECT(`, `JSON_ARRAY(`, `LAST_INSERT_ID(`).

With --base, compare migration history and new versions against the Git base.

Usage:
    python3 scripts/check_pg_contracts.py [repo_root] [--base GIT_REF]
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

RESOURCES = Path("src/main/resources")
APPLICATION = RESOURCES / "application.yml"
LEGACY_MIGRATIONS = RESOURCES / "db/migration"
PG_MIGRATIONS = RESOURCES / "db/postgresql"
FROZEN_MYSQL_MAX_VERSION = 47

MIGRATION_FILENAME = re.compile(r"V([0-9]+(?:[._][0-9]+)*)__.+\.sql")
FLYWAY_LOCATION = re.compile(
    r"^    locations: *(?:\$\{SPRING_FLYWAY_LOCATIONS:classpath:(db/[\w/-]+)\}"
    r"|classpath:(db/[\w/-]+)) *$",
    re.M,
)
FORBIDDEN_MYSQL_FN = re.compile(r"\b(JSON_OBJECT|JSON_ARRAY|LAST_INSERT_ID)\s*\(", re.IGNORECASE)
MYBATIS_CAMEL_CASE = re.compile(
    r"^mybatis-plus:\n(?:^[ \t]+[^\n]*\n|^\n)*?^  configuration:\n"
    r"(?:^    [^\n]*\n|^\n)*?^    map-underscore-to-camel-case:[ \t]*false[ \t]*(?:#.*)?$",
    re.M,
)
POSTGRES_URL = re.compile(
    r"^spring:\n(?:^[ \t]+[^\n]*\n|^\n)*?^  datasource:\n"
    r"(?:^    [^\n]*\n|^\n)*?^    url:[ \t]*(?:\$\{SPRING_DATASOURCE_URL:)?"
    r"jdbc:postgresql://[^\s}]*[?&]stringtype=unspecified(?=[&}\s]|$)",
    re.M,
)
ACTIVE_SCAN_DIRS = (
    Path("src/main/java"),
    Path("src/main/resources/db/postgresql"),
    Path("src/main/resources/mapper"),
)


def strip_comments(text: str, suffix: str) -> str:
    """Remove line/block comments while preserving line count."""
    if suffix == ".java":
        text = re.sub(r"/\*[\s\S]*?\*/", lambda m: "\n" * m.group(0).count("\n"), text)
        text = re.sub(r"//[^\n]*", "", text)
    elif suffix == ".sql":
        text = re.sub(r"/\*[\s\S]*?\*/", lambda m: "\n" * m.group(0).count("\n"), text)
        text = re.sub(r"--[^\n]*", "", text)
    elif suffix == ".xml":
        text = re.sub(r"<!--[\s\S]*?-->", lambda m: "\n" * m.group(0).count("\n"), text)
    return text


def migration_version(filename: str) -> tuple[int, ...] | None:
    match = MIGRATION_FILENAME.fullmatch(filename)
    if match is None:
        return None
    parts = [int(part) for part in re.split(r"[._]", match.group(1))]
    while len(parts) > 1 and parts[-1] == 0:
        parts.pop()
    return tuple(parts)


def active_migrations(root: Path) -> tuple[Path | None, str | None]:
    config = root / APPLICATION
    if not config.is_file():
        return None, f"{APPLICATION}: missing Spring configuration"
    text = "\n".join(line for line in config.read_text(encoding="utf-8").splitlines()
                     if not line.lstrip().startswith("#")) + "\n"
    if (re.search(r"^---(?:\s|$)|^\s*(?:spring\.flyway|flyway\.locations)\b", text, re.M)
            or len(re.findall(r"^spring:", text, re.M)) != 1
            or len(re.findall(r"^  flyway:", text, re.M)) != 1):
        return None, f"{APPLICATION}: expected single-document nested spring.flyway configuration"
    spring = re.search(r"^spring:\n((?:^[ \t]+[^\n]*\n|^\n)*)", text, re.M)
    flyway = re.search(r"^  flyway:\n((?:^    [^\n]*\n|^\n)*)", spring.group(1), re.M) if spring else None
    matches = FLYWAY_LOCATION.findall(flyway.group(1)) if flyway else []
    if len(matches) != 1:
        return None, f"{APPLICATION}: expected one spring.flyway.locations default"
    placeholder, literal = matches[0]
    path = RESOURCES / (placeholder or literal)
    if path == LEGACY_MIGRATIONS:
        return None, f"{APPLICATION}: Flyway defaults to the frozen MySQL migrations"
    if path != PG_MIGRATIONS:
        return None, f"{APPLICATION}: Flyway must default to {PG_MIGRATIONS.relative_to(RESOURCES).as_posix()}"
    if not any(migration_version(sql.name) for sql in (root / path).glob("V*.sql")):
        return None, f"{path}: no versioned migrations found"
    return path, None


def check_application_yml(root: Path) -> list[str]:
    path = root / APPLICATION
    if not path.is_file():
        return [f"{APPLICATION}: missing Spring configuration"]
    raw = "\n".join(
        line for line in path.read_text(encoding="utf-8").splitlines()
        if not line.lstrip().startswith("#")
    )
    errors: list[str] = []
    if not MYBATIS_CAMEL_CASE.search(raw):
        errors.append(f"{APPLICATION}: mybatis-plus.configuration.map-underscore-to-camel-case must be false")
    if not POSTGRES_URL.search(raw):
        errors.append(f"{APPLICATION}: PostgreSQL datasource URL must include stringtype=unspecified")
    _, flyway_error = active_migrations(root)
    if flyway_error:
        errors.append(flyway_error)
    return errors


def check_migrations(root: Path) -> list[str]:
    errors: list[str] = []
    legacy_dir = root / LEGACY_MIGRATIONS
    if legacy_dir.is_dir():
        for sql in sorted(legacy_dir.glob("V*.sql")):
            version = migration_version(sql.name)
            if version is not None and version > (FROZEN_MYSQL_MAX_VERSION,):
                errors.append(
                    f"{sql.relative_to(root).as_posix()}: frozen MySQL history cannot exceed V{FROZEN_MYSQL_MAX_VERSION}"
                )

    pg_dir = root / PG_MIGRATIONS
    if not pg_dir.is_dir():
        errors.append(f"{PG_MIGRATIONS}: missing active PostgreSQL migrations directory")
        return errors

    versions = []
    for sql in sorted(pg_dir.glob("V*.sql")):
        version = migration_version(sql.name)
        if version is not None:
            versions.append(version)
    if not versions:
        errors.append(f"{PG_MIGRATIONS}: no versioned PostgreSQL migrations found")
    else:
        counts = Counter(versions)
        dupes = sorted(v for v, c in counts.items() if c > 1)
        if dupes:
            names = ", ".join("V" + ".".join(map(str, version)) for version in dupes)
            errors.append(f"{PG_MIGRATIONS}: duplicate migration version(s) {names}")
    return errors


def check_migration_history(root: Path, base: str) -> list[str]:
    try:
        changes = subprocess.check_output(
            ["git", "diff", "--no-ext-diff", "--no-renames", "--name-status", "-z", base, "--",
             LEGACY_MIGRATIONS.as_posix(), PG_MIGRATIONS.as_posix()],
            cwd=root, stderr=subprocess.STDOUT, encoding="utf-8",
        ).rstrip("\0").split("\0")
        base_paths = subprocess.check_output(
            ["git", "ls-tree", "-rz", "--name-only", base, "--", PG_MIGRATIONS.as_posix()],
            cwd=root, stderr=subprocess.STDOUT, encoding="utf-8",
        ).rstrip("\0").split("\0")
    except subprocess.CalledProcessError as error:
        return [f"could not compare migration history with {base}: {error.output.strip()}"]

    versions = (migration_version(Path(path).name) for path in base_paths)
    base_head = max((version for version in versions if version is not None), default=None)
    errors = []
    for status, filename in zip(changes[::2], changes[1::2]):
        path = Path(filename)
        if path.is_relative_to(LEGACY_MIGRATIONS):
            errors.append(f"{filename}: frozen MySQL migration history cannot change")
            continue
        version = migration_version(path.name)
        if version is None:
            continue
        if status != "A":
            errors.append(f"{filename}: applied PostgreSQL migration cannot change; add a new version")
        elif base_head is not None and version <= base_head:
            highest = ".".join(map(str, base_head))
            errors.append(f"{filename}: new PostgreSQL migration version must be greater than V{highest}")
    return errors


def check_forbidden_mysql_functions(root: Path) -> list[str]:
    errors: list[str] = []
    for rel_dir in ACTIVE_SCAN_DIRS:
        directory = root / rel_dir
        if not directory.is_dir():
            continue
        for path in sorted(directory.rglob("*")):
            if not path.is_file() or path.suffix not in {".java", ".sql", ".xml"}:
                continue
            stripped = strip_comments(path.read_text(encoding="utf-8", errors="replace"), path.suffix)
            for match in FORBIDDEN_MYSQL_FN.finditer(stripped):
                lineno = stripped.count("\n", 0, match.start()) + 1
                errors.append(
                    f"{path.relative_to(root).as_posix()}:{lineno}: forbidden MySQL function "
                    f"{match.group(1)}() in PostgreSQL backend"
                )
    return errors


def check(root: Path, base: str = "") -> list[str]:
    errors: list[str] = []
    errors.extend(check_application_yml(root))
    errors.extend(check_migrations(root))
    if base:
        errors.extend(check_migration_history(root, base))
    errors.extend(check_forbidden_mysql_functions(root))
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", default=".", type=Path)
    parser.add_argument("--base", default="", help="check migration history against this Git ref")
    args = parser.parse_args()
    errors = check(args.root.resolve(), args.base)
    if errors:
        for error in errors:
            print(f"pg contracts gate failed: {error}", file=sys.stderr)
        return 1
    history = "migration history checked" if args.base else "migration snapshot checked"
    print(f"pg contracts gate passed: PostgreSQL config, {history}, and SQL dialect clean")
    return 0


if __name__ == "__main__":
    sys.exit(main())
