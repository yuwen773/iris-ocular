import tempfile
import unittest
from pathlib import Path

from scripts.check_miniapp_error_codes import JAVA_CODES, MINIAPP_CODES, check


class MiniappErrorCodesTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.write(JAVA_CODES, """NOT_LOGIN_ERROR(40100,""),
NO_AUTH_ERROR(40101,""),
FORBIDDEN_ERROR(40300,""),
DIAGNOSIS_CANCELLED(40013,""),
SYSTEM_ERROR(50000,""),""")
        self.client = """NOT_LOGIN: 40100,
FORBIDDEN: 40300,
CANCELLED: 40013,
SYSTEM: 50000,
HTTP: -2,"""

    def write(self, relative, source):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(source, encoding="utf-8")

    def test_shared_server_codes_pass(self):
        self.write(MINIAPP_CODES, self.client)
        self.assertEqual([], check(self.root))

    def test_rejects_no_auth_as_login_expiry(self):
        self.write(MINIAPP_CODES, self.client.replace("40100", "40101"))
        self.assertEqual([f"{MINIAPP_CODES}: expected NOT_LOGIN = 40100 from Java NOT_LOGIN_ERROR"], check(self.root))

    def test_missing_and_duplicate_definitions_fail(self):
        self.assertTrue(check(self.root))
        self.write(MINIAPP_CODES, self.client + "\nNOT_LOGIN: 40100,")
        self.assertTrue(check(self.root))
