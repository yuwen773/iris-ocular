package com.csust.eyediagnosis.common;

import java.util.Objects;

/**
 * jsonb 列的文本读取单一入口。
 *
 * <p>JDBC 读 PG {@code jsonb} 返回的是 {@code PGobject}，对其做 {@code (String)} 强转
 * 编译期合法、mock 单测不暴露、只在真 PG 上炸 {@code ClassCastException}。
 * 所有 jsonb 列读取统一走这里（内部 {@code Objects.toString}），禁止再对 Map 行里的
 * jsonb 列写 {@code (String) row.get(...)} 强转；普通文本列不受此限。
 */
public final class JsonTexts {

    private JsonTexts() {
    }

    /** jsonb 值 → JSON 文本；null 归一为给定的空默认（通常空串）。 */
    public static String of(Object value) {
        return Objects.toString(value, "");
    }

    /** jsonb 值 → JSON 文本；null 时返回 {@code defaultValue}。 */
    public static String of(Object value, String defaultValue) {
        return Objects.toString(value, defaultValue);
    }
}
