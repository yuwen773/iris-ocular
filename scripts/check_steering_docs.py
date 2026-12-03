#!/usr/bin/env python3
"""Check steering references against Flyway configuration and controller routes.

CLAUDE.md links the active Flyway directory without caching its highest version.
Its frozen MySQL head and controller index retain the existing drift checks.

Usage:
    python3 scripts/check_steering_docs.py [repo_root]
"""

import argparse
import re
import sys
from pathlib import Path

STEERING = (Path("CLAUDE.md"), Path("AGENTS.md"))
TRUTH_SOURCE = Path("CLAUDE.md")
RESOURCES = Path("src/main/resources")
APPLICATION = RESOURCES / "application.yml"
LEGACY_MIGRATIONS = RESOURCES / "db/migration"
CONTROLLERS = Path("src/main/java/com/csust/eyediagnosis")

HEAD_PATTERN = re.compile(r"Current head is\s+V?([0-9]+)")
MAPPING_PATTERN = re.compile(r'@RequestMapping\("(/[^"]+)"\)')
FLYWAY_LOCATION = re.compile(
    r"^    locations: *(?:\$\{SPRING_FLYWAY_LOCATIONS:classpath:(db/[\w/-]+)\}"
    r"|classpath:(db/[\w/-]+)) *$",
    re.M,
)
SCHEMA_REFERENCE = re.compile(r"^Schema: `([^\n`]+)/V\*\.sql`", re.M)
DATABASE_NAVIGATION = re.compile(r"^- 改数据库 →[^\n]+$", re.M)


def migration_head(root: Path, directory: Path):
    versions = []
    for path in (root / directory).glob("V*.sql"):
        match = re.match(r"V([0-9]+)__", path.name)
        if match:
            versions.append(int(match.group(1)))
    if not versions:
        return None, f"{directory}: no versioned migrations found"
    return max(versions), None


def active_migrations(root: Path):
    config = root / APPLICATION
    if not config.is_file():
        return None, f"{APPLICATION}: missing Spring configuration"
    # Support the repository's single-document, nested YAML layout. Fail closed
    # on extra documents or dotted keys that can override the nested default.
    text = "\n".join(line for line in config.read_text(encoding="utf-8").splitlines()
                     if not line.lstrip().startswith("#")) + "\n"
    if (re.search(r"^---(?:\s|$)|^\s*(?:spring\.flyway|flyway\.locations)\b", text, re.M)
            or len(re.findall(r"^spring:", text, re.M)) != 1
            or len(re.findall(r"^  flyway:", text, re.M)) != 1):
        return None, f"{APPLICATION}: expected single-document nested spring.flyway configuration"
    block = re.search(r"^spring:\n((?:^[ \t]+[^\n]*\n|^\n)*)", text, re.M)
    flyway = re.search(r"^  flyway:\n((?:^    [^\n]*\n|^\n)*)", block.group(1), re.M) if block else None
    matches = FLYWAY_LOCATION.findall(flyway.group(1)) if flyway else []
    if len(matches) != 1:
        return None, f"{APPLICATION}: expected one spring.flyway.locations default"
    placeholder, literal = matches[0]
    path = RESOURCES / (placeholder or literal)
    if path == LEGACY_MIGRATIONS:
        return None, f"{APPLICATION}: Flyway defaults to the frozen MySQL migrations"
    _, error = migration_head(root, path)
    return path, error


def controller_paths(root: Path):
    paths = set()
    for path in (root / CONTROLLERS).rglob("*Controller.java"):
        for value in MAPPING_PATTERN.findall(path.read_text(encoding="utf-8")):
            paths.add("/api" + value)
    if not paths:
        return None, f"{CONTROLLERS}: no @RequestMapping paths found"
    return paths, None


def check(root: Path):
    errors = []
    head, error = migration_head(root, LEGACY_MIGRATIONS)
    if error:
        errors.append(error)
    active, error = active_migrations(root)
    if error:
        errors.append(error)
    paths, error = controller_paths(root)
    if error:
        errors.append(error)
    if errors:
        return errors

    heads = {}
    for doc in STEERING:
        file = root / doc
        if not file.is_file():
            errors.append(f"{doc}: missing steering file")
            continue
        text = file.read_text(encoding="utf-8")
        found = HEAD_PATTERN.search(text)
        if doc == TRUTH_SOURCE:
            references = SCHEMA_REFERENCE.findall(text)
            if references != [active.as_posix()]:
                errors.append(f"{doc}: expected Schema reference `{active.as_posix()}/V*.sql`")
            navigation = DATABASE_NAVIGATION.findall(text)
            if any("(#database-postgresql-18--pgvector)" not in link or "db/" in link
                   for link in navigation):
                errors.append(f"{doc}: database navigation must point to the Database section")
            # Keep the archived MySQL head consistent with its directory.
            if not found:
                errors.append(f"{doc}: no `Current head is V<n>` statement")
            else:
                heads[doc] = int(found.group(1))
                if heads[doc] != head:
                    errors.append(
                        f"{doc}: states V{heads[doc]}, but migrations reach V{head}"
                    )
            documented = {value.rstrip("/") for value in re.findall(r"/api/[A-Za-z0-9_/-]+", text)}
            missing = sorted(paths - documented)
            if missing:
                errors.append(f"{doc}: missing controller paths {missing}")
        elif found:
            # A pointer file may still state a head, but then it must agree.
            heads[doc] = int(found.group(1))
            if heads[doc] != head:
                errors.append(
                    f"{doc}: states V{heads[doc]}, but migrations reach V{head}"
                )

    if len(set(heads.values())) > 1:
        errors.append(f"steering files disagree on migration head: {heads}")
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", default=".", type=Path)
    args = parser.parse_args()
    errors = check(args.root.resolve())
    if errors:
        for error in errors:
            print(f"steering docs gate failed: {error}", file=sys.stderr)
        return 1
    print("steering docs gate passed: Flyway references, frozen MySQL head and controllers match")
    return 0


if __name__ == "__main__":
    sys.exit(main())
