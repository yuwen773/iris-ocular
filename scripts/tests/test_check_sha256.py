import tempfile
import unittest
from pathlib import Path

from scripts.check_sha256 import IMPLEMENTATION, JAVA_SOURCES, check


class Sha256GateTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def write(self, relative, source):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(source, encoding="utf-8")

    def test_requires_shared_implementation(self):
        self.assertEqual(1, len(check(self.root)))

    def test_only_checks_direct_production_construction(self):
        self.write(IMPLEMENTATION, 'MessageDigest.getInstance("SHA-256")')
        self.write(Path("src/test/java/Fixture.java"), 'MessageDigest.getInstance("SHA-256")')
        self.write(JAVA_SOURCES / "Signature.java", 'MessageDigest.isEqual(a, b)')
        self.assertEqual([], check(self.root))

    def test_detects_qualified_multiline_constructor(self):
        self.write(IMPLEMENTATION, "")
        caller = JAVA_SOURCES / "module/Duplicate.java"
        self.write(caller, '\njava.security.MessageDigest\n    .getInstance(\n        "SHA-256");')
        self.assertEqual([f"{caller}:2: use common.Sha256"], check(self.root))

    def test_detects_jdk_algorithm_alias(self):
        self.write(IMPLEMENTATION, "")
        caller = JAVA_SOURCES / "module/Duplicate.java"
        self.write(caller, 'MessageDigest.getInstance("SHA256")')
        self.assertEqual([f"{caller}:1: use common.Sha256"], check(self.root))
