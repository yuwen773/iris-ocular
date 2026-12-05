package com.csust.eyediagnosis.newscuration;

import org.springframework.jdbc.core.JdbcTemplate;

public final class NewsEvidenceWithdrawalGate {

    private static final long LOCK_KEY = 298_621_001L;

    private NewsEvidenceWithdrawalGate() {
    }

    /** Orders publication and withdrawal, including their cache epoch writes. */
    public static void lock(JdbcTemplate jdbc) {
        jdbc.query("SELECT pg_advisory_xact_lock(?)", rs -> null, LOCK_KEY);
    }

    public static boolean retracted(JdbcTemplate jdbc, long materialId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM t_news_material_retraction WHERE materialId = ?)
                    OR EXISTS (SELECT 1 FROM v_news_retraction_notice_material WHERE materialId = ?)
                    OR EXISTS (SELECT 1 FROM t_news_material_revision r
                        WHERE r.materialId = ? AND (
                            EXISTS (SELECT 1 FROM t_news_material_revision origin
                                JOIN t_news_material_retraction t ON t.materialId = origin.materialId
                                WHERE origin.pmid = r.pmid)
                            OR EXISTS (SELECT 1 FROM t_news_material_revision origin
                                JOIN t_news_material_retraction t ON t.materialId = origin.materialId
                                WHERE lower(origin.doi) = lower(r.doi))))
                """, Boolean.class, materialId, materialId, materialId));
    }

    public static boolean isNotice(JdbcTemplate jdbc, long revisionId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM t_news_material_revision
                    WHERE id = ? AND canonicalJson::jsonb ->> 'sourceIntegrity' = 'NOTICE')
                """, Boolean.class, revisionId));
    }
}
