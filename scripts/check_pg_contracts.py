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

With --base, also compare migration history against the pull request base.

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

APPLICATION = Path("src/main/resources/application.yml")
LEGACY_MIGRATIONS = Path("src/main/resources/db/migration")
PG_MIGRATIONS = Path("src/main/resources/db/postgresql")
FROZEN_MYSQL_MAX_VERSION = 47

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
    if re.search(r"^\s*locations:.*classpath:db/migration\b", raw, re.M):
        errors.append(f"{APPLICATION}: spring.flyway.locations must not point to frozen db/migration")
    return errors


def check_migrations(root: Path) -> list[str]:
    errors: list[str] = []
    legacy_dir = root / LEGACY_MIGRATIONS
    if legacy_dir.is_dir():
        for sql in sorted(legacy_dir.glob("V*.sql")):
            match = re.match(r"V(\d+)__", sql.name)
            if match and int(match.group(1)) > FROZEN_MYSQL_MAX_VERSION:
                errors.append(
                    f"{sql.relative_to(root).as_posix()}: frozen MySQL history cannot exceed V{FROZEN_MYSQL_MAX_VERSION}"
                )

    pg_dir = root / PG_MIGRATIONS
    if not pg_dir.is_dir():
        errors.append(f"{PG_MIGRATIONS}: missing active PostgreSQL migrations directory")
        return errors

    versions = []
    for sql in sorted(pg_dir.glob("V*.sql")):
        match = re.match(r"V(\d+)__", sql.name)
        if match:
            versions.append(int(match.group(1)))
    if not versions:
        errors.append(f"{PG_MIGRATIONS}: no versioned PostgreSQL migrations found")
    else:
        counts = Counter(versions)
        dupes = sorted(v for v, c in counts.items() if c > 1)
        if dupes:
            errors.append(f"{PG_MIGRATIONS}: duplicate migration version(s) {dupes}")
    return errors


def check_migration_history(root: Path, base: str) -> list[str]:
    try:
        changes = subprocess.check_output(
            ["git", "diff", "--no-ext-diff", "--no-renames", "--name-status", "-z", base, "--",
             LEGACY_MIGRATIONS.as_posix(), PG_MIGRATIONS.as_posix()],
            cwd=root, stderr=subprocess.STDOUT, encoding="utf-8",
        ).rstrip("\0").split("\0")
    except subprocess.CalledProcessError as error:
        return [f"could not compare migration history with {base}: {error.output.strip()}"]

    errors = []
    for status, filename in zip(changes[::2], changes[1::2]):
        path = Path(filename)
        if path.is_relative_to(LEGACY_MIGRATIONS):
            errors.append(f"{filename}: frozen MySQL migration history cannot change")
        elif status != "A" and re.fullmatch(r"V\d+__.+\.sql", path.name):
            errors.append(f"{filename}: applied PostgreSQL migration cannot change; add a new version")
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
            for lineno, line in enumerate(stripped.splitlines(), 1):
                match = FORBIDDEN_MYSQL_FN.search(line)
                if match:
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
    print("pg contracts gate passed: PostgreSQL config, Flyway freeze/uniqueness, and SQL dialect clean")
    return 0


if __name__ == "__main__":
    sys.exit(main())
