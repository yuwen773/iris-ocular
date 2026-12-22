package com.csust.eyediagnosis.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * 患者数据保留期（逻辑删后的物理清理）。
 *
 * <p>只清理「已删除/已失效」的行；在用的患者记录不按时间自动消失。
 * 天数 ≤0 表示关闭该类清理。
 */
@Component
@ConfigurationProperties(prefix = "eye-diagnosis.retention")
@Data
public class PatientRetentionSettings {

    /** 已逻辑删除的 Agent 会话/消息/审计保留天数（默认 30）。 */
    private int deletedSessionDays = 30;

    /** 已逻辑删除的判读记录保留天数（默认 90），到期物理删除并删 COS 对象。 */
    private int deletedDiagnosisDays = 90;

    /** 已失效/过期的患者授权记录保留天数（默认 30）。 */
    private int expiredAuthorizationDays = 30;

    /** 清理批大小。 */
    private int batchSize = 500;

    /** 总开关（默认关：物理清理是不可逆操作，需部署方显式开启）。 */
    private boolean enabled = false;
}
