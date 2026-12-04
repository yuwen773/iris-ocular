import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.check_java_dependencies import SOURCE, package_edges


class JavaDependencyGateTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.write("exception/ErrorCode.java", "")

    def write(self, relative, source):
        path = self.root / SOURCE / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(source, encoding="utf-8")

    def run_gate(self):
        return subprocess.run(
            [sys.executable, "scripts/check_java_dependencies.py", str(self.root)],
            capture_output=True, text=True,
        )

    def test_response_can_depend_on_error_code(self):
        self.write("common/ResultUtils.java", "import com.csust.eyediagnosis.exception.ErrorCode;")
        self.assertEqual({("common", "exception")}, set(package_edges(self.root)))
        self.assertEqual(0, self.run_gate().returncode)

    def test_rejects_response_and_transport_dependencies_in_exceptions(self):
        self.write("exception/ResponseMapper.java", "  import static com.csust.eyediagnosis.common.ResultUtils.error;")
        self.write("exception/AdviceConsumer.java", "import com.csust.eyediagnosis.controller.GlobalExceptionHandler;")
        result = self.run_gate()
        self.assertEqual(1, result.returncode)
        self.assertIn("ResponseMapper.java", result.stderr)
        self.assertIn("AdviceConsumer.java", result.stderr)
