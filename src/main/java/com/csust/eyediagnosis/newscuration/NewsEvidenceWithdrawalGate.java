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
                SELECT EXISTS (SELECT 1 FROM v_news_retracted_material WHERE materialId = ?)
                """, Boolean.class, materialId));
    }

    public static boolean hasUnreviewedConcern(JdbcTemplate jdbc, long materialId, long revisionId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (
                    SELECT 1 FROM t_news_material m
                      JOIN t_news_material_revision r ON r.materialId = m.id AND r.id IN (?, m.latestRevisionId)
                      JOIN t_news_material_concern c ON c.materialRevisionId = r.id
                    WHERE m.id = ? AND r.canonicalJson::jsonb ->> 'sourceIntegrity' = 'CONCERN'
                      AND NOT EXISTS (SELECT 1 FROM t_news_evidence_verification v
                        WHERE v.materialRevisionId = r.id AND v.attribute = 'INTEGRITY'
                          AND v.value = 'VERIFIED' AND v.revokedAt IS NULL))
                """, Boolean.class, revisionId, materialId));
    }

    public static boolean isNotice(JdbcTemplate jdbc, long revisionId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM t_news_material_revision
                    WHERE id = ? AND canonicalJson::jsonb ->> 'sourceIntegrity' = 'NOTICE')
                """, Boolean.class, revisionId));
    }
}
