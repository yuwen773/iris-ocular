package com.csust.eyediagnosis.service;

import com.csust.eyediagnosis.common.LogAnonymizer;
import com.csust.eyediagnosis.manager.CosManager;
import com.csust.eyediagnosis.manager.FileManager;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 患者数据扇出擦除：用户删除/注销时逐存储清理（DB 行 + COS 对象 + 推理缓存 + 向量）。
 *
 * <p>口径见 {@code docs/privacy-data-map.md}。执行顺序：先收集对象 key，再按
 * 「子表 → 父表」顺序物理删除，最后处理按图哈希共享的推理缓存（仅当无其他判读引用
 * 同一哈希时删）。COS/向量删除为 best-effort：失败只记日志（哈希化 key）不回滚
 * DB 删除，避免「对象删不掉导致账号也删不掉」；残留项由运维按日志复核。
 */
@Service
@Slf4j
public class PatientErasureService {

    private final JdbcTemplate jdbc;
    private final CosManager cosManager;

    @org.springframework.beans.factory.annotation.Autowired
    public PatientErasureService(JdbcTemplate jdbc, CosManager cosManager) {
        this.jdbc = jdbc;
        this.cosManager = cosManager;
    }

    /** 返回每类存储被清理的行数/对象数，供审计回执。 */
    public Map<String, Integer> eraseUser(Long userId) {
        Map<String, Integer> report = new LinkedHashMap<>();
        if (userId == null) {
            return report;
        }
        List<String> objectKeys = new ArrayList<>();
        collectKeys("SELECT useravatar FROM t_user WHERE id=?", userId, objectKeys);
        collectKeys("SELECT url FROM t_diagnosis WHERE userid=?", userId, objectKeys);
        collectKeys("SELECT objectkey FROM t_diagnosis_task WHERE userid=?", userId, objectKeys);
        collectKeys("SELECT objectkey FROM t_upload_task WHERE userid=?", userId, objectKeys);
        collectKeys("SELECT attachmentobjectkey FROM t_user_feedback WHERE userid=?", userId, objectKeys);
        collectKeys("SELECT fileurl FROM t_knowledge_document WHERE userid=?", userId, objectKeys);

        for (String raw : objectKeys) {
            String key = FileManager.objectKeyOf(raw);
            if (key == null) {
                continue;
            }
            try {
                cosManager.deleteObject(key);
            } catch (RuntimeException e) {
                log.warn("擦除用户数据时删除对象失败, keyHash={}", LogAnonymizer.objectKey(key));
            }
        }
        report.put("cosObjects", objectKeys.size());

        List<String> hashes = jdbc.queryForList(
                "SELECT DISTINCT imagehash FROM t_diagnosis WHERE userid=? AND imagehash IS NOT NULL", String.class, userId);

        // 子表 → 父表
        delete(report, "doctorReview", "DELETE FROM t_doctor_review WHERE taskid IN (SELECT taskid FROM t_diagnosis_task WHERE userid=?)", userId);
        delete(report, "patientAuthorization", "DELETE FROM t_patient_authorization WHERE userid=? OR taskid IN (SELECT taskid FROM t_diagnosis_task WHERE userid=?)", userId, userId);
        for (String table : List.of("t_patient_draft_message", "t_patient_draft_version", "t_patient_evidence_version",
                "t_patient_graph_execution", "t_patient_graph_node", "t_patient_draft_run")) {
            delete(report, table, "DELETE FROM " + table + " WHERE taskid IN (SELECT taskid FROM t_diagnosis_task WHERE userid=?)", userId);
        }
        delete(report, "collabEvent", "DELETE FROM t_agent_collab_event WHERE runid IN (SELECT runid FROM t_agent_collab_run WHERE owneruserid=? OR taskid IN (SELECT taskid FROM t_diagnosis_task WHERE userid=?))", userId, userId);
        delete(report, "collabRun", "DELETE FROM t_agent_collab_run WHERE owneruserid=? OR taskid IN (SELECT taskid FROM t_diagnosis_task WHERE userid=?)", userId, userId);
        delete(report, "diagnosisTask", "DELETE FROM t_diagnosis_task WHERE userid=?", userId);

        delete(report, "agentMessage", "DELETE FROM t_agent_message WHERE sessionid IN (SELECT sessionid FROM t_agent_session WHERE userid=?)", userId);
        delete(report, "agentToolAudit", "DELETE FROM t_agent_tool_audit WHERE userid=?", userId);
        delete(report, "agentSession", "DELETE FROM t_agent_session WHERE userid=?", userId);

        delete(report, "diagnosisAudit", "DELETE FROM t_diagnosis_audit WHERE diagnosisid IN (SELECT id FROM t_diagnosis WHERE userid=?)", userId);
        delete(report, "diagnosisRun", "DELETE FROM t_diagnosis_run WHERE userid=?", userId);
        delete(report, "diagnosis", "DELETE FROM t_diagnosis WHERE userid=?", userId);

        int vectors = deleteQuiet(report, "vectors",
                "DELETE FROM rag.iris_knowledge_vectors WHERE metadata ->> 'ownerUserId' = ?", String.valueOf(userId));
        if (vectors < 0) {
            vectors = 0;
        }
        delete(report, "knowledgeDocument", "DELETE FROM t_knowledge_document WHERE userid=?", userId);
        delete(report, "uploadTask", "DELETE FROM t_upload_task WHERE userid=?", userId);
        delete(report, "userFeedback", "DELETE FROM t_user_feedback WHERE userid=?", userId);
        delete(report, "userNotification", "DELETE FROM t_user_notification WHERE userid=?", userId);
        delete(report, "wechatBinding", "DELETE FROM t_user_wechat WHERE userid=?", userId);

        int cacheDeleted = 0;
        for (String hash : hashes) {
            if (hash == null || hash.isBlank()) {
                continue;
            }
            Integer remaining = jdbc.queryForObject("SELECT COUNT(*) FROM t_diagnosis WHERE imagehash=?", Integer.class, hash);
            if (remaining != null && remaining == 0) {
                cacheDeleted += jdbc.update("DELETE FROM t_inference_cache WHERE imagehash=?", hash);
            }
        }
        report.put("inferenceCache", cacheDeleted);
        report.put("vectors", vectors);
        log.info("患者数据扇出擦除完成, userHash={}, report={}", LogAnonymizer.userId(userId), report);
        return report;
    }

    private void collectKeys(String sql, Long userId, List<String> out) {
        try {
            out.addAll(jdbc.queryForList(sql, String.class, userId));
        } catch (RuntimeException e) {
            log.warn("擦除用户数据时收集对象 key 失败: {}", e.getClass().getSimpleName());
        }
    }

    private void delete(Map<String, Integer> report, String name, String sql, Object... args) {
        int rows = deleteQuiet(report, name, sql, args);
        if (rows < 0) {
            report.merge("failedDeletes", 1, Integer::sum);
            report.put(name, 0);
        } else {
            report.put(name, rows);
        }
    }

    /** 返回 -1 表示数据库删除失败；调用方据此阻止删除用户行，保留可重试的入口。 */
    private int deleteQuiet(Map<String, Integer> report, String name, String sql, Object... args) {
        try {
            return jdbc.update(sql, args);
        } catch (RuntimeException e) {
            log.warn("擦除 {} 失败（已跳过，继续其余存储）: {}", name, e.getClass().getSimpleName());
            return -1;
        }
    }
}
