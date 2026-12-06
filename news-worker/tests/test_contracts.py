import json
from pathlib import Path
from xml.etree.ElementTree import fromstring

import pytest
from jsonschema import Draft202012Validator
from pydantic import ValidationError

from iris_news_worker.adapters import europe_pmc, pubmed
from iris_news_worker.contracts import Material
from tools.export_schema import MODELS, build_schema

CONTRACT = Path(__file__).resolve().parents[2] / "contracts" / "news"


def test_europe_pmc_distinguishes_retracted_study_from_notice():
    metadata = {"source": "MED", "id": "12345", "title": "Study title"}
    assert (
        europe_pmc._record(
            {**metadata, "pubType": "journal article; retracted publication"}
        ).source_integrity
        == "RETRACTED"
    )
    assert (
        europe_pmc._record({**metadata, "pubType": "retraction notice"}).source_integrity
        == "NOTICE"
    )
    concern = europe_pmc._record({**metadata, "pubType": "expression of concern"})
    assert concern.source_integrity == "NOTICE"
    assert concern.retraction_target_pmids is None
    assert (
        europe_pmc._record({**metadata, "title": "Retraction discussed in title"}).source_integrity
        is None
    )


def test_europe_pmc_core_keeps_structured_retraction_direction():
    # Fields observed in the official Europe PMC core responses for both MED records.
    notice = europe_pmc._record(
        {
            "source": "MED",
            "id": "40658644",
            "pmid": "40658644",
            "title": "Retraction notice",
            "pubTypeList": {
                "pubType": ["Retraction of Publication", "Journal Article", "Retraction Notice"]
            },
            "commentCorrectionList": {
                "commentCorrection": [
                    {"source": "MED", "id": "39527591", "type": "Retraction of", "orderIn": 1},
                ]
            },
        }
    )
    assert notice.source_integrity == "NOTICE"
    assert notice.retraction_target_pmids == ["39527591"]
    original = europe_pmc._record(
        {
            "source": "MED",
            "id": "39527591",
            "pmid": "39527591",
            "title": "Original study",
            "commentCorrectionList": {
                "commentCorrection": [
                    {"source": "MED", "id": "40658644", "type": "Retraction in", "orderIn": 1},
                ]
            },
        }
    )
    assert original.source_integrity == "RETRACTED"
    assert original.retraction_target_pmids is None


@pytest.mark.parametrize(
    "relation",
    [
        {"source": "PMC", "id": "39527591", "type": "Retraction of"},
        {"source": "MED", "type": "Retraction of"},
        {"source": "MED", "id": "40658644", "type": "Retraction of"},
        {"source": "MED", "id": "39527591", "type": "Partial Retraction of"},
        {"source": "MED", "id": "39527591", "type": "Expression of concern for"},
    ],
)
def test_europe_pmc_unconfirmed_notice_has_no_retraction_targets(relation):
    document = europe_pmc._record(
        {
            "source": "MED",
            "id": "40658644",
            "pmid": "40658644",
            "title": "Notice",
            "commentCorrectionList": {"commentCorrection": [relation]},
        }
    )
    assert document.source_integrity == "NOTICE"
    assert document.retraction_target_pmids is None


@pytest.mark.parametrize(
    ("relation", "expected"),
    [
        ("RetractionIn", "RETRACTED"),
        ("RetractionOf", "NOTICE"),
        ("ExpressionOfConcernIn", "CONCERN"),
        ("ExpressionOfConcernFor", "NOTICE"),
    ],
)
def test_pubmed_integrity_uses_structured_relation(relation, expected):
    entry = fromstring(f"""<PubmedArticle><MedlineCitation><PMID>12345</PMID>
      <Article><ArticleTitle>Study title</ArticleTitle></Article>
      <CommentsCorrectionsList><CommentsCorrections RefType="{relation}"/></CommentsCorrectionsList>
    </MedlineCitation></PubmedArticle>""")
    material = pubmed._record(entry)
    assert material.source_integrity == expected
    assert material.retraction_target_pmids is None


def test_pubmed_notice_preserves_all_distinct_structured_retraction_targets():
    entry = fromstring("""<PubmedArticle><MedlineCitation><PMID>42000012</PMID>
      <Article><ArticleTitle>Retraction notice</ArticleTitle></Article>
      <CommentsCorrectionsList>
        <CommentsCorrections RefType="RetractionOf"><PMID>42000011</PMID></CommentsCorrections>
        <CommentsCorrections RefType="RetractionOf"><PMID>42000010</PMID></CommentsCorrections>
        <CommentsCorrections RefType="RetractionOf"><PMID>42000011</PMID></CommentsCorrections>
        <CommentsCorrections RefType="RetractionOf"><PMID>42000012</PMID></CommentsCorrections>
        <CommentsCorrections RefType="RetractionOf"><PMID>invalid</PMID></CommentsCorrections>
        <CommentsCorrections RefType="ExpressionOfConcernFor"><PMID>42000009</PMID></CommentsCorrections>
      </CommentsCorrectionsList>
    </MedlineCitation></PubmedArticle>""")
    material = pubmed._record(entry)
    assert material.source_integrity == "NOTICE"
    assert material.retraction_target_pmids == ["42000010", "42000011"]
    assert (
        material.content_digest()
        == "c667db43e901851fd369bd50e8b2c9cd78ebfef839476feb88ac89fc03e8c764"
    )


@pytest.mark.parametrize(
    "changes",
    [
        {"source": "europe-pmc"},
        {"sourceIntegrity": "CONCERN"},
        {"pmid": None},
        {"retractionTargetPmids": ["42000012"]},
        {"retractionTargetPmids": ["42000010", "42000010"]},
        {"retractionTargetPmids": ["bad-pmid"]},
        {"retractionTargetPmids": []},
    ],
)
def test_notice_contract_rejects_invalid_retraction_targets(changes):
    payload = {
        "source": "pubmed",
        "sourceRecordId": "42000012",
        "pmid": "42000012",
        "url": "https://pubmed.ncbi.nlm.nih.gov/42000012/",
        "title": "Retraction notice",
        "sourceIntegrity": "NOTICE",
        "retractionTargetPmids": ["42000010"],
        **changes,
    }
    with pytest.raises(ValidationError):
        Material.model_validate_json(json.dumps(payload))


def load(relative: str):
    return json.loads((CONTRACT / relative).read_text(encoding="utf-8"))


def test_shared_wire_fixtures_match_schema_bindings_and_openapi():
    schema = load("v1.schema.json")
    assert build_schema() == schema
    Draft202012Validator.check_schema(schema)
    api = load("openapi.json")
    fixtures = load("fixtures/v1.json")
    assert set(fixtures) == {model.__name__ for model in MODELS}
    assert api["components"]["securitySchemes"]["WorkerKey"]["name"] == "X-Iris-News-Worker-Key"
    assert api["servers"][0]["url"] == "/api/internal/news/v1/leases"
    for model in MODELS:
        name = model.__name__
        validator = Draft202012Validator(
            {**schema, "$ref": f"#/$defs/{name}"},
            format_checker=Draft202012Validator.FORMAT_CHECKER,
        )
        validator.validate(fixtures[name])
        assert (
            json.loads(model.model_validate_json(json.dumps(fixtures[name])).wire_bytes())
            == fixtures[name]
        )
        assert f"./v1.schema.json#/$defs/{name}" in json.dumps(api)


@pytest.mark.parametrize("case", load("fixtures/v1.invalid.json"), ids=lambda case: case["name"])
def test_rejects_shared_semantic_negative_fixture(case):
    fixtures = load("fixtures/v1.json")
    fixtures["Material"] = fixtures["Batch"]["records"][0]
    models = {model.__name__: model for model in (*MODELS, Material)}
    model = case["model"]
    payload = {**fixtures[model], **case["patch"]}
    with pytest.raises(ValidationError):
        models[model].model_validate_json(json.dumps(payload), by_name=False)
