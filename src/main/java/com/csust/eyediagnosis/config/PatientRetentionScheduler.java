package com.csust.eyediagnosis.config;

import com.csust.eyediagnosis.common.LogAnonymizer;
import com.csust.eyediagnosis.manager.CosManager;
import com.csust.eyediagnosis.manager.FileManager;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 患者数据保留期清理：把逻辑删除/已失效的数据在保留期到期后物理清除。
 *
 * <p>与通知清理互补（通知走 {@code NotificationCleanupScheduler}）。本类只碰：
 * 逻辑删的 Agent 会话（及其消息/工具审计/发件箱）、逻辑删的判读（及其审计与 COS 对象）、
 * 过期/已失效的患者授权。多实例并发执行幂等；按批删除避免大事务锁表。
 * 数据口径见 {@code docs/privacy-data-map.md}。
 *
 * <p>总开关默认关闭：物理删除不可逆，需部署方确认保留期口径后显式开启。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class PatientRetentionScheduler {

    private final JdbcTemplate jdbc;
    private final PatientRetentionSettings settings;
    private final CosManager cosManager;

    /** 每天 03:50（避开备份与通知清理窗口）。 */
    @Scheduled(cron = "0 50 3 * * *")
    public void purge() {
        if (!settings.isEnabled()) {
            return;
        }
        try {
            if (settings.getDeletedSessionDays() > 0) {
                purgeDeletedSessions(Instant.now().minus(settings.getDeletedSessionDays(), ChronoUnit.DAYS));
            }
            if (settings.getDeletedDiagnosisDays() > 0) {
                purgeDeletedDiagnoses(Instant.now().minus(settings.getDeletedDiagnosisDays(), ChronoUnit.DAYS));
            }
            if (settings.getExpiredAuthorizationDays() > 0) {
                purgeExpiredAuthorizations(Instant.now().minus(settings.getExpiredAuthorizationDays(), ChronoUnit.DAYS));
            }
        } catch (RuntimeException e) {
            log.warn("患者数据保留期清理失败: {}", e.getClass().getSimpleName());
        }
    }

    private void purgeDeletedSessions(Instant before) {
        Timestamp cutoff = Timestamp.from(before);
        // 子表先删：PG 基线没有 ON DELETE CASCADE，只删会话行会留下消息与审计孤儿。
        jdbc.update("DELETE FROM t_agent_message WHERE sessionid IN "
                + "(SELECT sessionid FROM t_agent_session WHERE isdelete=1 AND updatedtime < ?)", cutoff);
        jdbc.update("DELETE FROM t_agent_tool_audit WHERE sessionid IN "
                + "(SELECT sessionid FROM t_agent_session WHERE isdelete=1 AND updatedtime < ?)", cutoff);
        jdbc.update("DELETE FROM t_agent_message_outbox WHERE sessionid IN "
                + "(SELECT sessionid FROM t_agent_session WHERE isdelete=1 AND updatedtime < ?)", cutoff);
        int removed = jdbc.update("DELETE FROM t_agent_session WHERE isdelete=1 AND updatedtime < ?", cutoff);
        if (removed > 0) {
            log.info("保留期清理逻辑删会话 {} 个", removed);
        }
    }

    private void purgeDeletedDiagnoses(Instant before) {
        Timestamp cutoff = Timestamp.from(before);
        int batchSize = Math.max(1, settings.getBatchSize());
        int totalRemoved = 0;
        while (true) {
            // 按逻辑删除时间 deletedtime 计算保留期；存量为 NULL 的逻辑删行不自动清理。
            List<java.util.Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT id, url FROM t_diagnosis WHERE isdelete=1 AND deletedtime IS NOT NULL "
                            + "AND deletedtime < ? ORDER BY id LIMIT ?",
                    cutoff, batchSize);
            if (rows.isEmpty()) {
                break;
            }
            List<Long> purgeableIds = new ArrayList<>();
            int failedObjects = 0;
            for (java.util.Map<String, Object> row : rows) {
                Long id = ((Number) row.get("id")).longValue();
                String key = FileManager.objectKeyOf((String) row.get("url"));
                if (key != null) {
                    try {
                        cosManager.deleteObject(key);
                    } catch (RuntimeException e) {
                        failedObjects++;
                        log.warn("保留期清理对象失败，保留数据库行, keyHash={}", LogAnonymizer.objectKey(key));
                        continue;
                    }
                }
                purgeableIds.add(id);
            }
            if (!purgeableIds.isEmpty()) {
                deleteDiagnosisRows(purgeableIds);
                totalRemoved += purgeableIds.size();
            }
            if (rows.size() < batchSize || purgeableIds.isEmpty()) {
                if (failedObjects > 0) {
                    log.warn("保留期清理判读有 {} 条对象删除失败，数据库行保留待下次重试", failedObjects);
                }
                break;
            }
        }
        if (totalRemoved > 0) {
            log.info("保留期清理逻辑删判读 {} 条", totalRemoved);
        }
    }

    private void deleteDiagnosisRows(List<Long> ids) {
        String placeholders = String.join(",", Collections.nCopies(ids.size(), "?"));
        jdbc.update("DELETE FROM t_diagnosis_audit WHERE diagnosisid IN (" + placeholders + ")", ids.toArray());
        jdbc.update("DELETE FROM t_diagnosis WHERE id IN (" + placeholders + ")", ids.toArray());
    }

    private void purgeExpiredAuthorizations(Instant before) {
        int removed = jdbc.update(
                "DELETE FROM t_patient_authorization WHERE status IN ('EXPIRED','REVOKED','INVALIDATED','RESTRICTED') "
                        + "AND COALESCE(authorizedat, expiresat) < ?",
                Timestamp.from(before));
        if (removed > 0) {
            log.info("保留期清理失效患者授权 {} 条", removed);
        }
    }
}
