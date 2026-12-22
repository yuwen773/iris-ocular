package com.csust.eyediagnosis.newscuration;

import org.springframework.jdbc.core.JdbcTemplate;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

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

    /** Batch facts for the three withdrawal/integrity gates, loaded in one query. */
    public record GateFacts(Set<Long> retractedMaterialIds, Set<Long> noticeRevisionIds,
                            Map<Long, Set<Long>> concernRevisionIds, Map<Long, Long> latestRevisionIds) {
        public boolean retracted(long materialId) {
            return retractedMaterialIds.contains(materialId);
        }

        public boolean notice(long revisionId) {
            return noticeRevisionIds.contains(revisionId);
        }

        public boolean unreviewedConcern(long materialId, long revisionId) {
            Set<Long> concerned = concernRevisionIds.get(materialId);
            if (concerned == null) {
                return false;
            }
            Long latest = latestRevisionIds.get(materialId);
            return concerned.contains(revisionId) || (latest != null && concerned.contains(latest));
        }
    }

    public static GateFacts gateFacts(JdbcTemplate jdbc, Collection<Long> materialIds,
                                      Collection<Long> revisionIds) {
        Set<Long> retracted = new HashSet<>();
        Set<Long> notices = new HashSet<>();
        Map<Long, Set<Long>> concerns = new HashMap<>();
        Map<Long, Long> latest = new HashMap<>();
        List<Long> materials = distinctIds(materialIds);
        List<Long> revisions = distinctIds(revisionIds);
        if (materials.isEmpty() || revisions.isEmpty()) {
            return new GateFacts(retracted, notices, concerns, latest);
        }
        List<Object> args = new ArrayList<>();
        args.addAll(materials);
        args.addAll(revisions);
        args.addAll(materials);
        String sql = "SELECT 1, materialId, CAST(NULL AS bigint), CAST(NULL AS bigint) "
                + "FROM v_news_retracted_material WHERE materialId IN (" + placeholders(materials.size()) + ") "
                + "UNION ALL "
                + "SELECT 2, CAST(NULL AS bigint), id, CAST(NULL AS bigint) "
                + "FROM t_news_material_revision WHERE id IN (" + placeholders(revisions.size()) + ") "
                + "AND canonicalJson::jsonb ->> 'sourceIntegrity' = 'NOTICE' "
                + "UNION ALL "
                + "SELECT 3, m.id, r.id, m.latestRevisionId "
                + "FROM t_news_material m "
                + "  JOIN t_news_material_revision r ON r.materialId = m.id "
                + "  JOIN t_news_material_concern c ON c.materialRevisionId = r.id "
                + "WHERE m.id IN (" + placeholders(materials.size()) + ") "
                + "  AND r.canonicalJson::jsonb ->> 'sourceIntegrity' = 'CONCERN' "
                + "  AND NOT EXISTS (SELECT 1 FROM t_news_evidence_verification v "
                + "    WHERE v.materialRevisionId = r.id AND v.attribute = 'INTEGRITY' "
                + "      AND v.value = 'VERIFIED' AND v.revokedAt IS NULL)";
        jdbc.query(sql, rs -> {
            int kind = rs.getInt(1);
            if (kind == 1) {
                retracted.add(rs.getLong(2));
            } else if (kind == 2) {
                notices.add(rs.getLong(3));
            } else if (kind == 3) {
                long materialId = rs.getLong(2);
                concerns.computeIfAbsent(materialId, key -> new HashSet<>()).add(rs.getLong(3));
                Object latestValue = rs.getObject(4);
                latest.put(materialId, latestValue == null ? null : ((Number) latestValue).longValue());
            }
        }, args.toArray());
        return new GateFacts(retracted, notices, concerns, latest);
    }

    private static List<Long> distinctIds(Collection<Long> raw) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        return new ArrayList<>(new LinkedHashSet<>(raw));
    }

    private static String placeholders(int count) {
        return String.join(",", Collections.nCopies(count, "?"));
    }
}
