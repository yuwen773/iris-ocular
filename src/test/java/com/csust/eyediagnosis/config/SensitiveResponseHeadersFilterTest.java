package com.csust.eyediagnosis.config;

import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

/**
 * 统一安全响应头 + 敏感响应禁缓存。
 *
 * <p>守两条边界：所有响应都带基线安全头；患者会话/任务等敏感路径不得被缓存，
 * 但公开资讯路径保留可缓存性，且不覆盖控制器自己设置的 Cache-Control。
 */
class SensitiveResponseHeadersFilterTest {

    private final SensitiveResponseHeadersFilter filter = new SensitiveResponseHeadersFilter();

    @Test
    void everyResponseGetsBaselineSecurityHeaders() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/news/list");
        MockHttpServletResponse response = new MockHttpServletResponse();
        FilterChain chain = mock(FilterChain.class);

        filter.doFilter(request, response, chain);

        assertEquals("nosniff", response.getHeader("X-Content-Type-Options"));
        assertEquals("no-referrer", response.getHeader("Referrer-Policy"));
        assertEquals("DENY", response.getHeader("X-Frame-Options"));
        assertEquals("frame-ancestors 'none'; base-uri 'self'", response.getHeader("Content-Security-Policy"));
        verify(chain).doFilter(any(), any());
    }

    @Test
    void sensitivePathsAreNotCacheableWhilePublicNewsStaysCacheable() throws Exception {
        MockHttpServletResponse sensitive = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("GET", "/api/agent/sessions"),
                sensitive, mock(FilterChain.class));
        assertEquals("no-store", sensitive.getHeader("Cache-Control"));

        MockHttpServletResponse publicNews = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("GET", "/api/news/list"),
                publicNews, mock(FilterChain.class));
        assertNull(publicNews.getHeader("Cache-Control"));
    }

    @Test
    void controllerCacheControlIsNotOverwritten() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/diagnosis-task/1");
        MockHttpServletResponse response = new MockHttpServletResponse();
        response.setHeader("Cache-Control", "private, max-age=60");

        filter.doFilter(request, response, mock(FilterChain.class));

        assertEquals("private, max-age=60", response.getHeader("Cache-Control"));
    }
}
