#!/usr/bin/env python3
"""Enforce mechanical Iris web design-system rules that previously lived in prose.

Rules enforced:
1. Single scrollbar system: `::-webkit-scrollbar` / `scrollbar-color` are allowed only in
   `web/src/styles/app.css` and `web/src/components/ScrollExpand.css`.
2. Signal orange contrast guard: `color: var(--signal)` is forbidden in all `web/src/**/*.css`
   (use `var(--signal-text)` for readable text).
3. Focus-ring ratchet: `outline: none` / `outline: 0` declarations in `web/src/**/*.css`
   must not exceed the checked-in debt baseline (`web/src/styles/outline-none-baseline.json`).
4. Frozen legacy layer: `web/src/styles/admin-redesign.css` must not grow beyond its
   frozen line budget (1971 lines).
5. Single top header: retired `BrandHeader.*` / `SiteHeader.*` components must not exist.

Usage:
    python3 scripts/check_web_design_rules.py [repo_root] [--base GIT_REF]
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

WEB_SRC = Path("web/src")
OUTLINE_BASELINE = Path("web/src/styles/outline-none-baseline.json")
ADMIN_REDESIGN_CSS = Path("web/src/styles/admin-redesign.css")
ADMIN_REDESIGN_MAX_LINES = 1971

ALLOWED_SCROLLBAR_FILES = {
    "web/src/styles/app.css",
    "web/src/components/ScrollExpand.css",
}
RETIRED_HEADERS = {"BrandHeader", "SiteHeader"}

SCROLLBAR_RE = re.compile(r"::-webkit-scrollbar|(?:^|[;{])\s*scrollbar-color\s*:", re.I)
HIDDEN_SCROLLBAR_RE = re.compile(r"(?:^|[;{])\s*(scrollbar-width\s*:\s*none)\b", re.I)
SIGNAL_TEXT_RE = re.compile(r"(?:^|[;{])\s*(color\s*:\s*var\(\s*--signal\s*\))\s*(?:!important\s*)?(?=[;}]|$)")
OUTLINE_NONE_RE = re.compile(r"(?:^|[;{])\s*outline\s*:\s*(?:none\b|0(?:\.0+)?(?:[a-z]+|%)?(?=\s|[;}!]|$))", re.I)


def strip_css_comments(text: str) -> str:
    return re.sub(r"/\*[\s\S]*?\*/", lambda m: " " + "\n" * m.group(0).count("\n"), text)


def check(root: Path, base: str = "") -> list[str]:
    src = root / WEB_SRC
    if not src.is_dir():
        return [f"{WEB_SRC}: missing web source tree"]

    baseline_path = root / OUTLINE_BASELINE
    if not baseline_path.is_file():
        return [f"{OUTLINE_BASELINE}: missing outline-none baseline file"]
    baseline_counts: dict[str, int] = json.loads(baseline_path.read_text(encoding="utf-8")).get("counts", {})

    errors: list[str] = []
    if base:
        try:
            previous = subprocess.check_output(
                ["git", "show", f"{base}:{OUTLINE_BASELINE.as_posix()}"],
                cwd=root, stderr=subprocess.STDOUT, encoding="utf-8",
            )
            previous_counts = json.loads(previous).get("counts", {})
        except (subprocess.CalledProcessError, ValueError):
            return [f"{OUTLINE_BASELINE}: could not read the outline budget at {base}"]
        for path, count in sorted(baseline_counts.items()):
            previous_count = previous_counts.get(path, 0)
            if count > previous_count:
                errors.append(f"{path}: outline budget must not increase from {previous_count} to {count}")

    for css in sorted(src.rglob("*.css")):
        rel = css.relative_to(root).as_posix()
        stripped = strip_css_comments(css.read_text(encoding="utf-8"))
        if rel not in ALLOWED_SCROLLBAR_FILES:
            for match in SCROLLBAR_RE.finditer(stripped):
                lineno = stripped.count("\n", 0, match.end()) + 1
                errors.append(f"{rel}:{lineno}: custom scrollbar rule forbidden outside app.css / ScrollExpand.css")
        if rel != "web/src/components/ScrollExpand.css":
            for match in HIDDEN_SCROLLBAR_RE.finditer(stripped):
                lineno = stripped.count("\n", 0, match.start(1)) + 1
                errors.append(f"{rel}:{lineno}: custom scrollbar rule forbidden: only ScrollExpand can hide it")
        for match in SIGNAL_TEXT_RE.finditer(stripped):
            lineno = stripped.count("\n", 0, match.start(1)) + 1
            errors.append(f"{rel}:{lineno}: do not use var(--signal) as text color; use var(--signal-text)")
        outline_hits = sum(1 for _ in OUTLINE_NONE_RE.finditer(stripped))
        allowed = baseline_counts.get(rel, 0)
        if outline_hits > allowed:
            errors.append(
                f"{rel}: outline:none/0 count is {outline_hits}, exceeding baseline {allowed} "
                "(preserve visible :focus-visible ring)"
            )

    redesign = root / ADMIN_REDESIGN_CSS
    if redesign.is_file():
        line_count = len(redesign.read_text(encoding="utf-8").splitlines())
        if line_count > ADMIN_REDESIGN_MAX_LINES:
            errors.append(
                f"{ADMIN_REDESIGN_CSS.as_posix()}: frozen legacy sheet grew to {line_count} lines "
                f"(max {ADMIN_REDESIGN_MAX_LINES}); put new styles in page/component stylesheets"
            )

    components_dir = src / "components"
    if components_dir.is_dir():
        for comp in sorted(components_dir.rglob("*.tsx")):
            if comp.stem in RETIRED_HEADERS:
                errors.append(
                    f"{comp.relative_to(root).as_posix()}: retired header component forbidden; reuse ProductHeader"
                )

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", default=".", type=Path)
    parser.add_argument("--base", default="", help="check the outline budget against this Git ref")
    args = parser.parse_args()
    errors = check(args.root.resolve(), args.base)
    if errors:
        for error in errors:
            print(f"web design rules gate failed: {error}", file=sys.stderr)
        return 1
    print("web design rules gate passed: scrollbars, signal contrast, outline ratchet, frozen legacy CSS, single header ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
