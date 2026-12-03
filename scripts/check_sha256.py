#!/usr/bin/env python3
"""Flag qualified JDK SHA-256 constructor calls with a literal algorithm name.

This source check also matches examples in comments. It does not resolve static
imports or computed algorithm names.
"""

import argparse
import re
import sys
from pathlib import Path

JAVA_SOURCES = Path("src/main/java")
IMPLEMENTATION = JAVA_SOURCES / "com/csust/eyediagnosis/common/Sha256.java"
CONSTRUCTION = re.compile(r'\bMessageDigest\s*\.\s*getInstance\s*\(\s*"SHA-?256"', re.IGNORECASE)


def check(root: Path) -> list[str]:
    implementation = root / IMPLEMENTATION
    if not implementation.is_file():
        return [f"{IMPLEMENTATION}: shared SHA-256 implementation is missing"]

    errors = []
    for path in sorted((root / JAVA_SOURCES).rglob("*.java")):
        if path == implementation:
            continue
        source = path.read_text(encoding="utf-8")
        for match in CONSTRUCTION.finditer(source):
            line = source.count("\n", 0, match.start()) + 1
            errors.append(f"{path.relative_to(root)}:{line}: use common.Sha256")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", default=".", type=Path)
    errors = check(parser.parse_args().root)
    for error in errors:
        print(error, file=sys.stderr)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
