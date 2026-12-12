#!/usr/bin/env python3
"""Check steering docs and Flyway configuration for drift without forcing code caching.

Enforces:
1. `src/main/resources/application.yml` configures single-document nested
   `spring.flyway.locations` pointing to an active PostgreSQL directory (not frozen
   `db/migration`), and both migration directories contain versioned migrations.
2. Steering docs (`CLAUDE.md`, `AGENTS.md`) are present. If they choose to state a
   `Schema: <dir>/V*.sql` or frozen `Current head is V<n>` claim, the claim must agree
   with reality — omitting code-discoverable tables/heads is allowed.
3. Steering docs must not reference the retired `origin/ui` branch or cite broken
   repository markdown/script paths.

Usage:
    python3 scripts/check_steering_docs.py [repo_root]
"""

import argparse
import re
import sys
from pathlib import Path
from urllib.parse import unquote

if __package__:
    from .check_pg_contracts import LEGACY_MIGRATIONS, active_migrations
else:
    from check_pg_contracts import LEGACY_MIGRATIONS, active_migrations

STEERING = (Path("CLAUDE.md"), Path("AGENTS.md"))
TRUTH_SOURCE = Path("CLAUDE.md")
HEAD_PATTERN = re.compile(r"Current head is\s+V?([0-9]+)")
SCHEMA_REFERENCE = re.compile(r"^Schema: `([^\n`]+)/V\*\.sql`", re.M)
DATABASE_NAVIGATION = re.compile(r"^- 改数据库 →[^\n]+$", re.M)
DOC_PATH_LINK = re.compile(
    r"`((?:docs|scripts|web|miniapp|frontend|algorithm|contracts|src)/[A-Za-z0-9._/-]+\.(?:md|sh|py|sql|css|ts|tsx|json|yml|proto)|"
    r"(?:CLAUDE|AGENTS|CODING_STANDARDS|GLOSSARY|DESIGN|README)\.md)`"
)
MARKDOWN_DESTINATION = r"(?:<([^<>\r\n]+)>|((?:\\[()]|\([^()\s]*\)|[^()<>\s])+))"
MARKDOWN_TITLE = r"""(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^)\r\n]*\))"""
MARKDOWN_PATH_LINK = re.compile(r"\]\(\s*" + MARKDOWN_DESTINATION + r"(?:\s+" + MARKDOWN_TITLE + r")?\s*\)")
MARKDOWN_REFERENCE = re.compile(
    r"^ {0,3}\[[^\]\r\n]+\]:[ \t]*(?:\r?\n[ \t]*)?"
    + MARKDOWN_DESTINATION + r"(?:[ \t]+" + MARKDOWN_TITLE + r")?[ \t]*$", re.M,
)
EXTERNAL_OR_ANCHOR = re.compile(r"^(?:[A-Za-z][\w+.-]*:|/|#)")
LOCAL_UNTRACKED_ALLOWLIST = {
    "src/main/resources/application-dev.yml",
    "src/main/resources/application-local.yml",
    "CLAUDE.local.md",
}


def migration_head(root: Path, directory: Path):
    versions = []
    for path in (root / directory).glob("V*.sql"):
        match = re.match(r"V([0-9]+)__", path.name)
        if match:
            versions.append(int(match.group(1)))
    if not versions:
        return None, f"{directory}: no versioned migrations found"
    return max(versions), None


def check(root: Path):
    errors = []
    head, error = migration_head(root, LEGACY_MIGRATIONS)
    if error:
        errors.append(error)
    active, error = active_migrations(root)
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
        if "origin/ui" in text:
            errors.append(f"{doc}: references retired branch origin/ui")
        found = HEAD_PATTERN.search(text)
        if found:
            heads[doc] = int(found.group(1))
            if heads[doc] != head:
                errors.append(
                    f"{doc}: states V{heads[doc]}, but migrations reach V{head}"
                )
        if doc == TRUTH_SOURCE:
            references = SCHEMA_REFERENCE.findall(text)
            if references and references != [active.as_posix()]:
                errors.append(f"{doc}: expected Schema reference `{active.as_posix()}/V*.sql`")
            navigation = DATABASE_NAVIGATION.findall(text)
            if any("(#database-postgresql-18--pgvector)" not in link or "db/" in link
                   for link in navigation):
                errors.append(f"{doc}: database navigation must point to the Database section")
        refs = set(DOC_PATH_LINK.findall(text))
        for links in (MARKDOWN_PATH_LINK, MARKDOWN_REFERENCE):
            for angle, bare in links.findall(text):
                target = angle or bare
                if not EXTERNAL_OR_ANCHOR.match(target):
                    path = re.split(r"[?#]", target, maxsplit=1)[0]
                    if path:
                        refs.add(unquote(re.sub(r"\\([()])", r"\1", path)))
        for ref in sorted(refs):
            if ref in LOCAL_UNTRACKED_ALLOWLIST:
                continue
            if not (root / ref).exists():
                errors.append(f"{doc}: broken path reference `{ref}`")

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
    print("steering docs gate passed: Flyway config, optional claims, and referenced paths match")
    return 0


if __name__ == "__main__":
    sys.exit(main())
