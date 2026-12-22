package com.csust.eyediagnosis.newsingestion;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.util.UrlPathHelper;

/**
 * Shared path matching for the internal News Engine worker endpoints.
 *
 * <p>Both {@link NewsWorkerAuthFilter} and {@link com.csust.eyediagnosis.config.SameOriginFilter}
 * use the same context-path-stripped view and forbid path traversal segments so machine-auth
 * bypasses can never reach unrelated routes.
 */
public final class NewsWorkerPaths {

    public static final String INTERNAL_LEASE_PREFIX = "/internal/news/v1/leases";

    private NewsWorkerPaths() {
    }

    /** 与 MVC lookup path 同源：解码、去矩阵参数、剥 context-path，杜绝编码/矩阵参数解释差。 */
    private static final UrlPathHelper PATH_HELPER = new UrlPathHelper();

    public static String withinApp(HttpServletRequest request) {
        try {
            String path = PATH_HELPER.getPathWithinApplication(request);
            return path == null ? "" : path;
        } catch (RuntimeException ex) {
            return "";
        }
    }

    public static boolean isInternalLeasePath(HttpServletRequest request) {
        String path = withinApp(request);
        if (path.contains("\\")) {
            return false;
        }
        for (String segment : path.split("/")) {
            if ("..".equals(segment)) {
                return false;
            }
        }
        return path.equals(INTERNAL_LEASE_PREFIX) || path.startsWith(INTERNAL_LEASE_PREFIX + "/");
    }
}
