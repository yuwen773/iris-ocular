package com.csust.eyediagnosis.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.List;

/**
 * 统一安全响应头 + 敏感响应禁缓存。
 *
 * <p>全局（所有响应）：{@code X-Content-Type-Options: nosniff}、
 * {@code Referrer-Policy: no-referrer}、{@code X-Frame-Options: DENY} 与
 * CSP {@code frame-ancestors 'none'}（只发框架限制指令，不约束脚本/样式，避免影响内联主题脚本）。
 *
 * <p>含患者会话/任务/MCP 配置的路径额外加 {@code Cache-Control: no-store}，避免共享终端或
 * 中间缓存残留（此前只有 {@code /diagnosis/*} 自己加了）。公开资讯路径不在名单内，保留可缓存性。
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class SensitiveResponseHeadersFilter extends OncePerRequestFilter {

    private static final List<String> NO_STORE_SEGMENTS = List.of(
            "/agent/", "/diagnosis-task", "/mcp", "/user/get", "/doctor-review",
            "/collaboration", "/feedback", "/admin/feedback", "/patient");

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain filterChain) throws ServletException, IOException {
        if (!response.containsHeader("X-Content-Type-Options")) {
            response.setHeader("X-Content-Type-Options", "nosniff");
        }
        if (!response.containsHeader("Referrer-Policy")) {
            response.setHeader("Referrer-Policy", "no-referrer");
        }
        if (!response.containsHeader("X-Frame-Options")) {
            response.setHeader("X-Frame-Options", "DENY");
        }
        if (!response.containsHeader("Content-Security-Policy")) {
            response.setHeader("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'");
        }
        String uri = request.getRequestURI() == null ? "" : request.getRequestURI();
        if (!response.containsHeader("Cache-Control")
                && NO_STORE_SEGMENTS.stream().anyMatch(uri::contains)) {
            response.setHeader("Cache-Control", "no-store");
        }
        filterChain.doFilter(request, response);
    }
}
