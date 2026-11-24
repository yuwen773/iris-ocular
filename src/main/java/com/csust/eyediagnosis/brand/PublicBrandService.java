package com.csust.eyediagnosis.brand;

import com.csust.eyediagnosis.controlcenter.model.entity.ConfigActivePointer;
import com.csust.eyediagnosis.controlcenter.model.entity.ConfigRelease;
import com.csust.eyediagnosis.controlcenter.registry.ConfigKey;
import com.csust.eyediagnosis.controlcenter.registry.ConfigRegistry;
import com.csust.eyediagnosis.controlcenter.service.ConfigPayloadCodec;
import com.csust.eyediagnosis.mapper.ConfigActivePointerMapper;
import com.csust.eyediagnosis.mapper.ConfigReleaseMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.Map;
import java.util.Objects;

/**
 * 公开品牌读取适配（WP-02A）。
 *
 * <p>只认「当前活跃 release」这一份不可变快照：草稿、未发布内容、失败事务里的
 * 中间值都不可能出现在这里。读取链路的三条规则全部来自 WP-00 的边界文档：
 * <ul>
 *   <li><b>非阻塞</b>：首页先用内置品牌渲染，本接口只负责「到了就替换」；</li>
 *   <li><b>内置回退</b>：从未发布、指针损坏、载荷损坏、schema 不兼容、数据库读失败，
 *       一律返回 {@code source=BUILTIN} 的内置品牌，而不是 5xx；</li>
 *   <li><b>只暴露展示字段</b>：返回 {@link PublicBrandVO#siteName()} /
 *       {@link PublicBrandVO#shortName()} 与内置资源路径，草稿与资产内部信息不外泄。</li>
 * </ul>
 *
 * <p>注意：本服务<b>不</b>依赖 {@code eye-diagnosis.control-center.enabled}。
 * 配置中心默认关闭时站点仍然需要品牌；关闭只意味着没人能发布，读取照常回落到默认值。
 */
@Slf4j
@Service
public class PublicBrandService {

    /** 内置品牌资源：与 {@code web/public/brand}、{@code Wordmark} 使用同一批文件。 */
    static final PublicBrandVO.AssetPaths BUILTIN_LOGO =
            new PublicBrandVO.AssetPaths("/brand/iris-optical-light-96.png",
                    "/brand/iris-optical-dark-96.png");
    static final PublicBrandVO.AssetPaths BUILTIN_FAVICON =
            new PublicBrandVO.AssetPaths("/brand/iris-favicon.ico", "/brand/iris-favicon.ico");

    private final ConfigRegistry registry;
    private final ConfigPayloadCodec codec;
    private final ConfigActivePointerMapper pointerMapper;
    private final ConfigReleaseMapper releaseMapper;

    public PublicBrandService(ConfigRegistry registry,
                              ConfigPayloadCodec codec,
                              ConfigActivePointerMapper pointerMapper,
                              ConfigReleaseMapper releaseMapper) {
        this.registry = registry;
        this.codec = codec;
        this.pointerMapper = pointerMapper;
        this.releaseMapper = releaseMapper;
    }

    /**
     * 读取当前公开品牌。
     *
     * <p>这条方法<b>不允许抛异常</b>：公开品牌读取是首页的非阻断依赖
     * （PRD「性能与稳定性」），任何存储/解析异常都必须降级为内置默认值。
     */
    public PublicBrandVO read() {
        try {
            ConfigActivePointer pointer = pointerMapper.selectById(ConfigActivePointer.SINGLETON_ID);
            Long releaseId = pointer == null ? null : pointer.getReleaseId();
            if (releaseId == null) {
                return builtin();
            }

            ConfigRelease release = releaseMapper.selectById(releaseId);
            if (release == null) {
                // 指针指向不存在的 release：数据被外部改坏。管理端读取故意显式失败，
                // 公开端则必须回退——首页不能因为一次脏数据整页不可用。
                log.error("公开品牌：活跃指针指向不存在的 release, releaseId={}", releaseId);
                return builtin();
            }
            if (!Objects.equals(release.getSchemaVersion(), ConfigRegistry.SCHEMA_VERSION)) {
                log.warn("公开品牌：活跃版本 schema 不受支持, schemaVersion={}, expected={}",
                        release.getSchemaVersion(), ConfigRegistry.SCHEMA_VERSION);
                return builtin();
            }

            Map<String, Object> values = codec.overlay(registry.defaults(), codec.parse(release.getPayload()));
            return new PublicBrandVO(
                    text(values.get(ConfigKey.SITE_NAME.key()), ConfigKey.SITE_NAME.defaultValue()),
                    text(values.get(ConfigKey.SHORT_NAME.key()), ConfigKey.SHORT_NAME.defaultValue()),
                    BUILTIN_LOGO,
                    BUILTIN_FAVICON,
                    release.getReleaseVersion(),
                    PublicBrandVO.SOURCE_PUBLISHED,
                    release.getCreatedTime());
        } catch (RuntimeException ex) {
            log.warn("公开品牌读取失败，回退内置默认值: {}", ex.toString());
            return builtin();
        }
    }

    /**
     * 弱 ETag 的取值（含 {@code W/} 前缀）。
     *
     * <p>只覆盖会影响展示结果的字段：同一份展示内容无论 release 号怎么变，
     * 都得到同一个 ETag；反过来只要名字变了，ETag 一定变。
     */
    public String fingerprint(PublicBrandVO brand) {
        String material = brand.source() + "\n" + brand.siteName() + "\n" + brand.shortName();
        return "W/\"" + codec.digest(material) + "\"";
    }

    private PublicBrandVO builtin() {
        return new PublicBrandVO(
                ConfigKey.SITE_NAME.defaultValue(),
                ConfigKey.SHORT_NAME.defaultValue(),
                BUILTIN_LOGO,
                BUILTIN_FAVICON,
                null,
                PublicBrandVO.SOURCE_BUILTIN,
                null);
    }

    /** 非字符串或空白值回落到默认值：公开端宁可显示默认名，也不显示 {@code "null"}。 */
    private static String text(Object value, String fallback) {
        if (!(value instanceof String text) || text.isBlank()) {
            return fallback;
        }
        return text.trim();
    }
}
