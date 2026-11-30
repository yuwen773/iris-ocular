import io
import subprocess
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

from scripts.check_ci_scope import FACES, classify, main, suppression


ALL_SKIPPED = {
    "skip_java": "true",
    "skip_db": "true",
    "skip_engine": "true",
    "skip_web": "true",
    "skip_miniapp": "true",
    "skip_frontend": "true",
    "skip_algorithm": "true",
    "skip_docker": "true",
}


class ClassifyTest(unittest.TestCase):
    def test_docs_only_touches_no_job_family(self):
        # `docs` is deliberately not a face: docs-contract always runs, so a
        # docs-only change suppresses everything else and nothing more.
        faces = classify(["docs/testing/verification-levels.md", "README.md"])
        self.assertEqual([name for name, on in faces.items() if on], [])

    def test_unknown_path_enables_every_face(self):
        # A new top-level directory must never shrink the suite by accident.
        faces = classify(["brand-new-service/src/Main.java"])
        self.assertEqual(faces, {name: True for name in FACES})

    def test_gate_change_enables_every_face(self):
        for path in (
            ".github/workflows/verify.yml",
            "scripts/check_surefire_skips.py",
            "scripts/tests/test_check_ci_scope.py",
            "scripts/verify-pg.sh",
        ):
            with self.subTest(path=path):
                self.assertEqual(classify([path]), {name: True for name in FACES})

    def test_schema_change_turns_java_on(self):
        # Migrations are exercised through Java suites; leaving Java off would
        # skip the very jobs that would notice a broken migration.
        faces = classify(["src/main/resources/db/postgresql/V8__demo.sql"])
        self.assertTrue(faces["schema"])
        self.assertTrue(faces["java"])

    def test_postgresql_bootstrap_is_schema_not_java(self):
        faces = classify(["scripts/postgresql/bootstrap-roles.sql"])
        self.assertTrue(faces["schema"])
        self.assertTrue(faces["java"])
        self.assertFalse(faces["docker"])

    def test_docker_harness_is_docker_not_ci(self):
        faces = classify(["scripts/lib/docker-test-harness.sh"])
        self.assertTrue(faces["docker"])
        self.assertFalse(faces["java"])

    def test_pom_is_java(self):
        self.assertTrue(classify(["pom.xml"])["java"])

    def test_pom_also_opens_the_migration_engine(self):
        # The Flyway version and the PostgreSQL driver live in pom.xml; the
        # migration chain must be re-verified when they change.
        faces = classify(["pom.xml"])
        self.assertTrue(faces["engine"])
        self.assertFalse(faces["schema"])

    def test_plain_java_does_not_open_the_migration_engine(self):
        faces = classify(["src/main/java/com/csust/eyediagnosis/Agent.java"])
        self.assertFalse(faces["engine"])
        self.assertFalse(faces["schema"])

    def test_frontend_directory_is_its_own_face(self):
        faces = classify(["frontend/src/App.vue"])
        self.assertEqual([name for name, on in faces.items() if on], ["frontend"])


class SuppressionTest(unittest.TestCase):
    def test_docs_only_suppresses_every_job_family(self):
        self.assertEqual(suppression(classify(["docs/a.md"])), ALL_SKIPPED)

    def test_web_change_keeps_the_miniapp_job(self):
        # miniapp/src/styles/tokens.scss is generated from web tokens.css.
        flags = suppression(classify(["web/src/styles/tokens.css"]))
        self.assertEqual(flags["skip_web"], "false")
        self.assertEqual(flags["skip_miniapp"], "false")
        self.assertEqual(flags["skip_java"], "true")

    def test_miniapp_change_does_not_keep_the_web_job(self):
        flags = suppression(classify(["miniapp/src/pages/index.tsx"]))
        self.assertEqual(flags["skip_miniapp"], "false")
        self.assertEqual(flags["skip_web"], "true")

    def test_java_change_keeps_java_but_not_db_or_web(self):
        flags = suppression(classify(["src/main/java/com/csust/eyediagnosis/Agent.java"]))
        self.assertEqual(flags["skip_java"], "false")
        self.assertEqual(flags["skip_db"], "true")
        self.assertEqual(flags["skip_web"], "true")

    def test_schema_change_keeps_java_and_db(self):
        flags = suppression(classify(["scripts/migration/chroma_vector_drill.py"]))
        self.assertEqual(flags["skip_java"], "false")
        self.assertEqual(flags["skip_db"], "false")

    def test_gate_change_suppresses_nothing(self):
        flags = suppression(classify([".github/workflows/verify.yml"]))
        self.assertTrue(all(value == "false" for value in flags.values()))

    def test_unknown_path_suppresses_nothing(self):
        flags = suppression(classify(["mystery/dir/file.txt"]))
        self.assertTrue(all(value == "false" for value in flags.values()))


class OutputTest(unittest.TestCase):
    def run_main(self, argv):
        buffer = io.StringIO()
        with redirect_stdout(buffer):
            code = main(argv)
        self.assertEqual(code, 0)
        return buffer.getvalue()

    def test_unsupported_event_emits_no_flags(self):
        # A schedule or a manual dispatch is how you ask for a full run.
        self.assertEqual(self.run_main(["--event", "schedule", "--base", "abc"]), "")
        self.assertEqual(self.run_main(["--event", "workflow_dispatch", "--base", "abc"]), "")

    def test_push_without_base_emits_no_flags(self):
        # A new branch or a first push has no usable `before`; run everything.
        self.assertEqual(self.run_main(["--event", "push"]), "")

    def test_missing_base_emits_no_flags(self):
        self.assertEqual(self.run_main(["--event", "pull_request"]), "")

    def test_failed_diff_emits_no_flags(self):
        with patch(
            "scripts.check_ci_scope.subprocess.run",
            side_effect=subprocess.CalledProcessError(1, "git", stderr="boom"),
        ):
            self.assertEqual(self.run_main(["--event", "pull_request", "--base", "abc"]), "")

    def test_flags_are_written_when_the_diff_succeeds(self):
        completed = subprocess.CompletedProcess(
            args=None, returncode=0, stdout="docs/a.md\n", stderr=""
        )
        with patch("scripts.check_ci_scope.subprocess.run", return_value=completed):
            out = self.run_main(["--event", "pull_request", "--base", "abc"])
        lines = dict(line.split("=", 1) for line in out.splitlines())
        self.assertEqual(lines, ALL_SKIPPED)

    def test_master_push_shrinks_like_a_pull_request(self):
        # Every merge already ran the same content as a pull request; the master
        # push must not spend another full suite proving it again.
        completed = subprocess.CompletedProcess(
            args=None, returncode=0, stdout="docs/a.md\n", stderr=""
        )
        with patch("scripts.check_ci_scope.subprocess.run", return_value=completed) as git:
            out = self.run_main(["--event", "push", "--base", "before", "--head", "HEAD"])
        diff_args = git.call_args.args[0]
        self.assertEqual(diff_args, ["git", "diff", "--name-only", "before", "HEAD"])
        lines = dict(line.split("=", 1) for line in out.splitlines())
        self.assertEqual(lines, ALL_SKIPPED)


if __name__ == "__main__":
    unittest.main()
