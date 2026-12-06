-- Use the same study identity rules for admission and withdrawal of existing public articles.
CREATE VIEW v_news_retracted_material AS
    SELECT materialId FROM v_news_retraction_notice_material
    UNION
    SELECT materialId FROM t_news_material_retraction
    UNION
    SELECT matched.materialId
    FROM t_news_material_retraction t
    JOIN t_news_material_revision origin ON origin.materialId = t.materialId
    JOIN t_news_material_revision matched ON matched.pmid = origin.pmid
    UNION
    SELECT matched.materialId
    FROM t_news_material_retraction t
    JOIN t_news_material_revision origin ON origin.materialId = t.materialId
    JOIN t_news_material_revision matched ON lower(matched.doi) = lower(origin.doi);
