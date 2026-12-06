-- PubMed withdrawal notices can arrive before the original study's first revision.
CREATE TABLE t_news_retraction_notice_target (
    targetPmid varchar(16) PRIMARY KEY CHECK (targetPmid ~ '^[1-9][0-9]{0,15}$'),
    evidenceUrl varchar(512) NOT NULL,
    confirmedAt timestamptz NOT NULL DEFAULT now()
);

CREATE VIEW v_news_retraction_notice_material AS
    SELECT r.materialId
    FROM t_news_material_revision r
    JOIN t_news_retraction_notice_target t ON t.targetPmid = r.pmid
    UNION
    SELECT matched.materialId
    FROM t_news_retraction_notice_target t
    JOIN t_news_material_revision r ON t.targetPmid = r.pmid
    JOIN t_news_material_revision origin ON origin.materialId = r.materialId
    JOIN t_news_material_revision matched ON lower(matched.doi) = lower(origin.doi);
