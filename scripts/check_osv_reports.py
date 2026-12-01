#!/usr/bin/env python3
"""Require OSV reports to contain a package inventory for each requested manifest."""

import json
import os
import sys
from pathlib import Path


def require_manifests(report: Path, expected: set[str]) -> None:
    document = json.loads(report.read_text(encoding="utf-8"))
    scanned = {
        Path(result["source"]["path"]).as_posix()
        for result in document["results"]
        if result["packages"]
    }
    missing = sorted(
        manifest for manifest in expected
        if not any(path == manifest or path.endswith("/" + manifest) for path in scanned)
    )
    if missing:
        raise ValueError(f"{report.name} did not scan: {', '.join(missing)}")
    print(f"{report.name} includes all {len(expected)} manifests")


def main() -> int:
    directory = Path(os.environ["OSV_REPORTS"])
    manifests = {
        line.removeprefix("--lockfile=")
        for line in os.environ["OSV_MANIFESTS"].splitlines()
    }
    try:
        if os.environ["GITHUB_EVENT_NAME"] == "pull_request":
            require_manifests(directory / "base.json", manifests)
        require_manifests(directory / "candidate.json", manifests)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"OSV scan evidence is incomplete: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
