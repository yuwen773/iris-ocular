package com.csust.eyediagnosis.brand;

import java.util.Date;

/**
 * 公开品牌配置（PRD FR-04 / API 契约 §2 {@code GET /api/system/brand}）。
 *
 * <p>只暴露允许公开展示的字段：站点名、短名、Logo / Favicon 的展示路径。
 * 草稿、资产内部 ID、存储路径、审计信息一律不出现在这里——这是公开端点，
 * 也是「未发布不外泄」的最后一个出口。
 *
 * @param logo      双主题 Logo 展示路径；WP-02A 固定为内置资源
 * @param favicon   双主题 Favicon 展示路径；WP-02A 固定为内置资源
 * @param releaseVersion 当前已发布版本号；{@code BUILTIN} 时为 null
 * @param source    {@value #SOURCE_PUBLISHED} / {@value #SOURCE_BUILTIN}
 * @param updatedAt 当前发布版本的创建时间；{@code BUILTIN} 时为 null
 */
public record PublicBrandVO(String siteName,
                            String shortName,
                            AssetPaths logo,
                            AssetPaths favicon,
                            Long releaseVersion,
                            String source,
                            Date updatedAt) {

    /** 返回的是当前已发布快照。 */
    public static final String SOURCE_PUBLISHED = "PUBLISHED";

    /** 读取失败或从未发布：返回内置默认品牌（ADR D8）。 */
    public static final String SOURCE_BUILTIN = "BUILTIN";

    /** 双主题资源路径。 */
    public record AssetPaths(String light, String dark) {
    }

    public boolean published() {
        return SOURCE_PUBLISHED.equals(source);
    }
}
