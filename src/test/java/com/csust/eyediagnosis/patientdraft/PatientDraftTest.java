package com.csust.eyediagnosis.patientdraft;

import com.csust.eyediagnosis.diagnosistask.InferenceSnapshot;
import com.csust.eyediagnosis.controlledreference.ControlledEvidenceRetriever;
import com.csust.eyediagnosis.grpc.DiagnosisProto;
import com.csust.eyediagnosis.integration.LegacyGateSupport;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zaxxer.hikari.HikariDataSource;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.model.ChatModel;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import javax.sql.DataSource;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class PatientDraftTest {
    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private JdbcTemplate jdbc;
    private ChatModel model;
    private String taskId;
    private String documentId;
    private final List<Prompt> requests = new CopyOnWriteArrayList<>();
    private Function<Prompt, String> answer = this::validAnswer;
    private static final String EXCERPT = "Synthetic test reference: glaucoma follow-up requires an eye examination.";
    // Distinct chunk with no "glaucoma" token, so only a different (supplement) query can add new evidence.
    private static final String EXCERPT_SUPPLEMENT = "Synthetic addendum: monitoring interval is individualized by an ophthalmologist.";

    /**
     * Pooled on purpose. The coordinator polls its providers through a transaction every 20 ms,
     * and an unpooled {@code DriverManagerDataSource} opened a brand-new physical connection for
     * every one of those transactions (TLS handshake included). That is well over a hundred
     * connections per second, which makes connection setup the bottleneck of the whole isolated
     * suite. Production runs on HikariCP, so the fixture must pool too.
     */
    private static HikariDataSource pool;

    @AfterAll
    static void closePoolAfterAll() {
        if (pool != null) {
            pool.close();
            pool = null;
        }
    }

    @BeforeEach
    void database() throws Exception {
        String url = LegacyGateSupport.assumeIsolated(System.getenv("ISSUE19_TEST_URL"), "ISSUE19_TEST_URL", "issue19_test");
        if (pool == null) {
            pool = new HikariDataSource();
            pool.setJdbcUrl(LegacyGateSupport.jdbcUrl(url));
            String[] credentials = LegacyGateSupport.credentials(url);
            pool.setUsername(credentials[0]);
            pool.setPassword(credentials[1]);
            pool.setMaximumPoolSize(16);
            pool.setMinimumIdle(1);
            pool.setConnectionTimeout(20_000);
            pool.setPoolName("patient-draft-test");
        }
        DataSource ds = pool;
        jdbc = new JdbcTemplate(ds);
        LegacyGateSupport.ensureSchema(url, ds, java.util.List.of(), () -> {
            for (String migration : List.of("V18__diagnosis_task.sql", "V19__controlled_reference.sql", "V20__patient_draft.sql")) {
                String table = migration.startsWith("V10") ? "t_diagnosis_task" : migration.startsWith("V11") ? "t_controlled_reference" : "t_patient_draft_run";
                if (jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?", Integer.class, table) == 0) {
                    new ResourceDatabasePopulator(new ClassPathResource("db/migration/" + migration)).execute(ds);
                }
            }
            // V33 只加一列，不建表：按列存在性补齐，不能靠上面的建表守卫。
            com.csust.eyediagnosis.integration.DiagnosisTaskSchemaFixture.apply(ds, jdbc);
            // V16 alters an existing table, so it is keyed on its own column rather than on table existence.
            if (jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() "
                    + "AND table_name='t_patient_draft_message' AND column_name='startedAt'", Integer.class) == 0) {
                new ResourceDatabasePopulator(new ClassPathResource("db/migration/V23__patient_draft_message_timing.sql")).execute(ds);
            }
            if (jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() "
                    + "AND table_name='t_patient_draft_run' AND column_name='workflowVersion'", Integer.class) == 0) {
                new ResourceDatabasePopulator(new ClassPathResource("db/migration/V24__autonomous_draft_workflow.sql")).execute(ds);
            }
        });
        jdbc.update("DELETE FROM t_patient_draft_message");
        jdbc.update("DELETE FROM t_patient_draft_version");
        jdbc.update("DELETE FROM t_patient_evidence_version");
        jdbc.update("DELETE FROM t_patient_draft_run");
        jdbc.update("DELETE FROM t_diagnosis_task");
        jdbc.update("DELETE FROM t_controlled_reference_chunk");
        jdbc.update("DELETE FROM t_controlled_reference");
        taskId = UUID.randomUUID().toString(); documentId = UUID.randomUUID().toString();
        var response = DiagnosisProto.DiagnosisResponse.newBuilder().setPredictedLabel("glaucoma")
                .setProbability(70.0).setOodStatus(DiagnosisProto.OodStatus.IN_DISTRIBUTION)
                .setModelVersion("synthetic-model").setPreprocessVersion("synthetic-preprocess")
                .setCalibrationStatus("NOT_CALIBRATED").setQualityScore(80).build();
        String snapshot = InferenceSnapshot.write(new InferenceSnapshot.Identity(taskId, 42,
                "diagnosis-task/private-image", "v1", "b".repeat(64), "png"), response);
        jdbc.update("INSERT INTO t_diagnosis_task (taskId,userId,idempotencyKey,requestDigest,imageDigest,objectKey,objectVersion,imageFormat,status,inferenceSnapshot,createdAt,updatedAt) VALUES (?,42,?,?,?,?,'v1','png','WAITING_REVIEW',?," + LegacyGateSupport.now() + "," + LegacyGateSupport.now() + ")",
                taskId, taskId, "a".repeat(64), "b".repeat(64), "diagnosis-task/private-image", snapshot);
        jdbc.update("INSERT INTO t_controlled_reference (id,title,source,fileName,documentVersion,fileContent,isTest,visibility,reviewStatus,diseaseCodes,topicCodes,reviewedBy,uploadedBy) VALUES (?,'Synthetic reference','synthetic.invalid','test.txt',?,?,0,'CURATED_PUBLIC','APPROVED',"
                + LegacyGateSupport.jsonArray(ds, "GLAUCOMA") + "," + LegacyGateSupport.jsonArray(ds, "PATIENT_EXPLANATION") + ",2,1)",
                documentId, "c".repeat(64), new byte[]{1});
        jdbc.update("INSERT INTO t_controlled_reference_chunk VALUES (?,0,?,?)", documentId, EXCERPT,
                HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(EXCERPT.getBytes(StandardCharsets.UTF_8))));
        jdbc.update("INSERT INTO t_controlled_reference_chunk VALUES (?,1,?,?)", documentId, EXCERPT_SUPPLEMENT,
                HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(EXCERPT_SUPPLEMENT.getBytes(StandardCharsets.UTF_8))));
        model = mock(ChatModel.class);
        when(model.call(any(Prompt.class))).thenAnswer(inv -> {
            Prompt prompt = inv.getArgument(0); requests.add(prompt);
            return new ChatResponse(List.of(new Generation(new AssistantMessage(answer.apply(prompt)))));
        });
    }

    private PatientDraftCoordinator coordinator() {
        return new PatientDraftCoordinator(jdbc, new ControlledEvidenceRetriever(jdbc), model,
                Clock.systemUTC(), new PatientDraftCoordinator.Budget(8, 90_000, 20_000));
    }

    @Test
    void visionAndEvidenceEnterTheProviderConcurrentlyBeforeEitherReturns() {
        var entered = new java.util.concurrent.CountDownLatch(2);
        answer = prompt -> {
            String role = prompt.getSystemMessage().getText().split("\\n")[0];
            if (Set.of("VISION", "EVIDENCE").contains(role)) {
                entered.countDown();
                try { assertTrue(entered.await(3, java.util.concurrent.TimeUnit.SECONDS), "Both independent roles must enter"); }
                catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new AssertionError(e); }
            }
            return validAnswer(prompt);
        };
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            assertEquals("REVIEW_READY", coordinator.inspect(taskId).status());
            assertEquals(0, entered.getCount());
        }
    }

    @Test
    void deliveredRoleMessagesBindActualInputsAndKeepSourceMetadataOutOfExplanation() throws Exception {
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            var report = coordinator.inspect(taskId);
            assertEquals("AUTONOMOUS_V2", report.workflowVersion());
            var first = json.readTree(report.messages().getFirst().output());
            assertEquals("AUTONOMOUS_V2", first.path("collaboration").path("workflowVersion").asText());
            assertEquals(3, first.path("collaboration").path("outgoing").size());
            var explanation = json.readTree(report.messages().get(2).output());
            assertEquals(2, explanation.path("collaboration").path("inbox").size());
            assertEquals("VISION_READY", explanation.at("/collaboration/inbox/0/kind").asText());
            assertEquals("EVIDENCE_READY", explanation.at("/collaboration/inbox/1/kind").asText());
            assertEquals(taskId, explanation.at("/collaboration/inbox/0/taskId").asText());
            assertEquals(report.inferenceDigest(), explanation.at("/collaboration/inbox/0/inferenceDigest").asText());
            Prompt request = requests.stream().filter(p -> p.getSystemMessage().getText().startsWith("EXPLANATION\n")).findFirst().orElseThrow();
            assertFalse(request.getUserMessage().getText().contains("synthetic.invalid"));
            assertFalse(request.getUserMessage().getText().contains("Synthetic reference"));
            assertTrue(request.getUserMessage().getText().contains(EXCERPT));
        }
    }

    @Test
    void evidenceFailureStopsWithoutWaitingForAnUncooperativeVisionPeer() throws Exception {
        var both = new java.util.concurrent.CountDownLatch(2);
        var release = new java.util.concurrent.CountDownLatch(1);
        var finished = new java.util.concurrent.CountDownLatch(1);
        answer = prompt -> {
            both.countDown();
            try { assertTrue(both.await(3, java.util.concurrent.TimeUnit.SECONDS)); }
            catch (InterruptedException e) { throw new AssertionError(e); }
            if (prompt.getSystemMessage().getText().startsWith("EVIDENCE\n")) throw new IllegalStateException(new java.io.IOException("synthetic failure"));
            boolean waiting = true;
            while (waiting) {
                try { release.await(); waiting = false; }
                catch (InterruptedException ignored) { /* provider ignores cancellation */ }
            }
            finished.countDown();
            return validAnswer(prompt);
        };
        try (var coordinator = coordinator(); var runner = java.util.concurrent.Executors.newSingleThreadExecutor()) {
            try {
                runner.submit(() -> coordinator.run(taskId)).get(5, java.util.concurrent.TimeUnit.SECONDS);
                var stopped = coordinator.inspect(taskId);
                assertEquals("PROVIDER_UNAVAILABLE", stopped.stopReason());
                assertEquals(2, stopped.calls());
                release.countDown();
                assertTrue(finished.await(3, java.util.concurrent.TimeUnit.SECONDS));
                assertEquals(stopped, coordinator.inspect(taskId), "Late peer output cannot change any frozen report material");
            } finally { release.countDown(); }
        }
    }

    @Test
    void concurrentInitialRolesCannotExceedASingleRemainingCall() {
        try (var coordinator = new PatientDraftCoordinator(jdbc, new ControlledEvidenceRetriever(jdbc), model,
                Clock.systemUTC(), new PatientDraftCoordinator.Budget(1, 90_000, 20_000))) {
            coordinator.run(taskId);
            var report = coordinator.inspect(taskId);
            assertEquals("CALL_BUDGET", report.stopReason());
            assertEquals(1, report.calls());
            assertEquals(1, report.messages().size());
            assertTrue(report.drafts().isEmpty());
        }
    }

    @Test
    void fourIndependentAgentsProduceFrozenReviewableDraftWithoutPublishing() throws Exception {
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            var report = coordinator.inspect(taskId);
            assertEquals("REVIEW_READY", report.status());
            assertNull(report.stopReason());
            assertEquals(4, report.calls());
            assertEquals(List.of("VISION", "EVIDENCE", "EXPLANATION", "CRITIC"), report.messages().stream().map(PatientDraftCoordinator.Message::role).toList());
            assertEquals(1, report.evidence().size());
            assertEquals(documentId, report.evidence().getFirst().citations().getFirst().documentId());
            assertEquals(1, report.drafts().size());
            assertEquals(1, report.drafts().getFirst().evidenceVersion());
            assertEquals(6, report.drafts().getFirst().claims().size());
            assertTrue(report.messages().getFirst().output().contains("RECAPTURE"));
            for (var message : report.messages()) {
                assertNotNull(message.startedAt(), message.role() + " startedAt");
                assertNotNull(message.completedAt(), message.role() + " completedAt");
                assertFalse(message.completedAt().isBefore(message.startedAt()), message.role() + " elapsed");
            }
            var criticMessage = json.readTree(report.messages().get(3).output());
            assertEquals(1, criticMessage.path("context").path("evidence").path("version").asInt());
            assertEquals(json.valueToTree(report.drafts().getFirst()), criticMessage.path("context").path("draft"));
            assertEquals("NONE", criticMessage.path("result").path("action").asText());
            for (Prompt request : requests) {
                assertEquals(2, request.getInstructions().size());
                assertFalse(request.getContents().contains("private-image"));
                assertFalse(request.getContents().contains("userId"));
                assertFalse(request.getContents().contains("responseProtobufBase64"));
                var options = (org.springframework.ai.model.tool.ToolCallingChatOptions) request.getOptions();
                assertFalse(options.getInternalToolExecutionEnabled());
                assertTrue(options.getToolCallbacks().isEmpty());
                assertTrue(options.getToolNames().isEmpty());
                var context = json.readTree(request.getUserMessage().getText());
                String role = request.getSystemMessage().getText().split("\\n")[0];
                assertEquals(report.inferenceDigest(), (role.equals("VISION") ? context : context.path("inference")).path("snapshotDigest").asText());
                if (role.equals("VISION")) assertFalse(context.has("evidence"));
                if (role.equals("EVIDENCE")) assertFalse(context.has("draft"));
                if (role.equals("CRITIC")) assertFalse(context.has("feedback"));
            }
        }
        try (var restarted = coordinator()) {
            restarted.run(taskId);
            assertEquals("REVIEW_READY", restarted.inspect(taskId).status());
            assertEquals(4, requests.size(), "Completed work must replay, never regenerate");
        }
    }

    private String validAnswer(Prompt prompt) {
        String role = prompt.getSystemMessage().getText().split("\\n")[0];
        return switch (role) {
            case "VISION" -> "{\"summary\":\"Model prediction requires review\",\"limitations\":[\"Not calibrated\"],\"reanalysisSuggestion\":\"RECAPTURE\"}";
            case "EVIDENCE" -> evidenceQuery(prompt);
            case "EXPLANATION" -> draft(1);
            case "CRITIC" -> "{\"action\":\"NONE\",\"objections\":[]}";
            default -> throw new AssertionError(role);
        };
    }

    /** A SUPPLEMENT round carries Critic feedback; query a different chunk so the evidence set can actually grow. */
    private String evidenceQuery(Prompt prompt) {
        boolean supplement;
        try { supplement = json.readTree(prompt.getUserMessage().getText()).path("feedback").isObject(); }
        catch (Exception e) { throw new AssertionError(e); }
        return supplement ? "{\"query\":\"monitoring\"}" : "{\"query\":\"glaucoma\"}";
    }

    @Test
    void supplementationCreatesNewFrozenEvidenceAndRewritesOnlyOnce() {
        var criticCalls = new java.util.concurrent.atomic.AtomicInteger();
        answer = prompt -> {
            String role = prompt.getSystemMessage().getText().split("\\n")[0];
            if (role.equals("CRITIC") && criticCalls.incrementAndGet() == 1) {
                return "{\"action\":\"SUPPLEMENT\",\"objections\":[{\"target\":\"claim:RISK\",\"reason\":\"Need a clearer follow-up source\"}]}";
            }
            if (role.equals("EXPLANATION") && criticCalls.get() > 0) return draft(2);
            return validAnswer(prompt);
        };
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            var report = coordinator.inspect(taskId);
            assertEquals("REVIEW_READY", report.status(), report.stopReason());
            assertEquals(1, report.supplements());
            assertEquals(1, report.rewrites());
            assertEquals(7, report.calls());
            assertEquals(List.of(1, 2), report.evidence().stream().map(PatientDraftCoordinator.Evidence::version).toList());
            assertEquals(List.of(1, 2), report.drafts().stream().map(DraftAgents.Draft::evidenceVersion).toList());
            assertTrue(report.messages().get(3).output().contains("claim:RISK"));
        }
    }

    private String draft(int evidenceVersion) {
        var claims = new ArrayList<Map<String, Object>>();
        for (String section : List.of("MAIN_FINDING", "RISK", "NEXT_STEP", "UNCERTAINTY", "DETAIL", "LIMITATION")) {
            claims.add(Map.of("id", section, "section", section, "text", "辅助说明，须眼科医生复核。",
                    "references", List.of(Map.of("citationIndex", 0, "quote", "glaucoma follow-up"))));
        }
        try { return json.writeValueAsString(Map.of("evidenceVersion", evidenceVersion, "claims", claims)); }
        catch (Exception e) { throw new AssertionError(e); }
    }

    @Test
    void duplicateOnlySupplementStopsWithoutIdenticalEvidenceVersion() {
        var criticCalls = new java.util.concurrent.atomic.AtomicInteger();
        answer = prompt -> {
            String role = prompt.getSystemMessage().getText().split("\\n")[0];
            if (role.equals("CRITIC") && criticCalls.incrementAndGet() == 1) {
                return "{\"action\":\"SUPPLEMENT\",\"objections\":[{\"target\":\"claim:RISK\",\"reason\":\"Need an additional source\"}]}";
            }
            // Both EVIDENCE rounds use the same query, so the second retrieval can only return the one frozen chunk.
            if (role.equals("EVIDENCE")) return "{\"query\":\"glaucoma\"}";
            return validAnswer(prompt);
        };
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            var report = coordinator.inspect(taskId);
            assertEquals("INSUFFICIENT_EVIDENCE", report.stopReason());
            assertEquals(List.of(1), report.evidence().stream().map(PatientDraftCoordinator.Evidence::version).toList());
            assertEquals(1, report.drafts().size(), "No rewrite against duplicate evidence");
            assertEquals(5, report.calls());
        }
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"userId", "objectVersion", "imageDigest"})
    void changedSnapshotIdentityIsRejectedBeforeAnyProviderCall(String field) throws Exception {
        var root = (com.fasterxml.jackson.databind.node.ObjectNode) json.readTree(jdbc.queryForObject(
                "SELECT inferenceSnapshot FROM t_diagnosis_task WHERE taskId=?", String.class, taskId));
        root.put(field, "mismatched-input");
        jdbc.update("UPDATE t_diagnosis_task SET inferenceSnapshot=? WHERE taskId=?", json.writeValueAsString(root), taskId);
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            var report = coordinator.inspect(taskId);
            assertEquals("RESTRICTED", report.status());
            assertEquals("INVALID_INFERENCE", report.stopReason());
            assertEquals(0, report.calls(), "No generation or call budget may start");
            assertTrue(report.messages().isEmpty(), "Invalid inference must never open a RUNNING run");
            assertTrue(requests.isEmpty());
        }
    }

    @Test
    void providerToolRequestsCannotExecuteAnyTool() {
        when(model.call(any(Prompt.class))).thenReturn(new ChatResponse(List.of(new Generation(
                AssistantMessage.builder().content("").toolCalls(List.of(new AssistantMessage.ToolCall(
                        "unauthorized", "function", "rerun_inference", "{}"))).build()))));
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            assertEquals("INVALID_OUTPUT", coordinator.inspect(taskId).stopReason());
            assertEquals(2, coordinator.inspect(taskId).calls());
        }
    }

    /** Real Spring AI OpenAI transport against a stubbed endpoint, so status codes travel the production path. */
    private record FailingProvider(PatientDraftCoordinator coordinator, org.springframework.test.web.client.MockRestServiceServer server) implements AutoCloseable {
        public void close() { coordinator.close(); }
    }

    private FailingProvider providerResponding(org.springframework.http.HttpStatus status, String body) throws Exception {
        var builder = org.springframework.web.client.RestClient.builder();
        var server = org.springframework.test.web.client.MockRestServiceServer.bindTo(builder).build();
        var seenRoles = java.util.concurrent.ConcurrentHashMap.<String>newKeySet();
        server.expect(org.springframework.test.web.client.ExpectedCount.between(1, 2), org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo("https://synthetic.invalid/v1/chat/completions"))
                .andExpect(request -> {
                    var requestBody = json.readTree(((org.springframework.mock.http.client.MockClientHttpRequest) request).getBodyAsString());
                    String role = requestBody.at("/messages/0/content").asText().split("\\n")[0];
                    assertTrue(seenRoles.add(role), "Each role may send only one request, even on provider failure");
                })
                .andRespond(org.springframework.test.web.client.response.MockRestResponseCreators.withStatus(status)
                        .contentType(org.springframework.http.MediaType.APPLICATION_JSON).body(body));
        var api = org.springframework.ai.openai.api.OpenAiApi.builder().baseUrl("https://synthetic.invalid")
                .apiKey("synthetic-unused-key").restClientBuilder(builder).build();
        var provider = org.springframework.ai.openai.OpenAiChatModel.builder().openAiApi(api).build();
        return new FailingProvider(new PatientDraftCoordinator(jdbc, new ControlledEvidenceRetriever(jdbc), provider), server);
    }

    @Test
    void providerRateLimitDoesNotTriggerHiddenTransportRetries() throws Exception {
        try (var provider = providerResponding(org.springframework.http.HttpStatus.TOO_MANY_REQUESTS,
                "{\"error\":{\"message\":\"Synthetic test rate limit\",\"type\":\"rate_limit\"}}")) {
            provider.coordinator().run(taskId);
            assertEquals("PROVIDER_RATE_LIMIT", provider.coordinator().inspect(taskId).stopReason());
            assertEquals(2, provider.coordinator().inspect(taskId).calls());
            provider.server().verify();
        }
    }

    @Test
    void providerRejectionIsNotReportedAsModelOutputFault() throws Exception {
        try (var provider = providerResponding(org.springframework.http.HttpStatus.UNAUTHORIZED,
                "{\"error\":{\"message\":\"Invalid API-key provided\",\"code\":\"invalid_api_key\"}}")) {
            provider.coordinator().run(taskId);
            assertEquals("PROVIDER_AUTH", provider.coordinator().inspect(taskId).stopReason());
            assertEquals(2, provider.coordinator().inspect(taskId).calls());
            provider.server().verify();
        }
    }

    @Test
    void providerOutageIsReportedAsProviderFault() throws Exception {
        try (var provider = providerResponding(org.springframework.http.HttpStatus.BAD_GATEWAY,
                "{\"error\":{\"message\":\"Synthetic upstream outage\"}}")) {
            provider.coordinator().run(taskId);
            assertEquals("PROVIDER_UNAVAILABLE", provider.coordinator().inspect(taskId).stopReason());
            assertEquals(2, provider.coordinator().inspect(taskId).calls());
            provider.server().verify();
        }
    }

    @Test
    void providerTransportIOExceptionIsReportedAsProviderFault() {
        // A failed socket read is the provider's side of the contract, not unusable model output.
        when(model.call(any(Prompt.class))).thenThrow(new IllegalStateException(new java.io.IOException("synthetic socket reset")));
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            assertEquals("PROVIDER_UNAVAILABLE", coordinator.inspect(taskId).stopReason());
            assertEquals(2, coordinator.inspect(taskId).calls());
        }
    }

    @Test
    void transportFailureSeparatesOutputFaultsFromProviderFaults() {
        assertEquals("INVALID_OUTPUT", PatientDraftCoordinator.transportFailure(new IllegalArgumentException("Invalid model response")));
        // Jackson failures are IOException subclasses: the ordering inside the classifier decides this one.
        assertEquals("INVALID_OUTPUT", PatientDraftCoordinator.transportFailure(new com.fasterxml.jackson.core.JsonParseException(null, "synthetic")));
        assertEquals("PROVIDER_UNAVAILABLE", PatientDraftCoordinator.transportFailure(new RuntimeException(new java.io.IOException("synthetic reset"))));
        // Spring AI 1.1.2's retry autoconfiguration wraps HTTP failures with an "HTTP nnn - ..." message.
        assertEquals("PROVIDER_AUTH", PatientDraftCoordinator.transportFailure(
                new org.springframework.ai.retry.NonTransientAiException("HTTP 401 - No response body available")));
        assertEquals("PROVIDER_RATE_LIMIT", PatientDraftCoordinator.transportFailure(
                new org.springframework.ai.retry.TransientAiException("HTTP 429 - {\"code\":\"Throttling\"}")));
        assertEquals("PROVIDER_UNAVAILABLE", PatientDraftCoordinator.transportFailure(
                new org.springframework.ai.retry.NonTransientAiException("HTTP 502 - Bad Gateway")));
        // Older adapters use the bare "nnn - ..." shape; keep recognizing it.
        assertEquals("PROVIDER_AUTH", PatientDraftCoordinator.transportFailure(
                new org.springframework.ai.retry.NonTransientAiException("403 - forbidden")));
        // A provider exception without any status token is still a provider fault, not unusable output.
        assertEquals("PROVIDER_UNAVAILABLE", PatientDraftCoordinator.transportFailure(
                new org.springframework.ai.retry.NonTransientAiException("connection closed")));
    }

    @Test
    void omittedCitationIndexIsInvalidEvenWhenZeroWouldMatch() {
        answer = prompt -> prompt.getSystemMessage().getText().startsWith("EXPLANATION\n")
                ? draft(1).replace("\"citationIndex\":0,", "").replace(",\"citationIndex\":0", "") : validAnswer(prompt);
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            assertEquals("RESTRICTED", coordinator.inspect(taskId).status());
            assertEquals("INVALID_OUTPUT", coordinator.inspect(taskId).stopReason());
        }
    }

    @Test
    void ambiguousDuplicateJsonKeysCannotChooseEvidenceQuery() {
        answer = prompt -> prompt.getSystemMessage().getText().startsWith("EVIDENCE\n")
                ? "{\"query\":\"different scope\",\"query\":\"glaucoma\"}" : validAnswer(prompt);
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            assertEquals("RESTRICTED", coordinator.inspect(taskId).status());
            assertEquals("INVALID_OUTPUT", coordinator.inspect(taskId).stopReason());
        }
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"MALFORMED,INVALID_OUTPUT", "SCOPE_OVERRIDE,INVALID_OUTPUT",
            "FABRICATED_QUOTE,INVALID_CITATION", "WRONG_VERSION,INVALID_OUTPUT", "UNLOCATED_OBJECTION,INVALID_OBJECTION",
            "EXECUTE_REANALYSIS,INVALID_OUTPUT", "NULL_CLAIM,INVALID_OUTPUT"})
    void invalidAgentOutputsStopBeforeReview(String fault, String reason) {
        answer = prompt -> {
            String role = prompt.getSystemMessage().getText().split("\\n")[0];
            if (fault.equals("MALFORMED") && role.equals("VISION")) return "not json";
            if (fault.equals("SCOPE_OVERRIDE") && role.equals("EVIDENCE")) return "{\"query\":\"glaucoma\",\"disease\":\"PRIVATE\"}";
            if (fault.equals("FABRICATED_QUOTE") && role.equals("EXPLANATION")) return draft(1).replace("glaucoma follow-up", "nonexistent quote");
            if (fault.equals("WRONG_VERSION") && role.equals("EXPLANATION")) return draft(9);
            if (fault.equals("NULL_CLAIM") && role.equals("EXPLANATION")) return "{\"evidenceVersion\":1,\"claims\":[null]}";
            if (fault.equals("UNLOCATED_OBJECTION") && role.equals("CRITIC")) return "{\"action\":\"REWRITE\",\"objections\":[{\"target\":\"anywhere\",\"reason\":\"Unclear\"}]}";
            if (fault.equals("EXECUTE_REANALYSIS") && role.equals("VISION")) return validAnswer(prompt).replace("RECAPTURE", "RUN_INFERENCE");
            return validAnswer(prompt);
        };
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            var report = coordinator.inspect(taskId);
            assertEquals("RESTRICTED", report.status());
            assertEquals(reason, report.stopReason());
        }
    }

    @Test
    void absentEligibleEvidenceStopsAndDoesNotAskForExplanation() {
        jdbc.update("UPDATE t_controlled_reference SET isTest=1 WHERE id=?", documentId);
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            assertEquals("INSUFFICIENT_EVIDENCE", coordinator.inspect(taskId).stopReason());
            assertTrue(coordinator.inspect(taskId).drafts().isEmpty());
            assertEquals(2, requests.size());
        }
    }

    @Test
    void withdrawalDuringCriticPreventsReadyTransition() {
        answer = prompt -> {
            if (prompt.getSystemMessage().getText().startsWith("CRITIC\n")) {
                jdbc.update("UPDATE t_controlled_reference SET reviewStatus='WITHDRAWN',governanceVersion=governanceVersion+1 WHERE id=?", documentId);
            }
            return validAnswer(prompt);
        };
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            var report = coordinator.inspect(taskId);
            assertEquals("RESTRICTED", report.status());
            assertEquals("SOURCE_INVALIDATED", report.stopReason());
            assertEquals(1, report.evidence().size());
            assertEquals(1, report.drafts().size(), "Retain the frozen draft for authorized investigation");
        }
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"SUPPLEMENT", "REWRITE"})
    void repeatedFeedbackStopsInsteadOfLooping(String action) throws Exception {
        answer = prompt -> prompt.getSystemMessage().getText().startsWith("CRITIC\n")
                ? "{\"action\":\"" + action + "\",\"objections\":[{\"target\":\"claim:RISK\",\"reason\":\"Clarify risk\"}]}"
                : prompt.getSystemMessage().getText().startsWith("EXPLANATION\n") && requests.stream().filter(p -> p.getSystemMessage().getText().startsWith("CRITIC\n")).count() > 0
                ? draft(action.equals("SUPPLEMENT") ? 2 : 1).replace("辅助说明", "修改后辅助说明") : validAnswer(prompt);
        try (var coordinator = coordinator()) {
            coordinator.run(taskId);
            var report = coordinator.inspect(taskId);
            assertEquals("FEEDBACK_LIMIT", report.stopReason());
            assertEquals(1, report.rewrites());
            assertEquals(action.equals("SUPPLEMENT") ? 1 : 0, report.supplements());
            assertEquals(action.equals("SUPPLEMENT") ? 7 : 6, report.calls());
            var critiques = report.messages().stream().filter(message -> message.role().equals("CRITIC")).toList();
            assertEquals(2, critiques.size());
            for (int i = 0; i < 2; i++) {
                assertEquals(json.valueToTree(report.drafts().get(i)), json.readTree(critiques.get(i).output()).path("context").path("draft"));
            }
            assertNotEquals(report.drafts().get(0), report.drafts().get(1));
        }
    }

    @Test
    void totalCallBudgetCannotBeResetByReconstructingCoordinator() {
        try (var coordinator = new PatientDraftCoordinator(jdbc, new ControlledEvidenceRetriever(jdbc), model,
                Clock.systemUTC(), new PatientDraftCoordinator.Budget(3, 90_000, 20_000))) {
            coordinator.run(taskId);
            assertEquals("CALL_BUDGET", coordinator.inspect(taskId).stopReason());
            assertEquals(3, coordinator.inspect(taskId).calls());
        }
        try (var restarted = coordinator()) { restarted.run(taskId); assertEquals(3, requests.size()); }
    }

    @Test
    void totalDeadlineIsCheckedAfterModelReturns() {
        var time = new java.util.concurrent.atomic.AtomicReference<>(java.time.Instant.now());
        Clock clock = new Clock() {
            public java.time.ZoneId getZone() { return java.time.ZoneOffset.UTC; }
            public Clock withZone(java.time.ZoneId zone) { return this; }
            public java.time.Instant instant() { return time.get(); }
        };
        answer = prompt -> { time.updateAndGet(t -> t.plusSeconds(91)); return validAnswer(prompt); };
        try (var coordinator = new PatientDraftCoordinator(jdbc, new ControlledEvidenceRetriever(jdbc), model,
                clock, new PatientDraftCoordinator.Budget(8, 90_000, 20_000))) {
            coordinator.run(taskId);
            assertEquals("TOTAL_TIMEOUT", coordinator.inspect(taskId).stopReason());
            assertTrue(coordinator.inspect(taskId).drafts().isEmpty());
        }
    }

    @Test
    void timeoutDiscardsLateResultAndKeepsReservedCall() throws Exception {
        var release = new java.util.concurrent.CountDownLatch(1);
        var finished = new java.util.concurrent.CountDownLatch(1);
        answer = prompt -> {
            boolean waiting = true;
            while (waiting) {
                try { release.await(); waiting = false; } catch (InterruptedException ignored) { /* provider ignores cancellation */ }
            }
            finished.countDown(); return validAnswer(prompt);
        };
        try (var coordinator = new PatientDraftCoordinator(jdbc, new ControlledEvidenceRetriever(jdbc), model,
                Clock.systemUTC(), new PatientDraftCoordinator.Budget(8, 90_000, 300))) {
            try {
                coordinator.run(taskId);
                assertEquals("AGENT_TIMEOUT", coordinator.inspect(taskId).stopReason());
                assertEquals(2, coordinator.inspect(taskId).calls());
                assertEquals("STOPPED", coordinator.inspect(taskId).messages().getFirst().state());
            } finally { release.countDown(); }
            assertTrue(finished.await(5, java.util.concurrent.TimeUnit.SECONDS));
            coordinator.run(taskId);
            assertEquals("RESTRICTED", coordinator.inspect(taskId).status());
            assertTrue(coordinator.inspect(taskId).drafts().isEmpty());
        } finally { release.countDown(); }
    }

    @Test
    void processCrashKeepsSpentBudgetAndRecoveryRestrictsWithoutNewCall() throws Exception {
        var process = new ProcessBuilder(System.getProperty("java.home") + "/bin/java", "-cp",
                System.getProperty("surefire.test.class.path"), PatientDraftCrashWorker.class.getName(), taskId)
                .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
        try {
            assertTrue(process.waitFor(20, java.util.concurrent.TimeUnit.SECONDS));
            assertEquals(23, process.exitValue());
            try (var restarted = new PatientDraftCoordinator(jdbc, new ControlledEvidenceRetriever(jdbc), model,
                    Clock.offset(Clock.systemUTC(), java.time.Duration.ofMinutes(3)), new PatientDraftCoordinator.Budget(8, 90_000, 20_000))) {
                restarted.runPendingOnce();
                var report = restarted.inspect(taskId);
                assertEquals("RESTRICTED", report.status());
                assertEquals("INTERRUPTED_OR_TIMEOUT", report.stopReason());
                assertEquals(2, report.calls());
                assertEquals("STOPPED", report.messages().getFirst().state());
                assertTrue(requests.isEmpty());
            }
        } finally { if (process.isAlive()) { process.destroyForcibly(); process.waitFor(5, java.util.concurrent.TimeUnit.SECONDS); } }
    }

    @Test
    void twoCoordinatorsCannotGenerateTheSameTaskTwice() throws Exception {
        var entered = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        answer = prompt -> {
            if (prompt.getSystemMessage().getText().startsWith("VISION\n")) {
                entered.countDown();
                try { assertTrue(release.await(10, java.util.concurrent.TimeUnit.SECONDS)); }
                catch (InterruptedException e) { throw new AssertionError(e); }
            }
            return validAnswer(prompt);
        };
        var pool = java.util.concurrent.Executors.newSingleThreadExecutor();
        try (var one = coordinator(); var two = coordinator()) {
            var running = pool.submit(() -> one.runPendingOnce());
            try {
                assertTrue(entered.await(10, java.util.concurrent.TimeUnit.SECONDS));
                two.run(taskId.toUpperCase(Locale.ROOT));
                assertTrue(requests.size() <= 2, "No second coordinator may add calls");
            } finally { release.countDown(); }
            running.get(10, java.util.concurrent.TimeUnit.SECONDS);
            assertEquals("REVIEW_READY", one.inspect(taskId).status());
            assertEquals(4, requests.size());
        } finally { release.countDown(); pool.shutdownNow(); }
    }

    @Test
    void patientSeesOnlySafeProgressAndNeverDraftOrAgentOutput() throws Exception {
        var entered = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        answer = prompt -> {
            if (prompt.getSystemMessage().getText().startsWith("VISION\n")) {
                entered.countDown();
                try { assertTrue(release.await(10, java.util.concurrent.TimeUnit.SECONDS)); }
                catch (InterruptedException e) { throw new AssertionError(e); }
            }
            return validAnswer(prompt);
        };
        var user = new com.csust.eyediagnosis.model.entity.User(); user.setId(42L);
        var users = mock(com.csust.eyediagnosis.service.UserService.class);
        when(users.getLoginUser(any())).thenReturn(user);
        var tasks = new com.csust.eyediagnosis.diagnosistask.DiagnosisTaskService(jdbc,
                mock(com.csust.eyediagnosis.diagnosistask.DiagnosisTaskStorage.class));
        var mvc = org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(
                new com.csust.eyediagnosis.controller.DiagnosisTaskController(tasks, users))
                .setControllerAdvice(new com.csust.eyediagnosis.controller.GlobalExceptionHandler()).build();
        var pool = java.util.concurrent.Executors.newSingleThreadExecutor();
        try (var coordinator = coordinator()) {
            var running = pool.submit(() -> coordinator.run(taskId));
            try {
                assertTrue(entered.await(10, java.util.concurrent.TimeUnit.SECONDS));
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/diagnosis-tasks/" + taskId))
                        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.status").value("PROCESSING"));
            } finally { release.countDown(); }
            running.get(10, java.util.concurrent.TimeUnit.SECONDS);
            var response = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/diagnosis-tasks/" + taskId))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.status").value("WAITING_REVIEW"))
                    .andReturn().getResponse().getContentAsString();
            assertEquals(Set.of("taskId", "status", "restrictReason"),
                    json.convertValue(json.readTree(response).path("data"), Map.class).keySet());
            assertFalse(response.contains("glaucoma"));
            user.setId(43L);
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/diagnosis-tasks/" + taskId))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.code").value(40400));
        } finally { release.countDown(); pool.shutdownNow(); }
    }

    @Test
    void operatorTraceReportsRoleTimingCitationChecksAndSectionCoverage() {
        try (var coordinator = coordinator(); var service = new PatientDraftTestService(jdbc, coordinator)) {
            coordinator.run(taskId);
            var trace = service.trace(taskId);
            assertEquals("REVIEW_READY", trace.status());
            assertEquals(List.of("VISION", "EVIDENCE", "EXPLANATION", "CRITIC"),
                    trace.roles().stream().map(PatientDraftTestService.RoleRow::role).toList());
            assertTrue(trace.roles().stream().allMatch(role -> role.completedAt() != null && role.elapsedMs() >= 0));
            assertTrue(trace.elapsedMs() >= 0);
            assertEquals("glaucoma", trace.predictedLabel());
            assertEquals(1, trace.evidence().size());
            var attempt = trace.attempts().getFirst();
            assertTrue(attempt.saved());
            assertTrue(attempt.allSectionsPresent());
            assertTrue(attempt.missingSections().isEmpty());
            assertEquals(6, attempt.claims().size());
            assertTrue(attempt.claims().stream().flatMap(claim -> claim.references().stream())
                    .allMatch(PatientDraftTestService.ReferenceCheck::matched));
            assertEquals(8, trace.budget().maxCalls());
            assertNotNull(trace.startedAt());
        }
    }

    @Test
    void operatorTraceShowsRejectedDraftAndTheReferenceThatFailed() {
        answer = prompt -> prompt.getSystemMessage().getText().startsWith("EXPLANATION\n")
                ? draft(1).replace("glaucoma follow-up", "nonexistent quote") : validAnswer(prompt);
        try (var coordinator = coordinator(); var service = new PatientDraftTestService(jdbc, coordinator)) {
            coordinator.run(taskId);
            var trace = service.trace(taskId);
            assertEquals("RESTRICTED", trace.status());
            assertEquals("INVALID_CITATION", trace.stopReason());
            var attempt = trace.attempts().getFirst();
            // The rejected output stays readable even though no draft version was saved.
            assertFalse(attempt.saved());
            assertTrue(attempt.claims().stream().flatMap(claim -> claim.references().stream())
                    .anyMatch(reference -> !reference.matched()));
            assertTrue(trace.evidence().getFirst().citations().getFirst().excerpt().contains("glaucoma follow-up"));
        }
    }

    @Test
    void operatorEntryIsOptInAndAdminOnly() {
        var conditional = com.csust.eyediagnosis.controller.PatientDraftTestController.class
                .getAnnotation(org.springframework.boot.autoconfigure.condition.ConditionalOnProperty.class);
        assertNotNull(conditional, "The test entry must not be registered by default");
        assertEquals("eye-diagnosis.draft.test-entry.enabled", conditional.name()[0]);
        for (var method : com.csust.eyediagnosis.controller.PatientDraftTestController.class.getDeclaredMethods()) {
            boolean handler = method.isAnnotationPresent(org.springframework.web.bind.annotation.GetMapping.class)
                    || method.isAnnotationPresent(org.springframework.web.bind.annotation.PostMapping.class);
            if (!handler) continue;
            var auth = method.getAnnotation(com.csust.eyediagnosis.annotation.AuthCheck.class);
            assertNotNull(auth, method.getName() + " must require a role");
            assertEquals("admin", auth.mustRole(), method.getName() + " must stay admin-only");
        }
    }

    @Test
    void operatorEntrySerializesTraceWithoutRawInference() throws Exception {
        try (var coordinator = coordinator(); var service = new PatientDraftTestService(jdbc, coordinator)) {
            coordinator.run(taskId);
            var mvc = org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(
                            new com.csust.eyediagnosis.controller.PatientDraftTestController(service))
                    .setControllerAdvice(new com.csust.eyediagnosis.controller.GlobalExceptionHandler()).build();
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/patient-draft-test/tasks"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.code").value(0))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data[0].taskId").value(taskId));
            String body = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                            .get("/patient-draft-test/tasks/" + taskId))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.status").value("REVIEW_READY"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.roles[0].role").value("VISION"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.roles[0].elapsedMs").exists())
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.roles[0].context.predictedLabel").value("glaucoma"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.roles[0].result.summary").exists())
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.roles[1].result.search.query").value("glaucoma"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.roles[1].result.citations.length()").value(1))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.roles[3].result.action").value("NONE"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.budget.maxCalls").value(8))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.attempts[0].saved").value(true))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.evidence[0].citations[0].excerpt").exists())
                    .andReturn().getResponse().getContentAsString();
            assertFalse(body.contains("responseProtobufBase64"), "Raw inference must never reach the operator page");
            assertFalse(body.contains("private-image"), "Object locations must never reach the operator page");
            assertFalse(body.contains("userId"), "Patient identity must never reach the operator page");
        }
    }

    @Test
    void seededSyntheticTaskIsRunnableAndLabelledAsSynthetic() throws Exception {
        try (var coordinator = coordinator(); var service = new PatientDraftTestService(jdbc, coordinator)) {
            // Retrieval orders the fixture chunk and the seeded chunk by score; their tie order depends on random
            // ids, so quote a token both excerpts contain instead of assuming index 0 is the fixture.
            answer = prompt -> prompt.getSystemMessage().getText().startsWith("EXPLANATION\n")
                    ? draft(1).replace("glaucoma follow-up", "glaucoma") : validAnswer(prompt);
            String seeded = service.seed(42L, "glaucoma");
            assertEquals("WAITING_REVIEW", service.trace(seeded).taskStatus());
            assertEquals("glaucoma", service.trace(seeded).predictedLabel());
            var source = jdbc.queryForObject("SELECT title FROM t_controlled_reference WHERE id=?",
                    String.class, UUID.nameUUIDFromBytes("draft-test:glaucoma".getBytes(StandardCharsets.UTF_8)).toString());
            assertTrue(source.contains("SYNTHETIC"), "Seeded evidence must never look like reviewed material");
            assertTrue(service.tasks().stream().anyMatch(task -> task.taskId().equals(seeded) && task.runStatus() == null));
            coordinator.run(seeded);
            assertEquals("REVIEW_READY", coordinator.inspect(seeded).status());
            assertThrows(com.csust.eyediagnosis.exception.BusinessException.class, () -> service.seed(42L, "not-a-label"));
        }
    }

    @Test
    void operatorTriggerStartsTheCoordinatorOnceAndReplayAddsNoCalls() throws Exception {
        try (var coordinator = coordinator(); var service = new PatientDraftTestService(jdbc, coordinator)) {
            assertNull(service.trace(taskId).status(), "No run exists before the operator triggers one");
            service.trigger(taskId);
            long deadline = System.currentTimeMillis() + 10_000;
            while (System.currentTimeMillis() < deadline && !"REVIEW_READY".equals(service.trace(taskId).status())) {
                Thread.sleep(20);
            }
            assertEquals("REVIEW_READY", service.trace(taskId).status());
            assertEquals(4, coordinator.inspect(taskId).calls());
            service.trigger(taskId);
            Thread.sleep(200);
            assertEquals(4, coordinator.inspect(taskId).calls());
            assertEquals("REVIEW_READY", service.trace(taskId).status());
        }
    }
}
