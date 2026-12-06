CREATE TABLE t_news_material_retraction (
    materialId bigint PRIMARY KEY,
    evidenceUrl varchar(512) NOT NULL,
    reportedBy varchar(128) NOT NULL,
    confirmedAt timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE t_news_material_concern (
    materialRevisionId bigint PRIMARY KEY,
    recordedAt timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_news_material_revision_doi_lower ON t_news_material_revision (lower(doi));
