package com.csust.eyediagnosis.config;

import com.csust.eyediagnosis.manager.CosManager;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

/** 保留期清理：默认关闭、按 deletedtime 计算、对象删除失败时保留数据库行。 */
class PatientRetentionSchedulerTest {

    private static final class RecordingJdbc extends JdbcTemplate {
        final List<String> updates = new ArrayList<>();
        final List<Object[]> updateArgs = new ArrayList<>();
        final List<String> queries = new ArrayList<>();
        List<Map<String, Object>> queryRows = List.of();

        @Override
        public int update(String sql, Object... args) {
            updates.add(sql);
            updateArgs.add(args);
            return 1;
        }

        @Override
        public List<Map<String, Object>> queryForList(String sql, Object... args) {
            queries.add(sql);
            return queryRows;
        }
    }

    @Test
    void defaultSettingsKeepPhysicalPurgeDisabled() {
        assertFalse(new PatientRetentionSettings().isEnabled());
    }

    @Test
    void disabledSchedulerDoesNothing() {
        RecordingJdbc jdbc = new RecordingJdbc();
        PatientRetentionScheduler scheduler = new PatientRetentionScheduler(
                jdbc, new PatientRetentionSettings(), mock(CosManager.class));

        scheduler.purge();

        assertTrue(jdbc.updates.isEmpty());
        assertTrue(jdbc.queries.isEmpty());
    }

    @Test
    void diagnosisPurgeUsesDeletedTimeAndSkipsRowsWhoseObjectDeletionFailed() {
        RecordingJdbc jdbc = new RecordingJdbc();
        Map<String, Object> failed = new LinkedHashMap<>();
        failed.put("id", 1L);
        failed.put("url", "private/7/a.png");
        Map<String, Object> ok = new LinkedHashMap<>();
        ok.put("id", 2L);
        ok.put("url", "private/7/b.png");
        jdbc.queryRows = List.of(failed, ok);

        CosManager cos = mock(CosManager.class);
        doThrow(new RuntimeException("cos down")).when(cos).deleteObject("private/7/a.png");

        PatientRetentionSettings settings = new PatientRetentionSettings();
        settings.setEnabled(true);
        PatientRetentionScheduler scheduler = new PatientRetentionScheduler(jdbc, settings, cos);

        scheduler.purge();

        assertTrue(jdbc.queries.stream().anyMatch(sql -> sql.contains("deletedtime") && !sql.contains("createtime")),
                "判读清理必须按 deletedtime 计算保留期: " + jdbc.queries);
        verify(cos).deleteObject("private/7/a.png");
        verify(cos).deleteObject("private/7/b.png");
        String diagnosisDelete = jdbc.updates.stream()
                .filter(sql -> sql.startsWith("DELETE FROM t_diagnosis WHERE id IN"))
                .findFirst().orElseThrow();
        assertEquals(1, diagnosisDelete.chars().filter(ch -> ch == '?').count(),
                "只应删除对象删除成功的判读行: " + diagnosisDelete);
        Object[] args = jdbc.updateArgs.get(jdbc.updates.indexOf(diagnosisDelete));
        assertEquals(2L, args[0]);
    }
}
