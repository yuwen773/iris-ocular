import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.check_web_design_rules import ADMIN_REDESIGN_MAX_LINES, check


class WebDesignRulesTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.write("web/src/styles/app.css", "::-webkit-scrollbar { width: 8px; }\n.ok { color: var(--signal-text); }\n")
        self.write("web/src/components/ScrollExpand.css", ".scroll-expand--scroller::-webkit-scrollbar { display: none; }\n")
        self.write(
            "web/src/styles/outline-none-baseline.json",
            json.dumps({"counts": {"web/src/styles/legacy.css": 1}}),
        )
        self.write("web/src/styles/legacy.css", ".a { outline: none; }\n")

    def write(self, rel: str, content: str):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def test_clean_tree_passes(self):
        self.assertEqual([], check(self.root))

    def test_scrollbar_outside_allowlist_fails(self):
        self.write("web/src/styles/page.css", ".x::-webkit-scrollbar { width: 4px; }\n")
        self.assertTrue(any("custom scrollbar rule forbidden" in e for e in check(self.root)))

    def test_only_scroll_expand_can_hide_the_scrollbar(self):
        for path in ("web/src/styles/page.css", "web/src/styles/app.css"):
            with self.subTest(path=path):
                original = self.root / path
                content = original.read_text(encoding="utf-8") if original.exists() else ""
                self.write(path, content + ".panel { scrollbar-width: none !important; }\n")
                self.assertTrue(any("custom scrollbar rule forbidden" in error for error in check(self.root)))
                self.write(path, content)
        self.write("web/src/components/ScrollExpand.css", ".pane { scrollbar-width: none; }\n")
        self.assertEqual([], check(self.root))

    def test_outline_budget_cannot_increase_or_add_a_file(self):
        subprocess.run(["git", "init", "-q", str(self.root)], check=True, capture_output=True)
        subprocess.run(["git", "add", "."], cwd=self.root, check=True, capture_output=True)
        subprocess.run(["git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                        "commit", "-qm", "baseline"], cwd=self.root, check=True, capture_output=True)
        baseline = "web/src/styles/outline-none-baseline.json"
        self.write(baseline, '{"counts": {}}')
        self.write("web/src/styles/legacy.css", ".a { outline: 1px solid; }\n")
        self.assertEqual([], check(self.root, "HEAD"))
        self.write(baseline, json.dumps({"counts": {"web/src/styles/legacy.css": 2, "web/src/styles/new.css": 1}}))
        self.write("web/src/styles/legacy.css", ".a { outline: none; } .b { outline: 0; }\n")
        self.write("web/src/styles/new.css", ".c { outline: none; }\n")
        errors = check(self.root, "HEAD")
        self.assertTrue(any("legacy.css" in error and "budget" in error for error in errors), errors)
        self.assertTrue(any("new.css" in error and "budget" in error for error in errors), errors)

    def test_signal_as_text_color_fails(self):
        self.write("web/src/styles/page.css", ".x { color: var(--signal); }\n")
        self.assertTrue(any("var(--signal) as text color" in e for e in check(self.root)))

    def test_multiline_signal_color_is_detected(self):
        self.write("web/src/styles/page.css", ".x {\n  color:\n    var( --signal )\n}\n")
        self.assertTrue(any("page.css:2: do not use" in e for e in check(self.root)))

    def test_outline_none_ratchet_blocks_growth_and_allows_shrink(self):
        self.write("web/src/styles/legacy.css", ".a { color: inherit; }\n")
        self.assertEqual([], check(self.root))
        self.write("web/src/styles/new.css", ".b { outline: none; }\n")
        self.assertTrue(any("exceeding baseline 0" in e for e in check(self.root)))

    def test_outline_none_in_comment_is_ignored(self):
        self.write("web/src/styles/new.css", "/* do not write outline: none */\n.b { color: inherit; }\n")
        self.assertEqual([], check(self.root))

    def test_outline_counts_declarations_instead_of_lines(self):
        self.write("web/src/styles/legacy.css", ".a { outline: none; } .b { outline:\n0px; }\n")
        self.assertTrue(any("outline:none/0 count is 2" in e for e in check(self.root)))

    def test_nonzero_fractional_outline_keeps_focus(self):
        self.write("web/src/styles/new.css", ".a { outline: 0.15rem solid currentColor; }\n")
        self.assertEqual([], check(self.root))

    def test_frozen_admin_redesign_growth_fails(self):
        self.write("web/src/styles/admin-redesign.css", "\n".join([".x {}"] * (ADMIN_REDESIGN_MAX_LINES + 1)))
        self.assertTrue(any("frozen legacy sheet grew" in e for e in check(self.root)))

    def test_retired_header_component_fails(self):
        self.write("web/src/components/SiteHeader.tsx", "export function SiteHeader() { return null }")
        self.assertTrue(any("retired header component forbidden" in e for e in check(self.root)))


if __name__ == "__main__":
    unittest.main()
