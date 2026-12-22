package com.csust.eyediagnosis.common;

/**
 * 日志里的主体标识匿名单一入口。
 *
 * <p>运行日志不得出现原始 userId 与任何患者输入：关联一次请求只需要一个稳定的短哈希。
 * 口径只有一份——同一轮对话在控制器里记的 {@code userIdHash}，和流式闸门里记的
 * 必须是同一个值，否则排查时对不上号。
 */
public final class LogAnonymizer {

    private LogAnonymizer() {
    }

    /** 对象 key / 文件路径 → 日志用短哈希：保留可关联性，去掉可定位性（key 含 userId 前缀）。 */
    public static String objectKey(String value) {
        if (value == null || value.isBlank()) {
            return "none";
        }
        try {
            return Sha256.hexUtf8(value).substring(0, 12);
        } catch (Exception e) {
            return "unavailable";
        }
    }

    /** userId → 日志用的短哈希（SHA-256 前 12 位十六进制）。 */
    public static String userId(Long userId) {
        if (userId == null) {
            return "anonymous";
        }
        try {
            return Sha256.hexUtf8(String.valueOf(userId)).substring(0, 12);
        } catch (Exception e) {
            return "unavailable";
        }
    }
}
