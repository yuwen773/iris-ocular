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
        self.controller("controller/UserController.java", "/user")
        self.write("AGENTS.md", "See CLAUDE.md")

    def write(self, relative, text):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def controller(self, relative, endpoint):
        self.write("src/main/java/com/csust/eyediagnosis/" + relative,
                   '@RestController\n@RequestMapping("' + endpoint + '")\nclass Fixture {}')

    def docs(self, paths, schema="postgresql"):
        self.write("CLAUDE.md", f"Current head is V1\nSchema: `src/main/resources/db/{schema}/V*.sql`\n"
                   + "\n".join(f"| Controller | `{p}/*` | fixture |" for p in paths))

    def test_nested_controller_requires_its_own_documented_path(self):
        self.controller("agent/controller/AgentImageUploadController.java", "/agent/image")
        self.docs(["/api/user", "/api/agent"])
        self.assertTrue(any("/api/agent/image" in error for error in check(self.root)))
        self.docs(["/api/user", "/api/agent", "/api/agent/image"])
        self.assertEqual([], check(self.root))

    def test_longer_path_does_not_cover_a_prefix_endpoint(self):
        self.docs(["/api/users"])
        self.assertTrue(any("/api/user" in error for error in check(self.root)))

    def test_exact_documented_endpoint_passes(self):
        self.docs(["/api/user"])
        self.assertEqual([], check(self.root))

    def test_stale_schema_reference_fails(self):
        self.docs(["/api/user"], schema="migration")
        self.assertTrue(any("expected Schema reference" in error for error in check(self.root)))

    def test_new_active_version_does_not_require_doc_edit(self):
        self.docs(["/api/user"])
        self.write("src/main/resources/db/postgresql/V8__fixture.sql", "-- fixture")
        self.assertEqual([], check(self.root))

    def test_legacy_flyway_default_fails(self):
        self.docs(["/api/user"], schema="migration")
        self.write("src/main/resources/application.yml",
                   "spring:\n  flyway:\n    locations: classpath:db/migration\n")
        self.assertTrue(any("frozen MySQL migrations" in error for error in check(self.root)))

    def test_missing_active_migrations_fail(self):
        self.docs(["/api/user"])
        (self.root / "src/main/resources/db/postgresql/V7__fixture.sql").unlink()
        self.assertTrue(any("no versioned migrations found" in error for error in check(self.root)))

    def test_later_yaml_document_cannot_override_nested_default(self):
        self.docs(["/api/user"])
        path = "src/main/resources/application.yml"
        self.write(path, (self.root / path).read_text(encoding="utf-8")
                   + "---\nspring:\n  flyway:\n    locations: classpath:db/migration\n")
        self.assertTrue(any("single-document" in error for error in check(self.root)))

    def test_database_navigation_cannot_embed_a_migration_path(self):
        self.docs(["/api/user"])
        path = "CLAUDE.md"
        self.write(path, (self.root / path).read_text(encoding="utf-8")
                   + "\n- 改数据库 → `src/main/resources/db/migration/V*.sql`。\n")
        self.assertTrue(any("database navigation" in error for error in check(self.root)))


if __name__ == "__main__":
    unittest.main()
