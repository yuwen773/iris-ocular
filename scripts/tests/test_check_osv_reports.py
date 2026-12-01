import json
import tempfile
import unittest
from pathlib import Path

from scripts.check_osv_reports import require_manifests


class OsvReportsTest(unittest.TestCase):
    def test_relative_and_absolute_source_paths_are_accepted(self):
        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / "candidate.json"
            report.write_text(json.dumps({"results": [
                {"source": {"path": "./pom.xml"}, "packages": [{"package": {"name": "app"}}]},
                {"source": {"path": "/github/workspace/web/package-lock.json"},
                 "packages": [{"package": {"name": "web"}}]},
            ]}), encoding="utf-8")
            require_manifests(report, {"pom.xml", "web/package-lock.json"})

    def test_manifest_without_packages_cannot_pass(self):
        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / "candidate.json"
            report.write_text(json.dumps({"results": [
                {"source": {"path": "pom.xml"}, "packages": []},
            ]}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "did not scan: pom.xml"):
                require_manifests(report, {"pom.xml"})
