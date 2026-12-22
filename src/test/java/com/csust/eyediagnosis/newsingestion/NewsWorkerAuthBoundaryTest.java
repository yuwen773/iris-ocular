package com.csust.eyediagnosis.newsingestion;

import com.csust.eyediagnosis.config.ControlCenterProperties;
import com.csust.eyediagnosis.config.JsonConfig;
import com.csust.eyediagnosis.config.SameOriginFilter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * L1 authentication and channel-boundary tests covering {@link NewsWorkerAuthFilter},
 * {@link SameOriginFilter}, {@link NewsWorkerLeaseController}, and {@link NewsWorkerExceptionHandler}.
 */
class NewsWorkerAuthBoundaryTest {

    private static final String VALID_WORKER_KEY = "prod-news-worker-key-a1b2c3d4e5f6";

    private NewsIngestionProperties properties;
    private NewsIngestionService ingestionService;
    private NewsWireCodec codec;
    private MockMvc mockMvc;

    @RestController
    static class DummyPublicController {
        @PostMapping("/news/add")
        public String addNews() {
            return "ok";
        }

        @GetMapping("/news/list")
        public String listNews() {
            return "ok";
        }
    }

    @BeforeEach
    void setUp() {
        properties = new NewsIngestionProperties();
        properties.setEnabled(true);
        NewsIngestionProperties.WorkerConfig worker = new NewsIngestionProperties.WorkerConfig();
        worker.setKey(VALID_WORKER_KEY);
        worker.setAllowedSources(List.of("pubmed", "clinicaltrials-gov"));
        properties.setWorkers(Map.of("worker-1", worker));

        ingestionService = mock(NewsIngestionService.class);
        when(ingestionService.claim(any())).thenReturn(Optional.empty());
        codec = new NewsWireCodec(JsonConfig.createNewsProtocolObjectMapper());

        NewsWorkerAuthFilter authFilter = new NewsWorkerAuthFilter(properties);
        SameOriginFilter sameOriginFilter = new SameOriginFilter(new ControlCenterProperties(), (request, action, reason) -> { });
        ReflectionTestUtils.setField(sameOriginFilter, "additionalHosts", List.of());

        mockMvc = MockMvcBuilders.standaloneSetup(
                        new NewsWorkerLeaseController(ingestionService, codec),
                        new DummyPublicController())
                .setControllerAdvice(new NewsWorkerExceptionHandler(codec))
                .addFilters(authFilter, sameOriginFilter)
                .build();
    }

    @Test
    void missingOrWrongWorkerKeyReturns401ControlError() throws Exception {
        mockMvc.perform(post("/api/internal/news/v1/leases/claim").contextPath("/api"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().json("{\"code\":\"UNAUTHENTICATED\"}", true));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, "wrong-worker-key-000000000000"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().json("{\"code\":\"UNAUTHENTICATED\"}", true));

        verifyNoInteractions(ingestionService);
    }

    @Test
    void cookieOnlyAndBearerOnlyCannotAccessInternalWorkerChannel() throws Exception {
        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header("Cookie", "JSESSIONID=user-session-1"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().json("{\"code\":\"UNAUTHENTICATED\"}", true));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header("Authorization", "Bearer miniapp-jwt-token"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().json("{\"code\":\"UNAUTHENTICATED\"}", true));

        verifyNoInteractions(ingestionService);
    }

    @Test
    void workerKeyMixedWithCookieOrBearerIsRejectedWith403() throws Exception {
        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY)
                        .header("Cookie", "JSESSIONID=user-session-1"))
                .andExpect(status().isForbidden())
                .andExpect(content().json("{\"code\":\"FORBIDDEN\"}", true));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY)
                        .header("Authorization", "Bearer miniapp-jwt-token"))
                .andExpect(status().isForbidden())
                .andExpect(content().json("{\"code\":\"FORBIDDEN\"}", true));

        verifyNoInteractions(ingestionService);
    }

    @Test
    void workerKeyDoesNotBypassSameOriginOnPublicOrTraversalPaths() throws Exception {
        mockMvc.perform(post("/api/news/add")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY))
                .andExpect(status().isForbidden())
                .andExpect(content().string(containsString("CROSS_ORIGIN_BLOCKED")));

        mockMvc.perform(post("/api/internal/news/v1/leases/../news/add")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY))
                .andExpect(status().isForbidden())
                .andExpect(content().string(containsString("CROSS_ORIGIN_BLOCKED")));

        verifyNoInteractions(ingestionService);
    }

    @Test
    void workerPathWithMatrixParametersUsesMvcLookupPathAndStillRequiresWorkerKey() throws Exception {
        // MVC 会剥掉矩阵参数并路由到内部 claim；过滤器必须按同一路径判定，
        // 既不能跳过机器鉴权，也不能把它误放成公开写接口。
        mockMvc.perform(post("/api/internal/news/v1/leases;bypass=1/claim").contextPath("/api"))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(post("/api/internal/news/v1/leases;bypass=1/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY))
                .andExpect(status().isNoContent());
        verify(ingestionService).claim(any());
    }

    @Test
    void validWorkerKeyPassesWithoutOriginAndRespectsHttpsIpAndEnabledGuards() throws Exception {
        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY))
                .andExpect(status().isNoContent());

        // requireHttps enforcement
        properties.setRequireHttps(true);
        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY))
                .andExpect(status().isForbidden())
                .andExpect(content().json("{\"code\":\"FORBIDDEN\"}", true));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY)
                        .header("X-Forwarded-Proto", "https"))
                .andExpect(status().isForbidden())
                .andExpect(content().json("{\"code\":\"FORBIDDEN\"}", true));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .secure(true)
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY))
                .andExpect(status().isNoContent());

        // Remote IP allowlist enforcement
        properties.setRequireHttps(false);
        properties.setAllowedRemoteAddresses(List.of("10.0.0.5"));
        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY)
                        .with(req -> {
                            req.setRemoteAddr("127.0.0.1");
                            return req;
                        }))
                .andExpect(status().isForbidden())
                .andExpect(content().json("{\"code\":\"FORBIDDEN\"}", true));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY)
                        .with(req -> {
                            req.setRemoteAddr("10.0.0.5");
                            return req;
                        }))
                .andExpect(status().isNoContent());

        // Fail-closed enabled=false: valid key gets 503 UNAVAILABLE, invalid key still gets 401
        properties.setAllowedRemoteAddresses(List.of());
        properties.setEnabled(false);
        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY))
                .andExpect(status().isServiceUnavailable())
                .andExpect(content().json("{\"code\":\"UNAVAILABLE\"}", true));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, "wrong-worker-key-000000000000"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().json("{\"code\":\"UNAUTHENTICATED\"}", true));
    }

    @Test
    void oversizedBodyReturnsRaw400ControlErrorWithoutBaseResponseWrapper() throws Exception {
        byte[] oversized = new byte[NewsWireModels.MAX_REQUEST_BYTES + 1];
        mockMvc.perform(post("/api/internal/news/v1/leases/task-001/batches")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY)
                        .header("Idempotency-Key", "1:1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(oversized))
                .andExpect(status().isBadRequest())
                .andExpect(content().json("{\"code\":\"INVALID_REQUEST\"}", true))
                .andExpect(jsonPath("$.data").doesNotExist())
                .andExpect(jsonPath("$.msg").doesNotExist());
    }

    /**
     * 白名单语义：allowed-remote-addresses 比对的是**直连对端**。
     * 一旦请求带转发头，直连对端就不可判定（Tomcat 的 native 处理会用 X-Forwarded-For
     * 改写 getRemoteAddr()，且不暴露改写前的地址），此时必须 fail closed。
     */
    @Test
    void forwardingHeaderBearingRequestIsRejectedEvenWhenRemoteAddressIsAllowlisted() throws Exception {
        properties.setAllowedRemoteAddresses(List.of("10.0.0.5"));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY)
                        .header("X-Forwarded-For", "10.0.0.5")
                        .with(req -> {
                            req.setRemoteAddr("10.0.0.5");
                            return req;
                        }))
                .andExpect(status().isForbidden())
                .andExpect(content().json("{\"code\":\"FORBIDDEN\"}", true));

        verifyNoInteractions(ingestionService);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "Forwarded",
            "X-Forwarded-For",
            "X-Forwarded-By",
            "X-Forwarded-Host",
            "X-Forwarded-Port",
            "X-Forwarded-Proto",
            "X-Forwarded-Server",
            "X-Real-IP"})
    void anyKnownForwardingHeaderTriggersRejection(String headerName) throws Exception {
        properties.setAllowedRemoteAddresses(List.of("10.0.0.5"));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY)
                        .header(headerName, "10.0.0.5")
                        .with(req -> {
                            req.setRemoteAddr("10.0.0.5");
                            return req;
                        }))
                .andExpect(status().isForbidden())
                .andExpect(content().json("{\"code\":\"FORBIDDEN\"}", true));

        verifyNoInteractions(ingestionService);
    }

    @Test
    void tomcatForwardedMarkerAloneTriggersRejection() throws Exception {
        properties.setAllowedRemoteAddresses(List.of("10.0.0.5"));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY)
                        .with(req -> {
                            req.setRemoteAddr("10.0.0.5");
                            req.setAttribute(NewsWorkerPeerTrust.TOMCAT_FORWARDED_ATTRIBUTE, "true");
                            return req;
                        }))
                .andExpect(status().isForbidden())
                .andExpect(content().json("{\"code\":\"FORBIDDEN\"}", true));

        verifyNoInteractions(ingestionService);
    }

    @Test
    void directConnectionWithoutForwardingHeadersStillPassesTheAllowlist() throws Exception {
        properties.setAllowedRemoteAddresses(List.of("10.0.0.5"));

        mockMvc.perform(post("/api/internal/news/v1/leases/claim")
                        .contextPath("/api")
                        .header(NewsWorkerAuthFilter.WORKER_KEY_HEADER, VALID_WORKER_KEY)
                        .with(req -> {
                            req.setRemoteAddr("10.0.0.5");
                            return req;
                        }))
                .andExpect(status().isNoContent());
    }

    @Test
    void workerPeerRulesDoNotAffectWebOrMiniAppChannels() throws Exception {
        // 白名单与转发头规则只作用于内部 Worker 通道；
        // Web / 小程序通道不得因为这些新规则而改变行为。
        properties.setAllowedRemoteAddresses(List.of("10.0.0.5"));

        mockMvc.perform(get("/api/news/list")
                        .contextPath("/api")
                        .header("X-Forwarded-For", "203.0.113.9")
                        .with(req -> {
                            req.setRemoteAddr("127.0.0.1");
                            return req;
                        }))
                .andExpect(status().isOk())
                .andExpect(content().string("ok"));

        mockMvc.perform(get("/api/mp/auth/profile")
                        .contextPath("/api")
                        .header("Authorization", "Bearer miniapp-jwt-token")
                        .header("X-Forwarded-For", "203.0.113.9")
                        .with(req -> {
                            req.setRemoteAddr("127.0.0.1");
                            return req;
                        }))
                .andExpect(status().isNotFound());
    }
}
