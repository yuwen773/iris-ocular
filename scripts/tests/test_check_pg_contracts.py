import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.check_pg_contracts import check


class PgContractsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.write(
            "src/main/resources/application.yml",
            "spring:\n"
            "  datasource:\n"
            "    url: jdbc:postgresql://127.0.0.1:5432/iris?stringtype=unspecified\n"
            "  flyway:\n"
            "    locations: ${SPRING_FLYWAY_LOCATIONS:classpath:db/postgresql}\n"
            "mybatis-plus:\n"
            "  configuration:\n"
            "    map-underscore-to-camel-case: false\n",
        )
        self.write("src/main/resources/db/migration/V47__frozen.sql", "SELECT 1;")
        self.write("src/main/resources/db/postgresql/V1__init.sql", "SELECT 1;")
        self.write("src/main/java/com/csust/eyediagnosis/Demo.java", "class Demo {}")

    def write(self, rel: str, content: str):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def test_clean_tree_passes(self):
        self.assertEqual([], check(self.root))

    def test_camel_case_true_fails(self):
        self.write(
            "src/main/resources/application.yml",
            "spring:\n"
            "  datasource:\n"
            "    url: jdbc:postgresql://127.0.0.1:5432/iris?stringtype=unspecified\n"
            "  flyway:\n"
            "    locations: classpath:db/postgresql\n"
            "mybatis-plus:\n"
            "  configuration:\n"
            "    map-underscore-to-camel-case: true\n",
        )
        self.assertTrue(any("map-underscore-to-camel-case" in e for e in check(self.root)))

    def test_missing_stringtype_unspecified_fails(self):
        self.write(
            "src/main/resources/application.yml",
            "spring:\n"
            "  datasource:\n"
            "    url: jdbc:postgresql://127.0.0.1:5432/iris\n"
            "  flyway:\n"
            "    locations: classpath:db/postgresql\n"
            "mybatis-plus:\n"
            "  configuration:\n"
            "    map-underscore-to-camel-case: false\n",
        )
        self.assertTrue(any("stringtype=unspecified" in e for e in check(self.root)))

    def test_settings_outside_their_real_blocks_do_not_satisfy_the_gate(self):
        self.write(
            "src/main/resources/application.yml",
            "spring:\n"
            "  datasource:\n"
            "    url: jdbc:postgresql://127.0.0.1:5432/iris?other=stringtype=unspecified\n"
            "mybatis-plus:\n"
            "  configuration:\n"
            "    map-underscore-to-camel-case: true\n"
            "other:\n"
            "  configuration:\n"
            "    map-underscore-to-camel-case: false\n",
        )
        errors = check(self.root)
        self.assertTrue(any("stringtype=unspecified" in error for error in errors))
        self.assertTrue(any("map-underscore-to-camel-case" in error for error in errors))

    def test_new_legacy_mysql_migration_fails(self):
        self.write("src/main/resources/db/migration/V48__illegal.sql", "SELECT 1;")
        self.assertTrue(any("frozen MySQL history" in e for e in check(self.root)))

    def test_duplicate_pg_migration_version_fails(self):
        self.write("src/main/resources/db/postgresql/V1__collision.sql", "SELECT 1;")
        self.assertTrue(any("duplicate migration version" in e for e in check(self.root)))

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.root, check=True, capture_output=True)

    def test_history_allows_new_pg_version_and_rejects_rewrites(self):
        self.git("init", "--quiet")
        self.git("add", ".")
        self.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "baseline")
        self.write("src/main/resources/db/postgresql/V2__new.sql", "SELECT 2;")
        self.git("add", ".")
        self.assertEqual([], check(self.root, "HEAD"))
        self.write("src/main/resources/db/postgresql/V1__init.sql", "SELECT 3;")
        (self.root / "src/main/resources/db/migration/V47__frozen.sql").unlink()
        errors = check(self.root, "HEAD")
        self.assertTrue(any("applied PostgreSQL migration cannot change" in error for error in errors))
        self.assertTrue(any("frozen MySQL migration history cannot change" in error for error in errors))

    def test_new_pg_versions_must_follow_the_base_head(self):
        self.write("src/main/resources/db/postgresql/V11__latest.sql", "SELECT 1;")
        self.git("init", "--quiet")
        self.git("add", ".")
        self.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "baseline")
        self.write("src/main/resources/db/postgresql/V12_1__new.sql", "SELECT 1;")
        self.git("add", ".")
        self.assertEqual([], check(self.root, "HEAD"))
        self.write("src/main/resources/db/postgresql/V10_5__late.sql", "SELECT 1;")
        self.git("add", ".")
        self.assertTrue(any("V10_5__late.sql" in error and "greater than" in error
                            for error in check(self.root, "HEAD")))

    def test_equivalent_flyway_versions_are_duplicates(self):
        self.write("src/main/resources/db/postgresql/V1_0__same_version.sql", "SELECT 1;")
        self.assertTrue(any("duplicate migration version" in error for error in check(self.root)))

    def test_only_flyway_locations_are_interpreted_as_migrations(self):
        path = self.root / "src/main/resources/application.yml"
        self.write("src/main/resources/application.yml",
                   path.read_text(encoding="utf-8") + "another:\n  fixtures:\n    locations: classpath:db/migration\n")
        self.assertEqual([], check(self.root))
        self.write("src/main/resources/application.yml", path.read_text(encoding="utf-8").replace(
            "${SPRING_FLYWAY_LOCATIONS:classpath:db/postgresql}", "classpath:db/migration"))
        self.assertTrue(any("frozen MySQL" in error for error in check(self.root)))

    def test_multiline_function_reports_the_line_that_starts_the_call(self):
        self.write("src/main/resources/db/postgresql/V2__function.sql",
                   "-- LAST_INSERT_ID() is a comment\nSELECT LAST_INSERT_ID\n  ();\n")
        self.assertEqual(
            ["src/main/resources/db/postgresql/V2__function.sql:2: "
             "forbidden MySQL function LAST_INSERT_ID() in PostgreSQL backend"],
            check(self.root),
        )

    def test_history_comparison_fails_for_unresolvable_base(self):
        self.assertTrue(any("could not compare migration history" in error
                            for error in check(self.root, "invalid-base")))

    def test_forbidden_mysql_function_in_code_fails_but_comment_passes(self):
        self.write(
            "src/main/java/com/csust/eyediagnosis/CommentOnly.java",
            "// replaced LAST_INSERT_ID() with RETURNING id\nclass CommentOnly {}",
        )
        self.assertEqual([], check(self.root))
        self.write(
            "src/main/java/com/csust/eyediagnosis/BadSql.java",
            'class BadSql { String sql = "SELECT JSON_OBJECT(\'a\', 1)"; }',
        )
        self.assertTrue(any("JSON_OBJECT()" in e for e in check(self.root)))


if __name__ == "__main__":
    unittest.main()
