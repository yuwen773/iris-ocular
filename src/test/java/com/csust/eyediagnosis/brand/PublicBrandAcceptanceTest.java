package com.csust.eyediagnosis.brand;

import com.csust.eyediagnosis.security.PasswordService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;

import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 公开品牌接口的 HTTP 验收（WP-02A）。
 *
 * <p>跑真实 Tomcat + 真实 context-path {@code /api} + 真实过滤器链与 Spring Session。
 * 验证的是装配后的行为，而不是单测里的分支：
 * <ol>
 *   <li>匿名可读，从未发布时返回内置默认品牌（AC-01-01）；</li>
 *   <li>草稿不外泄（AC-02-01）——保存并校验草稿后公开端仍是旧值；</li>
 *   <li>发布后返回新值，带 {@code no-cache} 与弱 ETag，条件请求 304（ADR D8）；</li>
 *   <li>回滚产生的新版本让公开端回到旧值（AC-02-06）；</li>
 *   <li>指针损坏 / 载荷损坏 / schema 不兼容时降级内置值而不是 5xx（ADR D8、AC-04-05）。</li>
 * </ol>
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "eye-diagnosis.control-center.enabled=true",
                "eye-diagnosis.control-center.publisher-user-ids=9400001"
        })
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class PublicBrandAcceptanceTest {

    private static final String PASSWORD = "Passw0rd!2026";
    private static final long PUBLISHER_ID = 9_400_001L;
    private static final String BRAND_PATH = "/api/system/brand";

    @LocalServerPort
    int port;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    PasswordService passwords;

    private final String suffix = Long.toString(System.nanoTime(), 36);

    private String base;
    private Client publisher;
    private Client anonymous;

    @BeforeAll
    void setUp() throws Exception {
        base = "http://127.0.0.1:" + port;
        insertUser(PUBLISHER_ID, "wp02-pub-" + suffix, "admin");
        publisher = new Client(base);
        anonymous = new Client(base);
        assertTrue(publisher.login("wp02-pub-" + suffix), "发布人登录应成功");
    }

    @BeforeEach
    void resetConfigState() {
        clearConfigState();
        jdbc.update("INSERT INTO t_config_active_pointer (id, releaseId) VALUES (1, NULL)");
    }

    @AfterAll
    void tearDown() {
        clearConfigState();
        jdbc.update("DELETE FROM t_user WHERE id = ?", PUBLISHER_ID);
    }

    // ---------------------------------------------------------------- 内置默认

    @Test
    void anonymousReadsBuiltinBrandBeforeAnythingIsPublished() {
        Reply reply = anonymous.get(BRAND_PATH);

        assertEquals(0, reply.code(), "匿名读取公开品牌必须成功，实际: " + reply.body());
        JsonNode data = reply.json().path("data");
        assertEquals("BUILTIN", data.path("source").asText());
        assertEquals("Iris", data.path("siteName").asText());
        assertEquals("Iris", data.path("shortName").asText());
        assertTrue(data.path("releaseVersion").isNull(), "BUILTIN 时 releaseVersion 必须为 null");
        assertTrue(data.path("logo").path("light").asText().startsWith("/brand/"));
        assertTrue(data.path("favicon").path("light").asText().startsWith("/brand/"));
        assertTrue(String.valueOf(reply.header("Cache-Control")).contains("max-age=30"),
                "回退值只能短缓存，实际: " + reply.header("Cache-Control"));
    }

    // ---------------------------------------------------------------- 草稿不外泄

    @Test
    void savedDraftNeverLeaksToThePublicEndpoint() throws Exception {
        String csrf = csrf(publisher);
        Reply created = publisher.write("POST", "/api/admin/control-center/drafts",
                draftBody("草稿专用名称", "草稿短名", null), csrf);
        assertEquals(0, created.code(), "草稿创建应成功，实际: " + created.body());

        Reply validated = publisher.write("POST", "/api/admin/control-center/drafts/1/validate",
                "{\"expectedRevision\":1,\"requestId\":\"" + newRequestId() + "\"}", csrf);
        assertEquals(0, validated.code(), "草稿校验应成功，实际: " + validated.body());
        assertTrue(validated.json().path("data").path("valid").asBoolean());

        Reply reply = anonymous.get(BRAND_PATH);
        JsonNode data = reply.json().path("data");
        assertEquals("BUILTIN", data.path("source").asText(), "未发布的草稿不得影响公开品牌");
        assertEquals("Iris", data.path("siteName").asText());
        assertFalse(reply.body().contains("草稿专用名称"), "公开响应不得包含草稿内容");
        assertEquals(null, activeReleaseId());
    }

    // ---------------------------------------------------------------- 发布与缓存

    @Test
    void publishedBrandIsServedWithNoCacheAndWeakEtag() throws Exception {
        publish("Iris Cloud", "IC");

        Reply reply = anonymous.get(BRAND_PATH);
        assertEquals(0, reply.code(), "发布后公开读取应成功，实际: " + reply.body());
        JsonNode data = reply.json().path("data");
        assertEquals("PUBLISHED", data.path("source").asText());
        assertEquals("Iris Cloud", data.path("siteName").asText());
        assertEquals("IC", data.path("shortName").asText());
        assertEquals(1, data.path("releaseVersion").asLong());
        assertEquals("no-cache", reply.header("Cache-Control"), "发布值必须每次校验，不能长缓存");
        String etag = reply.header("ETag");
        assertNotNull(etag, "发布值必须带 ETag");
        assertTrue(etag.startsWith("W/\""), "ETag 必须是弱校验器，实际: " + etag);

        Reply conditional = anonymous.getWithHeaders(BRAND_PATH, Map.of("If-None-Match", etag));
        assertEquals(304, conditional.status(), "带匹配 ETag 的条件请求必须 304");
        assertEquals("", conditional.body(), "304 不得带响应体");
        assertEquals("no-cache", conditional.header("Cache-Control"));
    }

    // ---------------------------------------------------------------- 回滚

    @Test
    void rollbackRestoresThePreviousPublishedBrand() throws Exception {
        publish("Version One", "V1");
        publish("Version Two", "V2");
        assertEquals("Version Two", brandField("siteName"));

        Long firstReleaseId = jdbc.queryForObject(
                "SELECT id FROM t_config_release WHERE releaseVersion = 1", Long.class);
        Long active = activeReleaseId();
        assertNotNull(active);
        assertTrue(!active.equals(firstReleaseId));

        Reply rolledBack = publisher.write("POST",
                "/api/admin/control-center/releases/" + firstReleaseId + "/rollback",
                "{\"expectedActiveReleaseId\":" + active
                        + ",\"requestId\":\"" + newRequestId()
                        + "\",\"reason\":\"WP-02A 验收回滚\"}", csrf(publisher));
        assertEquals(0, rolledBack.code(), "回滚应成功，实际: " + rolledBack.body());
        assertEquals(3, rolledBack.json().path("data").path("releaseVersion").asLong(),
                "回滚必须新建一个发布版本");

        Reply reply = anonymous.get(BRAND_PATH);
        JsonNode data = reply.json().path("data");
        assertEquals("PUBLISHED", data.path("source").asText());
        assertEquals("Version One", data.path("siteName").asText(), "回滚后公开端恢复旧值");
        assertEquals(3, data.path("releaseVersion").asLong());
    }

    // ---------------------------------------------------------------- 失败回退

    @Test
    void brokenPointerFallsBackToBuiltinInsteadOfFailing() {
        jdbc.update("UPDATE t_config_active_pointer SET releaseId = 999999999 WHERE id = 1");

        Reply reply = anonymous.get(BRAND_PATH);
        assertEquals(0, reply.code(), "指针损坏时公开端仍须可用，实际: " + reply.body());
        assertEquals("BUILTIN", reply.json().path("data").path("source").asText());
        assertEquals("Iris", reply.json().path("data").path("siteName").asText());
    }

    @Test
    void corruptedPayloadAndSchemaMismatchFallBackToBuiltin() {
        insertRelease(1, 1, "\"not-an-object\"");
        pointAtLatestRelease();
        assertEquals("BUILTIN", brandField("source"), "载荷不是 JSON 对象时必须回退内置值");

        jdbc.update("DELETE FROM t_config_release");
        insertRelease(1, 99, "{\"brand.siteName\":\"Future\",\"brand.shortName\":\"F\"}");
        pointAtLatestRelease();
        Reply reply = anonymous.get(BRAND_PATH);
        assertEquals(0, reply.code());
        assertEquals("BUILTIN", reply.json().path("data").path("source").asText(),
                "不支持的 schema 不得被公开端静默采用");
        assertEquals("Iris", reply.json().path("data").path("siteName").asText());
    }

    // ---------------------------------------------------------------- 发布流程

    /** 走完整发布流程：草稿（新建或更新）→ 校验 → 申请 → 批准。 */
    private void publish(String siteName, String shortName) throws Exception {
        String csrf = csrf(publisher);

        JsonNode draft = publisher.get("/api/admin/control-center/draft").json().path("data");
        long revision = draft.path("revision").asLong(0);
        Reply saved;
        if (revision == 0) {
            saved = publisher.write("POST", "/api/admin/control-center/drafts",
                    draftBody(siteName, shortName, null), csrf);
        } else {
            saved = publisher.write("PUT", "/api/admin/control-center/drafts/1",
                    draftBody(siteName, shortName, revision), csrf);
        }
        assertEquals(0, saved.code(), "保存草稿应成功，实际: " + saved.body());
        long newRevision = saved.json().path("data").path("revision").asLong();
        assertEquals(revision + 1, newRevision);

        Reply validated = publisher.write("POST", "/api/admin/control-center/drafts/1/validate",
                "{\"expectedRevision\":" + newRevision
                        + ",\"requestId\":\"" + newRequestId() + "\"}", csrf);
        assertEquals(0, validated.code(), "校验应成功，实际: " + validated.body());
        assertTrue(validated.json().path("data").path("valid").asBoolean());

        Long expectedActive = activeReleaseId();
        Reply requested = publisher.write("POST",
                "/api/admin/control-center/drafts/1/publish-requests",
                "{\"revision\":" + newRevision
                        + ",\"expectedActiveReleaseId\":" + (expectedActive == null ? "null" : expectedActive)
                        + ",\"note\":\"WP-02A 验收\",\"requestId\":\"" + newRequestId() + "\"}", csrf);
        assertEquals(0, requested.code(), "申请发布应成功，实际: " + requested.body());
        long approvalId = requested.json().path("data").path("id").asLong();

        Reply approved = publisher.write("POST",
                "/api/admin/control-center/publish-requests/" + approvalId + "/approve",
                "{\"requestId\":\"" + newRequestId() + "\"}", csrf);
        assertEquals(0, approved.code(), "批准并发布应成功，实际: " + approved.body());
        assertEquals(siteName, brandField("siteName"), "批准后公开端应立刻读到新值");
    }

    private String draftBody(String siteName, String shortName, Long expectedRevision) {
        String values = "{\"brand.siteName\":\"" + siteName + "\",\"brand.shortName\":\"" + shortName + "\"}";
        return "{\"schemaVersion\":1,\"values\":" + values
                + (expectedRevision == null ? "" : ",\"expectedRevision\":" + expectedRevision)
                + ",\"requestId\":\"" + newRequestId() + "\"}";
    }

    // ---------------------------------------------------------------- 工具

    private String csrf(Client client) {
        Reply reply = client.get("/api/admin/control-center/csrf");
        assertEquals(0, reply.code(), "取 CSRF token 应成功，实际: " + reply.body());
        return reply.json().path("data").path("token").asText();
    }

    private String brandField(String field) {
        Reply reply = anonymous.get(BRAND_PATH);
        assertEquals(0, reply.code(), "公开品牌读取应成功，实际: " + reply.body());
        return reply.json().path("data").path(field).asText();
    }

    private Long activeReleaseId() {
        Reply reply = publisher.get("/api/admin/control-center/active");
        assertEquals(0, reply.code(), "读取当前版本应成功，实际: " + reply.body());
        JsonNode id = reply.json().path("data").path("releaseId");
        return id.isNull() || id.isMissingNode() ? null : id.asLong();
    }

    private void insertRelease(long version, int schemaVersion, String payload) {
        jdbc.update("INSERT INTO t_config_release (releaseVersion,schemaVersion,payload,digest,createdBy,createdTime) "
                        + "VALUES (?,?,?,?,?,NOW(6))",
                version, schemaVersion, payload, "0".repeat(64), PUBLISHER_ID);
    }

    private void pointAtLatestRelease() {
        Long id = jdbc.queryForObject(
                "SELECT id FROM t_config_release ORDER BY releaseVersion DESC LIMIT 1", Long.class);
        jdbc.update("UPDATE t_config_active_pointer SET releaseId = ? WHERE id = 1", id);
    }

    private void clearConfigState() {
        jdbc.update("DELETE FROM t_config_publish_request");
        jdbc.update("DELETE FROM t_config_audit_event");
        jdbc.update("DELETE FROM t_config_request");
        jdbc.update("DELETE FROM t_config_release");
        jdbc.update("DELETE FROM t_config_draft");
        jdbc.update("DELETE FROM t_config_active_pointer");
    }

    private long insertUser(long id, String account, String role) {
        jdbc.update("INSERT INTO t_user (id,userAccount,userPassword,userName,userRole) VALUES (?,?,?,?,?)",
                id, account, passwords.encode(PASSWORD), account, role);
        return id;
    }

    private static String newRequestId() {
        return UUID.randomUUID().toString();
    }

    private record Reply(HttpResponse<String> raw, String body) {
        int status() {
            return raw.statusCode();
        }

        int code() {
            try {
                return new ObjectMapper().readTree(body).path("code").asInt(-1);
            } catch (Exception e) {
                return -1;
            }
        }

        JsonNode json() {
            try {
                return new ObjectMapper().readTree(body);
            } catch (Exception e) {
                throw new IllegalStateException("响应不是 JSON: " + body, e);
            }
        }

        String header(String name) {
            return raw.headers().firstValue(name).orElse(null);
        }
    }

    /** 带 Cookie 的最小浏览器；{@code anonymous} 实例不登录。 */
    private static final class Client {

        private final HttpClient client = HttpClient.newBuilder()
                .cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL))
                .connectTimeout(Duration.ofSeconds(10))
                .build();
        private final String base;

        Client(String base) {
            this.base = base;
        }

        boolean login(String account) throws Exception {
            Reply reply = postJson("/api/user/login",
                    "{\"userAccount\":\"" + account + "\",\"userPassword\":\"" + PASSWORD + "\"}");
            return reply.code() == 0;
        }

        Reply get(String path) {
            return send(HttpRequest.newBuilder(URI.create(base + path))
                    .header("Origin", base).GET());
        }

        Reply getWithHeaders(String path, Map<String, String> headers) {
            HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(base + path))
                    .header("Origin", base).GET();
            headers.forEach(builder::header);
            return send(builder);
        }

        Reply postJson(String path, String body) {
            return send(HttpRequest.newBuilder(URI.create(base + path))
                    .header("Content-Type", "application/json")
                    .header("Origin", base)
                    .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8)));
        }

        Reply write(String method, String path, String body, String csrf) {
            HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(base + path))
                    .header("Content-Type", "application/json")
                    .header("Origin", base)
                    .header("X-CSRF-Token", csrf);
            builder.method(method, HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
            return send(builder);
        }

        private Reply send(HttpRequest.Builder builder) {
            try {
                HttpResponse<String> response = client.send(
                        builder.timeout(Duration.ofSeconds(20)).build(),
                        HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
                return new Reply(response, response.body());
            } catch (Exception e) {
                throw new IllegalStateException("HTTP 调用失败: " + e.getMessage(), e);
            }
        }
    }
}
