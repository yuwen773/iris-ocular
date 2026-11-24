package com.csust.eyediagnosis.brand;

import com.csust.eyediagnosis.common.BaseResponse;
import com.csust.eyediagnosis.common.ResultUtils;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 公开品牌配置读取（WP-02A，API 契约 §2）。
 *
 * <p>匿名可访问，且<b>不</b>受 {@code eye-diagnosis.control-center.enabled} 影响：
 * 关闭配置中心只意味着没人能发布，站点仍要能读到已发布品牌或内置默认值。
 *
 * <p>缓存契约（ADR D8，逐条实现）：
 * <ul>
 *   <li>{@code PUBLISHED} → {@code Cache-Control: no-cache} + 弱 ETag；
 *       发布即变，允许条件请求但每次都要校验；</li>
 *   <li>{@code BUILTIN} → {@code Cache-Control: max-age=30, stale-while-revalidate=300}；
 *       故障期短缓存，恢复后快速切回真实配置，不把回退值固化为长期品牌。</li>
 * </ul>
 */
@RestController
@RequestMapping("/system/brand")
public class SystemBrandController {

    private final PublicBrandService brandService;

    public SystemBrandController(PublicBrandService brandService) {
        this.brandService = brandService;
    }

    @GetMapping
    public ResponseEntity<BaseResponse<PublicBrandVO>> brand(HttpServletRequest request,
                                                             HttpServletResponse response) {
        PublicBrandVO brand = brandService.read();

        if (!brand.published()) {
            // 回退值只做短缓存：既避免故障期每次请求都打数据库，又不让代理把
            // 默认品牌当成长期配置。
            response.setHeader("Cache-Control", "max-age=30, stale-while-revalidate=300");
            return ResponseEntity.ok(ResultUtils.success(brand));
        }

        String etag = brandService.fingerprint(brand);
        response.setHeader("Cache-Control", "no-cache");
        response.setHeader("ETag", etag);
        if (noneMatch(request.getHeader("If-None-Match"), etag)) {
            return ResponseEntity.status(HttpStatus.NOT_MODIFIED).build();
        }
        return ResponseEntity.ok(ResultUtils.success(brand));
    }

    /**
     * 弱比较 If-None-Match。
     *
     * <p>按 RFC 9110：{@code *} 匹配任意当前表示；{@code W/} 前缀在弱比较里不参与
     * 区分；逗号分隔的候选逐个比较。用弱比较是因为该 ETag 只描述语义等价，
     * 不承诺逐字节一致。
     */
    private static boolean noneMatch(String header, String etag) {
        if (header == null || header.isBlank()) {
            return false;
        }
        String target = opaque(etag);
        for (String candidate : header.split(",")) {
            String trimmed = candidate.trim();
            if ("*".equals(trimmed) || opaque(trimmed).equals(target)) {
                return true;
            }
        }
        return false;
    }

    private static String opaque(String tag) {
        String value = tag.trim();
        return value.startsWith("W/") ? value.substring(2) : value;
    }
}
