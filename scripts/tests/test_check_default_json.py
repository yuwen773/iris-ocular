import tempfile
import unittest
from pathlib import Path

from scripts.check_default_json import SOURCE, check


class DefaultJsonGateTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def write(self, relative, source):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(source, encoding="utf-8")

    def test_allows_shared_and_configured_mappers(self):
        self.write(SOURCE / "utils/JsonUtils.java", "new ObjectMapper();")
        self.write(SOURCE / "config/JsonConfig.java", "new ObjectMapper();")
        self.write(SOURCE / "patientdraft/DraftAgents.java", "new ObjectMapper()\n.findAndRegisterModules();")
        self.assertEqual([], check(self.root))

    def test_rejects_separate_default_mapper(self):
        caller = SOURCE / "controller/Duplicate.java"
        self.write(caller, "new com.fasterxml.jackson.databind.ObjectMapper()\n;")
        self.assertEqual([f"{caller}: reuse JsonUtils for Jackson defaults"], check(self.root))

    def test_rejects_inline_serialization_and_arguments(self):
        for expression in (
            "new com.fasterxml.jackson.databind.ObjectMapper()\n    .writeValueAsString(payload);",
            "encode(new ObjectMapper());",
        ):
            with self.subTest(expression=expression):
                caller = SOURCE / "controlcenter/AuditService.java"
                self.write(caller, expression)
                self.assertEqual([f"{caller}: reuse JsonUtils for Jackson defaults"], check(self.root))
