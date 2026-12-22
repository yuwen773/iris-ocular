import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_steering_docs import check


class SteeringDocsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.write("src/main/resources/db/migration/V1__fixture.sql", "-- fixture")
        self.write("src/main/resources/db/postgresql/V7__fixture.sql", "-- fixture")
        self.write("src/main/resources/application.yml",
                   "spring:\n  flyway:\n    locations: ${SPRING_FLYWAY_LOCATIONS:classpath:db/postgresql}\n")
        self.write("AGENTS.md", "See `CLAUDE.md`")

    def write(self, relative, text):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def test_minimal_steering_doc_without_cached_endpoints_passes(self):
        self.write("CLAUDE.md", "# CLAUDE.md\nPG line.\n")
        self.assertEqual([], check(self.root))

    def test_stale_schema_reference_fails(self):
        self.write("CLAUDE.md", "Schema: `src/main/resources/db/migration/V*.sql`\n")
        self.assertTrue(any("expected Schema reference" in error for error in check(self.root)))

    def test_new_active_version_does_not_require_doc_edit(self):
        self.write("CLAUDE.md", "Schema: `src/main/resources/db/postgresql/V*.sql`\n")
        self.write("src/main/resources/db/postgresql/V8__fixture.sql", "-- fixture")
        self.assertEqual([], check(self.root))

    def test_legacy_flyway_default_fails(self):
        self.write("CLAUDE.md", "# CLAUDE.md\n")
        self.write("src/main/resources/application.yml",
                   "spring:\n  flyway:\n    locations: classpath:db/migration\n")
        self.assertTrue(any("frozen MySQL migrations" in error for error in check(self.root)))

    def test_missing_active_migrations_fail(self):
        self.write("CLAUDE.md", "# CLAUDE.md\n")
        (self.root / "src/main/resources/db/postgresql/V7__fixture.sql").unlink()
        self.assertTrue(any("no versioned migrations found" in error for error in check(self.root)))

    def test_later_yaml_document_cannot_override_nested_default(self):
        self.write("CLAUDE.md", "# CLAUDE.md\n")
        path = "src/main/resources/application.yml"
        self.write(path, (self.root / path).read_text(encoding="utf-8")
                   + "---\nspring:\n  flyway:\n    locations: classpath:db/migration\n")
        self.assertTrue(any("single-document" in error for error in check(self.root)))

    def test_database_navigation_cannot_embed_a_migration_path(self):
        self.write("CLAUDE.md", "- 改数据库 → `src/main/resources/db/migration/V*.sql`。\n")
        self.assertTrue(any("database navigation" in error for error in check(self.root)))

    def test_broken_path_reference_fails(self):
        self.write("CLAUDE.md", "Read `docs/does-not-exist.md` before coding.\n")
        self.assertTrue(any("broken path reference" in error for error in check(self.root)))

    def test_markdown_checks_local_targets_with_fragments(self):
        self.write("CLAUDE.md", "[Missing](docs/missing.md#verify) [External](https://example.org/readme.md)\n")
        self.assertEqual(["CLAUDE.md: broken path reference `docs/missing.md`"], check(self.root))

    def test_markdown_checks_titled_angle_and_reference_links(self):
        self.write("docs/Real Guide.md", "# Guide")
        self.write("CLAUDE.md",
                   '[Title](docs/missing.md "title") [Angle](<docs/Missing Guide.md#verify>)\n'
                   '[Present](<docs/Real Guide.md> "guide") [Reference][notes]\n\n'
                   '[notes]: docs/reference.md "Notes"\n')
        self.assertEqual(
            [f"CLAUDE.md: broken path reference `{path}`"
             for path in ("docs/Missing Guide.md", "docs/missing.md", "docs/reference.md")],
            check(self.root),
        )

    def test_retired_origin_ui_reference_fails(self):
        self.write("CLAUDE.md", "Compare against origin/ui.\n")
        self.assertTrue(any("origin/ui" in error for error in check(self.root)))


if __name__ == "__main__":
    unittest.main()
