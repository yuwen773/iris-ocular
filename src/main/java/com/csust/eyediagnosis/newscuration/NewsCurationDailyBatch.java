package com.csust.eyediagnosis.newscuration;

import com.csust.eyediagnosis.exception.BusinessException;
import com.csust.eyediagnosis.exception.ErrorCode;
import com.csust.eyediagnosis.model.entity.User;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Async;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Slf4j
@Component
public class NewsCurationDailyBatch {

    private static final String ACTOR = "system:news-daily-batch";
    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private static final int MATERIALS_TO_INSPECT = 100;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;
    private final NewsCurationProperties properties;
    private final NewsCurationService curation;

    public NewsCurationDailyBatch(JdbcTemplate jdbc, PlatformTransactionManager manager,
                                  NewsCurationProperties properties, NewsCurationService curation) {
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(manager);
        this.properties = properties;
        this.curation = curation;
    }

    @Async("newsCurationBatchExecutor")
    @Scheduled(cron = "0 * * * * *", zone = "Asia/Shanghai")
    public void tick() {
        ZonedDateTime now = ZonedDateTime.now(ZONE);
        if (!now.toLocalTime().isBefore(properties.getDailyBatchStart())) {
            runDay(now.toLocalDate());
        }
    }

    public void runDay(LocalDate day) {
        if (!enabled() || !Boolean.TRUE.equals(transactions.execute(tx -> claim(day)))) {
            return;
        }
        try {
            curation.resolveRunProfileKey();
            if (!hasCapacity(day)) {
                finish(day, "CAPACITY", "EDITORIAL_QUEUE_FULL");
                return;
            }
            List<RankedCall> eligible = new ArrayList<>();
            String completionReason = null;
            List<Long> revisionIds = materials();
            if (!revisionIds.isEmpty() && !hasCapacity(day)) {
                finish(day, "CAPACITY", "EDITORIAL_QUEUE_FULL");
                return;
            }
            Map<Long, NewsCurationService.RevisionCuration> described = new HashMap<>();
            for (NewsCurationService.RevisionCuration row : curation.describeRevisions(revisionIds)) {
                described.put(row.materialRevisionId(), row);
            }
            scan: for (long revisionId : revisionIds) {
                if (!hasCapacity(day)) {
                    finish(day, "CAPACITY", "EDITORIAL_QUEUE_FULL");
                    return;
                }
                var revision = described.get(revisionId);
                if (revision == null || !revision.curatable()) {
                    continue;
                }
                NewsCurationService.ModelRun run;
                try {
                    run = curation.runAdminCuration(revisionId, ACTOR);
                } catch (IllegalStateException ex) {
                    if (materialNoLongerEligible(ex)) {
                        continue;
                    }
                    if (!"BUDGET_EXHAUSTED".equals(ex.getMessage())) {
                        throw ex;
                    }
                    completionReason = "BUDGET_EXHAUSTED";
                    break;
                }
                switch (run.receipt().state()) {
                    case SUCCEEDED -> {
                        int score = run.frozenOutput().path("relevanceScore").intValue();
                        if (run.frozenOutput().path("content").isObject() && NewsEvidenceVerifier.meetsEditorialRelevance(score)) {
                            int evidenceRank = "RESEARCH_INSIGHT".equals(revision.eligibleType()) ? 2
                                    : "METADATA_ONLY".equals(revision.evidenceTier()) ? 0 : 1;
                            eligible.add(new RankedCall(run.receipt().callId(), score, evidenceRank,
                                    revision.publishedOn()));
                            if (eligible.size() == NewsEditorialQueue.LIMIT * 2) {
                                break scan;
                            }
                        } else {
                            enqueue(day, run.receipt().callId());
                        }
                    }
                    case FAILED_CHARGED -> {
                        if (!"INVALID_STRUCTURED_OUTPUT".equals(run.receipt().errorCode())) {
                            finish(day, "FAULT", "MODEL_FAILED_CHARGED");
                            return;
                        }
                    }
                    default -> {
                        finish(day, "FAULT", "MODEL_" + run.receipt().state().name());
                        return;
                    }
                }
            }
            eligible.sort(Comparator.comparingInt(RankedCall::relevance).reversed()
                    .thenComparing(Comparator.comparingInt(RankedCall::evidenceRank).reversed())
                    .thenComparing(RankedCall::publishedOn, Comparator.nullsLast(Comparator.reverseOrder())));
            for (RankedCall call : eligible) {
                if (!hasCapacity(day)) {
                    finish(day, "CAPACITY", "EDITORIAL_QUEUE_FULL");
                    return;
                }
                enqueue(day, call.callId());
            }
            finish(day, "COMPLETE", completionReason);
        } catch (RuntimeException ex) {
            if ("EDITORIAL_QUEUE_FULL".equals(ex.getMessage())) {
                finish(day, "CAPACITY", "EDITORIAL_QUEUE_FULL");
                return;
            }
            log.warn("News curation batch {} stopped with {}", day, ex.getClass().getSimpleName());
            finish(day, "FAULT", "BATCH_FAILED");
        }
    }

    private record RankedCall(String callId, int relevance, int evidenceRank, String publishedOn) {
    }

    public record Batch(LocalDate day, String status, int sent, String reason) {
    }

    public record Status(boolean enabled, int pending, int queueLimit, String pauseReason, Batch latest,
                         boolean canManage) {
    }

    public Status status(User actor) {
        String pause = jdbc.queryForObject("SELECT pauseReason FROM t_news_curation_batch_control WHERE id = 1",
                String.class);
        List<Batch> rows = jdbc.query("""
                SELECT batchDay, status, sent, reason
                FROM t_news_curation_daily_batch ORDER BY batchDay DESC LIMIT 1
                """, (rs, row) -> new Batch(rs.getObject("batchDay", LocalDate.class),
                rs.getString("status"), rs.getInt("sent"), rs.getString("reason")));
        return new Status(enabled(), NewsEditorialQueue.pending(jdbc), NewsEditorialQueue.LIMIT,
                pause, rows.isEmpty() ? null : rows.getFirst(), isOnDuty(actor));
    }

    public Status setPaused(boolean paused, User actor) {
        if (!isOnDuty(actor)) {
            throw new BusinessException(ErrorCode.NO_AUTH_ERROR, "每日精选由值班人暂停或恢复");
        }
        transactions.executeWithoutResult(tx -> {
            NewsEditorialQueue.lockAndReadPause(jdbc);
            if (!paused && hasUnknownOutcome()) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "先完成生产模型结果对账，再恢复供稿");
            }
            savePause(paused ? "MANUAL" : null, "admin:" + actor.getId());
            if (paused) {
                jdbc.update("""
                        UPDATE t_news_curation_daily_batch SET status = 'PAUSED', reason = 'MANUAL', finishedAt = now()
                        WHERE status = 'RUNNING'
                        """);
            }
        });
        return status(actor);
    }

    private boolean isOnDuty(User actor) {
        return actor != null && actor.getId() != null && properties.getOnDutyIds().contains(actor.getId());
    }

    private boolean enabled() {
        return properties.isDailyBatchEnabled() && properties.isEnabled()
                && properties.getDailyBatchSources().contains("europe-pmc");
    }

    private boolean claim(LocalDate day) {
        String pause = NewsEditorialQueue.lockAndReadPause(jdbc);
        int expired = jdbc.update("""
                UPDATE t_news_curation_daily_batch
                SET status = 'FAULT', reason = 'INTERRUPTED', finishedAt = now()
                WHERE status = 'RUNNING' AND startedAt < now() - interval '2 hours'
                """);
        if (expired > 0) {
            savePause("INTERRUPTED", ACTOR);
            return false;
        }
        if (pause != null) {
            return false;
        }
        if (hasUnknownOutcome()) {
            savePause("AWAITING_RECONCILIATION", ACTOR);
            return false;
        }
        return jdbc.update("""
                INSERT INTO t_news_curation_daily_batch (batchDay, status) VALUES (?, 'RUNNING')
                ON CONFLICT DO NOTHING
                """, day) == 1;
    }

    private boolean hasUnknownOutcome() {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM t_news_model_call_receipt
                    WHERE (callIdentityJson::jsonb ->> 'namespace') = 'production'
                      AND (state = 'OUTCOME_UNKNOWN'
                           OR (state IN ('RESERVED', 'DISPATCHED') AND deadlineAt <= now())))
                """, Boolean.class));
    }

    private boolean hasCapacity(LocalDate day) {
        Integer sent = jdbc.query("""
                SELECT sent FROM t_news_curation_daily_batch WHERE batchDay = ? AND status = 'RUNNING'
                """, rs -> rs.next() ? rs.getInt(1) : null, day);
        return sent != null && sent < NewsEditorialQueue.LIMIT && NewsEditorialQueue.pending(jdbc) < NewsEditorialQueue.LIMIT;
    }

    private List<Long> materials() {
        return jdbc.query("""
                SELECT r.id
                FROM t_news_material_revision r
                  JOIN t_news_material m ON m.id = r.materialId AND m.latestRevisionId = r.id
                  JOIN t_news_source s ON s.source = r.source AND s.enabled = 1
                WHERE r.source = ANY (string_to_array(?, ','))
                  AND NOT EXISTS (SELECT 1 FROM t_news_curation_candidate c
                                  WHERE c.materialRevisionId = r.id AND c.supersededAt IS NULL)
                ORDER BY CASE WHEN r.abstractText IS NOT NULL THEN 0 WHEN r.trialJson IS NOT NULL THEN 1 ELSE 2 END,
                         r.publishedOn DESC NULLS LAST, r.visibleAt DESC, r.id DESC
                LIMIT ?
                """, (rs, row) -> rs.getLong(1), String.join(",", properties.getDailyBatchSources()), MATERIALS_TO_INSPECT);
    }

    private void enqueue(LocalDate day, String callId) {
        try {
            transactions.executeWithoutResult(tx -> {
                if (NewsEditorialQueue.lockAndReadPause(jdbc) != null || !hasCapacity(day)) {
                    return;
                }
                var candidate = curation.materializeCandidate(callId, ACTOR);
                if (candidate.created() && "CURATED_NEEDS_REVIEW".equals(candidate.status())) {
                    jdbc.update("UPDATE t_news_curation_daily_batch SET sent = sent + 1 WHERE batchDay = ?", day);
                }
            });
        } catch (IllegalStateException ex) {
            if (!materialNoLongerEligible(ex)) {
                throw ex;
            }
        }
    }

    private static boolean materialNoLongerEligible(IllegalStateException problem) {
        String code = problem.getMessage();
        return "MATERIAL_REVISION_SUPERSEDED".equals(code)
                || "EVIDENCE_VERIFICATION_STALE".equals(code)
                || (code != null && code.startsWith("EVIDENCE_GATE_SKIP:"));
    }

    private void finish(LocalDate day, String status, String reason) {
        transactions.executeWithoutResult(tx -> {
            String pause = NewsEditorialQueue.lockAndReadPause(jdbc);
            int changed = jdbc.update("""
                    UPDATE t_news_curation_daily_batch SET status = ?, reason = ?, finishedAt = now()
                    WHERE batchDay = ? AND status = 'RUNNING'
                    """, status, reason, day);
            if (changed == 1 && "FAULT".equals(status) && pause == null) {
                savePause(reason, ACTOR);
            }
        });
    }

    private void savePause(String reason, String actor) {
        jdbc.update("""
                UPDATE t_news_curation_batch_control SET pauseReason = ?, updatedBy = ?, updatedAt = now() WHERE id = 1
                """, reason, actor);
    }
}
