#!/usr/bin/env python3
"""Flag plain Jackson construction assigned, passed as an argument, or used directly.

This source check permits explicitly configured chains. It is not a Java parser
and can also match examples in comment text or strings.
"""

import argparse
import re
import sys
from pathlib import Path

SOURCE = Path("src/main/java/com/csust/eyediagnosis")
OWNERS = {SOURCE / "utils/JsonUtils.java", SOURCE / "config/JsonConfig.java"}
PLAIN_MAPPER = re.compile(
    r"\bnew\s+(?:com\.fasterxml\.jackson\.databind\.)?ObjectMapper\s*\(\s*\)\s*"
    r"(?:[;),]|\.\s*(?:read\w+|write\w+|valueToTree|treeToValue|convertValue)\s*\()"
)


def check(root: Path) -> list[str]:
    return [
        f"{path.relative_to(root)}: reuse JsonUtils for Jackson defaults"
        for path in sorted((root / SOURCE).rglob("*.java"))
        if path.relative_to(root) not in OWNERS and PLAIN_MAPPER.search(path.read_text(encoding="utf-8"))
    ]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", type=Path, default=Path("."))
    args = parser.parse_args()
    if not all((args.root / owner).is_file() for owner in OWNERS):
        print("JSON default check requires JsonUtils and JsonConfig", file=sys.stderr)
        return 1
    errors = check(args.root)
    for error in errors:
        print(error, file=sys.stderr)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
