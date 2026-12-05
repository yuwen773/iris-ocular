import re
from collections.abc import AsyncIterator

from pydantic import ValidationError

from iris_news_worker.adapters.fields import (
    MAX_PAGES,
    PAGE_SIZE,
    date_range,
    day_field,
    list_field,
    object_field,
    required_text,
    text_field,
)
from iris_news_worker.contracts import (
    MAX_WINDOW_RECORDS,
    PMID_PATTERN,
    CollectionWindow,
    FailureCode,
    Material,
    Source,
)
from iris_news_worker.errors import WorkerError
from iris_news_worker.transport import SourceHttp

HOST = "www.ebi.ac.uk"
LICENSES = {
    "CC0": "CC0",
    "CC0 1.0": "CC0",
    "CC-BY": "CC-BY",
    "CC BY": "CC-BY",
    "CC BY 4.0": "CC-BY",
}


def _integrity(data: dict, med_pmid: str | None) -> tuple[str | None, list[str] | None]:
    types = {item.strip().lower() for item in (text_field(data.get("pubType")) or "").split(";")}
    type_list = data.get("pubTypeList")
    core_types = type_list.get("pubType") if isinstance(type_list, dict) else None
    if isinstance(core_types, list):
        types.update(item.strip().lower() for item in core_types if isinstance(item, str))

    relation_list = data.get("commentCorrectionList")
    relations = relation_list.get("commentCorrection") if isinstance(relation_list, dict) else None
    kinds = set()
    targets = set()
    for relation in relations if isinstance(relations, list) else []:
        if not isinstance(relation, dict) or not isinstance(relation.get("type"), str):
            continue
        kind = relation["type"].strip().lower()
        kinds.add(kind)
        reference_id = relation.get("id")
        if (
            med_pmid is not None
            and relation.get("source") == "MED"
            and isinstance(reference_id, str)
            and re.fullmatch(PMID_PATTERN, reference_id)
            and reference_id != med_pmid
        ):
            if kind == "retraction of":
                targets.add(reference_id)
            if kind == "retraction in":
                types.add("retracted publication")

    if kinds & {"retraction of", "expression of concern for", "partial retraction of"} or types & {
        "retraction of publication",
        "retraction notice",
        "expression of concern",
    }:
        return "NOTICE", sorted(targets) or None
    if "retracted publication" in types:
        return "RETRACTED", None
    if kinds & {"retraction in", "expression of concern in", "partial retraction in"}:
        return "CONCERN", None
    return None, None


def _record(data: dict) -> Material:
    collection = required_text(data.get("source"))
    identifier = required_text(data.get("id"))
    if not re.fullmatch(r"[A-Z][A-Z0-9_]{0,15}", collection) or not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9_.-]{0,110}", identifier
    ):
        raise WorkerError(FailureCode.BAD_SOURCE_DATA)
    license_name = text_field(data.get("license"))
    license_code = LICENSES.get(license_name.upper()) if license_name is not None else None
    abstract = text_field(data.get("abstractText")) if license_code is not None else None
    pmid = text_field(data.get("pmid")) or (identifier if collection == "MED" else None)
    integrity, retraction_targets = _integrity(
        data, pmid if collection == "MED" and pmid == identifier else None
    )
    return Material(
        source=Source.EUROPE_PMC,
        source_record_id=f"{collection}:{identifier}",
        url=f"https://europepmc.org/article/{collection}/{identifier}",
        title=required_text(data.get("title")),
        language=text_field(data.get("language")),
        published_on=text_field(data.get("firstPublicationDate"))
        or text_field(data.get("pubYear")),
        updated_on=day_field(data.get("dateOfRevision") or data.get("updateDate")),
        pmid=pmid,
        doi=text_field(data.get("doi")),
        abstract=abstract,
        abstract_license=license_code if abstract is not None else None,
        source_integrity=integrity,
        retraction_target_pmids=retraction_targets,
    )


class EuropePmc:
    def __init__(self, http: SourceHttp):
        self._http = http

    async def pages(self, window: CollectionWindow) -> AsyncIterator[list[Material]]:
        start, end = date_range(window)
        query = f"({window.query}) AND UPDATE_DATE:[{start} TO {end}]"
        cursor = "*"
        used_cursors = {cursor}
        count = 0
        for page_number in range(MAX_PAGES + 1):
            data = await self._http.get_json(
                HOST,
                "/europepmc/webservices/rest/search",
                {
                    "query": query,
                    "format": "json",
                    "resultType": "core",
                    "pageSize": PAGE_SIZE,
                    "cursorMark": cursor,
                },
            )
            hits = data.get("hitCount")
            if type(hits) is not int or hits < 0 or data.get("partialResults") is True:
                raise WorkerError(FailureCode.BAD_SOURCE_DATA)
            if hits > MAX_WINDOW_RECORDS:
                raise WorkerError(FailureCode.WINDOW_TOO_LARGE)
            results = list_field(object_field(data.get("resultList")).get("result"))
            next_cursor = text_field(data.get("nextCursorMark"))
            if not results:
                if count >= hits and next_cursor in {None, cursor}:
                    return
                raise WorkerError(FailureCode.BAD_SOURCE_DATA)
            count += len(results)
            if count > MAX_WINDOW_RECORDS:
                raise WorkerError(FailureCode.WINDOW_TOO_LARGE)
            # Europe PMC omits nextCursorMark on the final page, so a complete
            # window that fits on one page arrives without a cursor. Validate the
            # page before yielding so a bad cursor still hides partial batches.
            final_page = next_cursor is None
            if final_page:
                if count < hits:
                    raise WorkerError(FailureCode.BAD_SOURCE_DATA)
            elif page_number == MAX_PAGES:
                raise WorkerError(FailureCode.WINDOW_TOO_LARGE)
            elif next_cursor in used_cursors:
                raise WorkerError(FailureCode.BAD_SOURCE_DATA)
            try:
                yield [_record(object_field(item)) for item in results]
            except ValidationError:
                raise WorkerError(FailureCode.BAD_SOURCE_DATA) from None
            if final_page:
                return
            cursor = next_cursor
            used_cursors.add(cursor)
