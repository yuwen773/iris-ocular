import contextlib
import copy
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree

from scripts.check_surefire_skips import CONTRACTS, check

P = "com.csust.eyediagnosis."


def suite_xml(name, cases, skipped=0, failures=0, errors=0):
    root = ElementTree.Element(
        "testsuite", name=name, tests=str(cases), skipped=str(skipped),
        failures=str(failures), errors=str(errors),
    )
    for index in range(cases):
        case = ElementTree.SubElement(root, "testcase", name=f"case-{index}")
        if index < skipped:
            ElementTree.SubElement(case, "skipped")
    return ElementTree.tostring(root, encoding="unicode")


class SurefireSkipGateTest(unittest.TestCase):
    def test_product_requires_schema_image_session_and_durable_budget_cases(self):
        self.write("example.UnrelatedTest", cases=1)
        self.assertEqual(1, self.verdict(CONTRACTS["product"]))
        for name, count in CONTRACTS["product"]["expected"].items():
            self.write(name, cases=count)
        self.assertEqual(0, self.verdict(CONTRACTS["product"]))
        name = "com.csust.eyediagnosis.collaboration.ProductProviderLedgerTest"
        self.write(name, cases=5, skipped=1)
        self.assertEqual(1, self.verdict(CONTRACTS["product"]))
        self.write(name, cases=4)
        self.assertEqual(1, self.verdict(CONTRACTS["product"]))

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)

    def write(self, name, **kwargs):
        (self.directory / f"TEST-{name}.xml").write_text(suite_xml(name, **kwargs), encoding="utf-8")

    def verdict(self, contract, env=None):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            with patch.dict(os.environ, env or {}, clear=True):
                return check(self.directory, contract)

    def backend_reports(self):
        """Reproduce the explicit no-env opt-in shape without hiding new skips."""
        P = "com.csust.eyediagnosis."
        self.write(P + "collaboration.ProductSchemaTest", cases=1, skipped=1)
        self.write(P + "agent.rag.RAGEvaluationTest", cases=2, skipped=2)
        self.write(P + "diagnosistask.DiagnosisTaskApiTest", cases=7, skipped=4)
        self.write(P + "diagnosistask.DiagnosisTaskRecoveryTest", cases=10, skipped=10)
        self.write(P + "controlledreference.ControlledReferenceApiTest", cases=13, skipped=13)
        self.write(P + "patientdraft.PatientDraftTest", cases=41, skipped=41)
        self.write(P + "collaboration.CollaborationRunTest", cases=33, skipped=33)
        self.write(P + "collaboration.GraphExecutionTest", cases=37, skipped=37)
        self.write(P + "doctorreview.DoctorReviewApiTest", cases=38, skipped=38)
        self.write(P + "patientexplanation.PatientExplanationApiTest", cases=37, skipped=37)
        self.write(P + "patientauthorization.PatientAuthorizationApiTest", cases=37, skipped=37)
        self.write(P + "patientfollowup.PatientFollowUpApiTest", cases=37, skipped=37)
        self.write(P + "agent.service.ToolAuditPostgresIntegrationTest", cases=1, skipped=1)
        self.write(P + "agent.service.ToolTerminalPersistencePostgresIntegrationTest", cases=1, skipped=1)
        self.write(P + "poc.CoordinationPostgresTest", cases=14, skipped=14)
        self.write(P + "upload.state.UploadTaskMapperPostgresIntegrationTest", cases=3, skipped=3)
        self.write(P + "service.DiagnosisRunPostgresIntegrationTest", cases=8, skipped=8)
        self.write(P + "integration.AdminAnalyticsPostgresIntegrationTest", cases=1, skipped=1)
        self.write(P + "newsingestion.NewsIngestionPostgresTest", cases=13, skipped=13)
        self.write(P + "newsingestion.NewsCollectionSchedulePostgresTest", cases=6, skipped=6)
        self.write(P + "newscuration.NewsCurationPostgresTest", cases=18, skipped=18)
        self.write(P + "service.NewsEditorialPublishPostgresTest", cases=8, skipped=8)
        self.write(P + "newsworkbench.NewsWorkbenchPostgresTest", cases=13, skipped=13)
        self.write(P + "newsworkbench.NewsCurationRuntimePostgresTest", cases=13, skipped=13)
        self.write(P + "diagnosistask.CosDiagnosisTaskStorageTest", cases=1)

    def test_backend_unit_contract_passes_on_real_skip_shape(self):
        self.backend_reports()
        self.assertEqual(0, self.verdict(CONTRACTS["backend-unit"]))

    def test_new_skipped_suite_fails(self):
        self.backend_reports()
        self.write("com.csust.eyediagnosis.NewGatedTest", cases=3, skipped=3)
        self.assertEqual(1, self.verdict(CONTRACTS["backend-unit"]))

    def test_issue19_requires_complete_suite_without_skips(self):
        name = "com.csust.eyediagnosis.patientdraft.PatientDraftTest"
        self.write("example.UnrelatedTest", cases=1)
        self.assertEqual(1, self.verdict(CONTRACTS["issue19"]))
        self.write(name, cases=41)
        self.assertEqual(0, self.verdict(CONTRACTS["issue19"]))
        self.write(name, cases=41, skipped=1)
        self.assertEqual(1, self.verdict(CONTRACTS["issue19"]))
        self.write(name, cases=40)
        self.assertEqual(1, self.verdict(CONTRACTS["issue19"]))

    def test_collaboration_requires_all_cases_without_skips_or_dropped_cases(self):
        name = "com.csust.eyediagnosis.collaboration.CollaborationRunTest"
        self.write("example.UnrelatedTest", cases=1)
        self.assertEqual(1, self.verdict(CONTRACTS["collaboration"]))
        self.write(name, cases=33)
        self.assertEqual(0, self.verdict(CONTRACTS["collaboration"]))
        self.write(name, cases=33, skipped=1)
        self.assertEqual(1, self.verdict(CONTRACTS["collaboration"]))
        self.write(name, cases=32)
        self.assertEqual(1, self.verdict(CONTRACTS["collaboration"]))

    def graph_reports(self):
        """The three suites the Graph job runs on one disposable PostgreSQL."""
        self.write(P + "collaboration.GraphExecutionTest", cases=37)
        self.write(P + "poc.realtime.RealtimeGraphSpikeTest", cases=12)
        self.write(P + "poc.CoordinationPocTest", cases=4)

    def test_graph_execution_rejects_missing_skipped_and_dropped_cases(self):
        name = P + "collaboration.GraphExecutionTest"
        self.write("example.UnrelatedTest", cases=1)
        self.assertEqual(1, self.verdict(CONTRACTS["graph-execution"]))
        self.graph_reports()
        self.assertEqual(0, self.verdict(CONTRACTS["graph-execution"]))
        self.write(name, cases=37, skipped=1)
        self.assertEqual(1, self.verdict(CONTRACTS["graph-execution"]))
        self.write(name, cases=36)
        self.assertEqual(1, self.verdict(CONTRACTS["graph-execution"]))

    def test_graph_execution_no_longer_tolerates_a_silently_skipped_suite(self):
        # Every suite the Graph job runs is pinned. A suite that quietly skipped
        # itself, or vanished from the run, must be red rather than green.
        self.graph_reports()
        self.assertEqual(0, self.verdict(CONTRACTS["graph-execution"]))
        for suite in ("poc.CoordinationPocTest", "poc.realtime.RealtimeGraphSpikeTest"):
            name = P + suite
            (self.directory / f"TEST-{name}.xml").unlink()
            self.assertEqual(1, self.verdict(CONTRACTS["graph-execution"]), suite)
            self.write(name, cases=CONTRACTS["graph-execution"]["expected"][name])
            self.assertEqual(0, self.verdict(CONTRACTS["graph-execution"]), suite)
        self.write(P + "poc.CoordinationPocTest", cases=4, skipped=4)
        self.assertEqual(1, self.verdict(CONTRACTS["graph-execution"]))

    def test_issue20_requires_complete_suite_without_skips_or_dropped_cases(self):
        name = "com.csust.eyediagnosis.doctorreview.DoctorReviewApiTest"
        self.write("example.UnrelatedTest", cases=1)
        self.assertEqual(1, self.verdict(CONTRACTS["issue20"]))
        self.write(name, cases=38)
        self.assertEqual(0, self.verdict(CONTRACTS["issue20"]))
        self.write(name, cases=38, skipped=1)
        self.assertEqual(1, self.verdict(CONTRACTS["issue20"]))
        self.write(name, cases=37)
        self.assertEqual(1, self.verdict(CONTRACTS["issue20"]))

    def test_issue23_requires_all_cases_without_skips(self):
        name = "com.csust.eyediagnosis.patientfollowup.PatientFollowUpApiTest"
        self.write("example.UnrelatedTest", cases=1)
        self.assertEqual(1, self.verdict(CONTRACTS["issue23"]))
        self.write(name, cases=37)
        self.assertEqual(0, self.verdict(CONTRACTS["issue23"]))
        self.write(name, cases=37, skipped=1)
        self.assertEqual(1, self.verdict(CONTRACTS["issue23"]))
        self.write(name, cases=36)
        self.assertEqual(1, self.verdict(CONTRACTS["issue23"]))

    def test_unexpected_skip_in_opt_in_suite_fails(self):
        self.backend_reports()
        self.write("com.csust.eyediagnosis.agent.rag.RAGEvaluationTest", cases=2, skipped=1)
        self.assertEqual(1, self.verdict(CONTRACTS["backend-unit"]))

    def test_deleted_case_in_opt_in_suite_fails(self):
        self.backend_reports()
        self.write("com.csust.eyediagnosis.poc.CoordinationPostgresTest", cases=13, skipped=13)
        self.assertEqual(1, self.verdict(CONTRACTS["backend-unit"]))

    def test_opt_in_suite_must_run_when_env_is_set(self):
        self.backend_reports()
        self.assertEqual(1, self.verdict(
            CONTRACTS["backend-unit"], {"RUN_RAG_EVALUATION_TESTS": "true"}))

    def test_missing_report_fails(self):
        self.write("com.csust.eyediagnosis.SomeTest", cases=1)
        self.assertEqual(1, self.verdict(CONTRACTS["backend-unit"]))

    def test_issue17_contract_requires_three_full_suites(self):
        P = "com.csust.eyediagnosis.diagnosistask."
        self.write(P + "DiagnosisTaskApiTest", cases=7)
        self.write(P + "DiagnosisTaskRecoveryTest", cases=10)
        self.write(P + "CosDiagnosisTaskStorageTest", cases=1)
        self.assertEqual(0, self.verdict(CONTRACTS["issue17"]))

        self.write(P + "DiagnosisTaskRecoveryTest", cases=10, skipped=10)
        self.assertEqual(1, self.verdict(CONTRACTS["issue17"]))

    def test_issue17_contract_rejects_dropped_case(self):
        P = "com.csust.eyediagnosis.diagnosistask."
        self.write(P + "DiagnosisTaskApiTest", cases=6)
        self.write(P + "DiagnosisTaskRecoveryTest", cases=10)
        self.write(P + "CosDiagnosisTaskStorageTest", cases=1)
        self.assertEqual(1, self.verdict(CONTRACTS["issue17"]))

    def test_business_contract_requires_full_runs(self):
        P = "com.csust.eyediagnosis."
        self.write(P + "upload.state.UploadTaskMapperPostgresIntegrationTest", cases=3)
        self.write(P + "agent.service.ToolAuditPostgresIntegrationTest", cases=1)
        self.write(P + "agent.service.ToolTerminalPersistencePostgresIntegrationTest", cases=1)
        self.write(P + "service.DiagnosisRunPostgresIntegrationTest", cases=8)
        self.write(P + "integration.AdminAnalyticsPostgresIntegrationTest", cases=1)
        self.write(P + "newsingestion.NewsIngestionPostgresTest", cases=13)
        self.write(P + "newsingestion.NewsCollectionSchedulePostgresTest", cases=6)
        self.write(P + "newscuration.NewsCurationPostgresTest", cases=18)
        self.write(P + "service.NewsEditorialPublishPostgresTest", cases=8)
        self.write(P + "newsworkbench.NewsWorkbenchPostgresTest", cases=13)
        self.write(P + "newsworkbench.NewsCurationRuntimePostgresTest", cases=13)
        self.write(P + "poc.CoordinationPostgresTest", cases=14)
        self.assertEqual(0, self.verdict(CONTRACTS["business"]))

        self.write(P + "newsingestion.NewsIngestionPostgresTest", cases=13, skipped=1)
        self.assertEqual(1, self.verdict(CONTRACTS["business"]))

    def test_business_contract_requires_the_coordination_postgres_suite(self):
        # The G0 finding was a coordination suite that no CI job ever really ran:
        # nothing set its database variable, so it skipped everywhere. On
        # PostgreSQL it runs in postgres-integration. A missing or skipped report
        # there must be red, not green — otherwise the finding is only renamed.
        suites = {
            P + "upload.state.UploadTaskMapperPostgresIntegrationTest": 3,
            P + "agent.service.ToolAuditPostgresIntegrationTest": 1,
            P + "agent.service.ToolTerminalPersistencePostgresIntegrationTest": 1,
            P + "service.DiagnosisRunPostgresIntegrationTest": 8,
            P + "integration.AdminAnalyticsPostgresIntegrationTest": 1,
            P + "newsingestion.NewsIngestionPostgresTest": 13,
            P + "newsingestion.NewsCollectionSchedulePostgresTest": 6,
            P + "newscuration.NewsCurationPostgresTest": 18,
            P + "service.NewsEditorialPublishPostgresTest": 8,
            P + "newsworkbench.NewsWorkbenchPostgresTest": 13,
            P + "poc.CoordinationPostgresTest": 14,
        }
        for name, cases in suites.items():
            self.write(name, cases=cases)
        self.assertEqual(0, self.verdict(CONTRACTS["business"]))

        coordination = P + "poc.CoordinationPostgresTest"
        (self.directory / f"TEST-{coordination}.xml").unlink()
        self.assertEqual(1, self.verdict(CONTRACTS["business"]))
        self.write(coordination, cases=14, skipped=14)
        self.assertEqual(1, self.verdict(CONTRACTS["business"]))

    def test_summary_zero_but_skipped_child_still_fails(self):
        P = "com.csust.eyediagnosis.diagnosistask."
        self.write(P + "DiagnosisTaskApiTest", cases=7)
        self.write(P + "DiagnosisTaskRecoveryTest", cases=10)
        self.write(P + "CosDiagnosisTaskStorageTest", cases=1)
        # A report can claim 0 skips while a testcase still carries <skipped>.
        raw = suite_xml(P + "CosDiagnosisTaskStorageTest", cases=1, skipped=1)
        (self.directory / f"TEST-{P}CosDiagnosisTaskStorageTest.xml").write_text(
            raw.replace('skipped="1"', 'skipped="0"'), encoding="utf-8")
        self.assertEqual(1, self.verdict(CONTRACTS["issue17"]))

    def test_missing_optional_opt_in_suite_passes(self):
        contract = {
            "expected": {},
            "opt_in": {
                "example.InProgressTest": {"env": "ISSUE18_TEST_URL", "cases": 3, "optional": True},
            },
        }
        self.write("example.SmokeTest", cases=1)
        self.assertEqual(0, self.verdict(contract))

    def test_missing_required_opt_in_suite_fails(self):
        contract = {
            "expected": {},
            "opt_in": {"example.RequiredTest": {"env": "SOME_URL", "cases": 3}},
        }
        self.write("example.SmokeTest", cases=1)
        self.assertEqual(1, self.verdict(contract))

    def test_custom_json_contract(self):
        self.write("example.SmokeTest", cases=2)
        contract = {"expected": {"example.SmokeTest": 2}, "opt_in": {}}
        self.assertEqual(0, self.verdict(contract))
        path = self.directory / "contract.json"
        path.write_text(json.dumps(contract), encoding="utf-8")
        self.assertEqual(
            0, check(self.directory, json.loads(path.read_text(encoding="utf-8"))))

    def test_failures_are_mavens_job_not_this_gate(self):
        # The workflow records Maven's exit code separately. A failed test
        # must not be double-reported as a skip-gate violation.
        self.write("com.csust.eyediagnosis.diagnosistask.DiagnosisTaskApiTest", cases=7, failures=1)
        self.write("com.csust.eyediagnosis.diagnosistask.DiagnosisTaskRecoveryTest", cases=10)
        self.write("com.csust.eyediagnosis.diagnosistask.CosDiagnosisTaskStorageTest", cases=1)
        self.assertEqual(0, self.verdict(CONTRACTS["issue17"]))

    def test_named_scope_ignores_stale_reports(self):
        P = "com.csust.eyediagnosis.diagnosistask."
        self.write(P + "DiagnosisTaskApiTest", cases=7)
        self.write(P + "DiagnosisTaskRecoveryTest", cases=10)
        self.write(P + "CosDiagnosisTaskStorageTest", cases=1)
        self.write("com.csust.eyediagnosis.StaleOptInTest", cases=4, skipped=4)
        self.assertEqual(0, self.verdict(CONTRACTS["issue17"]))


if __name__ == "__main__":
    unittest.main()
