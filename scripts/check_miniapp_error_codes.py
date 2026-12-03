#!/usr/bin/env python3
"""Check the miniapp's server error-code constants against Java ErrorCode."""

import argparse
import re
import sys
from pathlib import Path

JAVA_CODES = Path("src/main/java/com/csust/eyediagnosis/exception/ErrorCode.java")
MINIAPP_CODES = Path("miniapp/src/lib/errorCodes.ts")
SERVER_CODES = {
    "NOT_LOGIN": "NOT_LOGIN_ERROR",
    "FORBIDDEN": "FORBIDDEN_ERROR",
    "CANCELLED": "DIAGNOSIS_CANCELLED",
    "SYSTEM": "SYSTEM_ERROR",
}


def check(root: Path) -> list[str]:
    missing = [f"{path}: missing error code source" for path in (JAVA_CODES, MINIAPP_CODES)
               if not (root / path).is_file()]
    if missing:
        return missing

    java = (root / JAVA_CODES).read_text(encoding="utf-8")
    miniapp = (root / MINIAPP_CODES).read_text(encoding="utf-8")
    errors = []
    for client_name, java_name in SERVER_CODES.items():
        server_values = re.findall(rf"^\s*{java_name}\s*\(\s*(\d+)\s*,", java, re.M)
        client_values = re.findall(rf"^\s*{client_name}:\s*(-?\d+)\s*,", miniapp, re.M)
        if len(server_values) != 1:
            errors.append(f"{JAVA_CODES}: expected one {java_name} definition")
        elif client_values != server_values:
            errors.append(f"{MINIAPP_CODES}: expected {client_name} = {server_values[0]} from Java {java_name}")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", type=Path, default=Path("."))
    errors = check(parser.parse_args().root)
    for error in errors:
        print(error, file=sys.stderr)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
