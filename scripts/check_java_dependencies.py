#!/usr/bin/env python3
"""Check Java package direction using explicit imports in production source."""

import argparse
import re
import sys
from collections import defaultdict
from pathlib import Path

SOURCE = Path("src/main/java/com/csust/eyediagnosis")
IMPORT = re.compile(r"^[ \t]*import\s+(?:static\s+)?com\.csust\.eyediagnosis\.(\w+)\.", re.M)


def package_edges(root: Path):
    edges = defaultdict(set)
    for path in (root / SOURCE).rglob("*.java"):
        if path.parent == root / SOURCE:
            continue
        owner = path.relative_to(root / SOURCE).parts[0]
        text = path.read_text(encoding="utf-8")
        for dependency in IMPORT.findall(text):
            if dependency != owner:
                edges[owner, dependency].add(path.relative_to(root))
    return edges


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", type=Path, default=Path("."))
    parser.add_argument("--print-graph", action="store_true")
    args = parser.parse_args()
    if not (args.root / SOURCE / "exception" / "ErrorCode.java").is_file():
        print("Java dependency check requires the production source tree", file=sys.stderr)
        return 1

    edges = package_edges(args.root)
    if args.print_graph:
        for owner, dependency in sorted(edges):
            print(f"{owner} -> {dependency}")
    backwards = edges.get(("exception", "common"), set()) | edges.get(("exception", "controller"), set())
    for path in sorted(backwards):
        print(f"{path}: exception types must not depend on response construction or HTTP adapters", file=sys.stderr)
    return 1 if backwards else 0


if __name__ == "__main__":
    sys.exit(main())
