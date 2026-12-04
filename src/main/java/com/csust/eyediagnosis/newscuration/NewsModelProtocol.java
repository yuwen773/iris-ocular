package com.csust.eyediagnosis.newscuration;

import com.csust.eyediagnosis.newscuration.NewsCurationModels.EvidenceSnapshot;
import com.csust.eyediagnosis.newscuration.NewsCurationModels.ModelCallRequest;
import com.csust.eyediagnosis.newscuration.NewsEditorialEvidence.ContentType;
import com.csust.eyediagnosis.newsingestion.NewsMaterialCanonicalizer;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.networknt.schema.JsonSchema;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SpecVersion;
import lombok.extern.slf4j.Slf4j;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** Versions frozen model input and application-owned structured output contracts. */
@Slf4j
public final class NewsModelProtocol {

    private static final String CURRENT_VERSION = "wp08b-v3";
    private static final String PRIOR_LAUNCH_VERSION = "wp08b-v4";
    static final String LAUNCH_VERSION = "wp08b-v5";
    /**
     * HTML 标签：模型自写正文与逐字引文都不许带标记（正文最终会按 HTML 渲染，引文只做文本转义）。
     *
     * <p>只认「标签形态」的尖括号，不把裸 {@code <}/{@code >} 当注入：
     * 摘要里的 {@code P < 0.001}、{@code HR > 1} 是证据本身，把它们判成注入会让一次已付费的调用白扔。
     */
    private static final Pattern HTML_TAG = Pattern.compile("(?iu)<\\s*/?\\s*[a-zA-Z!][^>]*>");
    /**
     * 外链：模型自己写的散文（标题、段落、主张陈述）不许带链接；
     * 逐字引文里出现 URL 是证据原样，不做拦截（渲染时按文本转义）。
     *
     * <p>裸域名不拦：中文正文里的点号缩写太多，误杀一次就要重付一次调用；
     * 文本一律转义渲染，裸域名没有可点击的出口。
     */
    private static final Pattern LINKISH = Pattern.compile(
            "(?iu)\\b(?:https?|ftp|mailto|tel|javascript|vbscript|data|file|blob):|\\bwww\\.|\\[[^]]*]\\(|(?:^|[\\s(])//[!-~]");
    /** 汉字：正文写作语言的硬判据，见 {@link #writtenInChinese}。 */
    private static final Pattern HAN = Pattern.compile("\\p{IsHan}");

    public enum Stage { SCREENING, GENERATION, JOINT }
    public enum TrialChange { INITIAL, STATUS, PHASES, STUDY_DESIGN }

    public enum Prompt {
        P01(Stage.SCREENING, null),
        P02(Stage.GENERATION, ContentType.RESEARCH_INSIGHT),
        P03(Stage.GENERATION, ContentType.RESEARCH_RADAR),
        P04(Stage.GENERATION, ContentType.TRIAL_WATCH),
        P05(Stage.JOINT, null);

        private final Stage stage;
        private final ContentType contentType;

        Prompt(Stage stage, ContentType contentType) {
            this.stage = stage;
            this.contentType = contentType;
        }
    }

    public record Selection(String namespace, Prompt prompt, String profileKey, String upstreamCallId) {
        public Selection {
            if (!("production".equals(namespace) || namespace != null && namespace.startsWith("experiment.")
                    && namespace.length() > "experiment.".length() && NewsModelProfile.identifier(namespace, 64))
                    || prompt == null || !NewsModelProfile.identifier(profileKey, 64)
                    || upstreamCallId != null && (!NewsModelProfile.identifier(upstreamCallId, 64)
                    || prompt.stage != Stage.GENERATION)) {
                throw new IllegalArgumentException("Invalid model call selection");
            }
        }
    }

    public record Identity(long materialRevisionId, String namespace, String policyVersion, Stage stage,
                           NewsModelProfile.Provider provider, NewsModelProfile.Platform servingPlatform,
                           String modelId, String pricingVersion, Prompt prompt, String promptVersion,
                           String promptSha256, String configurationSha256, String upstreamResponseSha256,
                           ContentType eligibleType, List<TrialChange> trialChanges,
                           String evidenceOverlaySha256, List<NewsEvidenceLedger.Active> evidenceOverlay) {
    }

    record Upstream(String digest, JsonNode payload) {
    }

    record Prepared(Identity identity, String identityJson, String logicalCallSha256, String profileKey,
                    NewsModelProfile profile, Template template, String userPrompt) {

        long reservedTokens() {
            return (long) profile.maxInputTokens() + profile.maxOutputTokens();
        }

        long reservedCost() {
            return profile.pricingVersion().cost(profile.maxInputTokens(), 0, profile.maxOutputTokens());
        }

        ModelCallRequest request(String callId, String key, EvidenceSnapshot snapshot) {
            return new ModelCallRequest(callId, key, identity.provider().name(), identity.modelId(),
                    identity.policyVersion(), template.systemPrompt(), userPrompt, identity.promptSha256(),
                    snapshot, profile.connectTimeout().plus(profile.readTimeout()).plusSeconds(2),
                    profileKey, template.schemaJson());
        }
    }

    private record Template(String systemPrompt, String instruction, String schemaJson, JsonSchema schema) {
    }

    private final ObjectMapper mapper;
    private final Map<Prompt, Template> templates;
    private final Map<Prompt, Template> legacyTemplates;
    private final Template launchJoint;
    private final Template priorLaunchJoint;

    public NewsModelProtocol(ObjectMapper mapper) {
        this.mapper = mapper.copy().enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
        templates = loadTemplates(CURRENT_VERSION);
        legacyTemplates = loadTemplates("wp08b-v1");
        priorLaunchJoint = loadLaunchJoint(templates.get(Prompt.P05), PRIOR_LAUNCH_VERSION);
        launchJoint = loadLaunchJoint(templates.get(Prompt.P05), LAUNCH_VERSION);
    }

    private Template loadLaunchJoint(Template base, String version) {
        try (var stream = NewsModelProtocol.class.getResourceAsStream("/news/curation/" + version + "-p05.txt")) {
            String instruction = new String(stream.readAllBytes(), StandardCharsets.UTF_8).trim();
            ObjectNode schema = (ObjectNode) mapper.readTree(base.schemaJson());
            for (Prompt generation : List.of(Prompt.P02, Prompt.P03, Prompt.P04)) {
                var definition = (ObjectNode) schema.path("$defs").path(generation.name());
                ((ObjectNode) definition.path("properties")).putObject("headline")
                        .put("type", "string").put("minLength", 4).put("maxLength", 56);
                ((ArrayNode) definition.path("required")).add("headline");
            }
            String schemaJson = json(schema);
            String common = base.systemPrompt().substring(0, base.systemPrompt().indexOf('\n'));
            if (LAUNCH_VERSION.equals(version)) {
                common = common.replace("For a trial registry use TRIAL_REGISTRY_ONLY as the scoring rationale. ",
                        "For a trial registry with content use TRIAL_REGISTRY_ONLY as the scoring rationale. ");
            }
            var factory = JsonSchemaFactory.getInstance(SpecVersion.VersionFlag.V202012);
            return new Template(common + "\n" + instruction + "\nJSON Schema: " + schemaJson,
                    instruction, schemaJson, factory.getSchema(schema));
        } catch (IOException ex) {
            throw new IllegalStateException("Cannot load news model protocol " + version, ex);
        }
    }

    private Map<Prompt, Template> loadTemplates(String version) {
        Map<Prompt, Template> loaded = new EnumMap<>(Prompt.class);
        try (var stream = NewsModelProtocol.class.getResourceAsStream("/news/curation/" + version + ".json")) {
            JsonNode catalog = mapper.readTree(stream);
            String common = catalog.required("common").textValue();
            JsonSchemaFactory factory = JsonSchemaFactory.getInstance(SpecVersion.VersionFlag.V202012);
            for (Prompt prompt : Prompt.values()) {
                JsonNode definition = catalog.required("prompts").required(prompt.name());
                ObjectNode schema = definition.required("schema").deepCopy();
                if (prompt == Prompt.P05) {
                    var definitions = schema.putObject("$defs");
                    for (Prompt generation : List.of(Prompt.P02, Prompt.P03, Prompt.P04)) {
                        definitions.set(generation.name(), catalog.required("prompts")
                                .required(generation.name()).required("schema"));
                    }
                }
                String schemaJson = json(schema);
                String instruction = definition.required("instruction").textValue();
                loaded.put(prompt, new Template(common + "\n" + instruction
                        + "\nJSON Schema: " + schemaJson, instruction, schemaJson, factory.getSchema(schema)));
            }
        } catch (IOException ex) {
            throw new IllegalStateException("Cannot load news model protocol catalog " + version, ex);
        }
        return loaded;
    }

    Prepared prepare(Selection selection, NewsModelProfile profile, String policy, EvidenceSnapshot snapshot,
                     NewsEditorialEvidence previous, Upstream upstream) {
        return prepare(selection, profile, policy, snapshot, previous, upstream,
                NewsEvidenceLedger.Overlay.empty(snapshot.materialRevisionId()));
    }

    Prepared prepare(Selection selection, NewsModelProfile profile, String policy, EvidenceSnapshot snapshot,
                     NewsEditorialEvidence previous, Upstream upstream, NewsEvidenceLedger.Overlay overlay) {
        return prepare(selection, profile, policy, snapshot, previous, upstream, overlay, false);
    }

    Prepared prepare(Selection selection, NewsModelProfile profile, String policy, EvidenceSnapshot snapshot,
                     NewsEditorialEvidence previous, Upstream upstream, NewsEvidenceLedger.Overlay overlay,
                     boolean launchPrompt) {
        if (!NewsModelProfile.identifier(policy, 64)) {
            throw new IllegalArgumentException("Invalid news policy version");
        }
        NewsEvidenceLedger.Overlay evidenceOverlay = overlay == null
                ? NewsEvidenceLedger.Overlay.empty(snapshot.materialRevisionId()) : overlay;
        NewsEditorialEvidence evidence = NewsEditorialEvidence.from(snapshot, mapper, evidenceOverlay);
        ContentType eligible = evidence.route(previous, true);
        List<TrialChange> changes = trialChanges(evidence, previous);
        Prompt prompt = selection.prompt();
        if (prompt.contentType != null && prompt.contentType != eligible) {
            throw new IllegalArgumentException("EDITORIAL_EVIDENCE_INSUFFICIENT");
        }
        boolean launchJointPrompt = launchPrompt && prompt == Prompt.P05 && "production".equals(selection.namespace());
        Template template = launchJointPrompt ? launchJoint : templates.get(prompt);
        String version = launchJointPrompt ? LAUNCH_VERSION : CURRENT_VERSION;
        var user = mapper.createObjectNode();
        user.put("eligibleType", eligible.name());
        user.set("evidenceAttributes", mapper.valueToTree(evidence));
        user.set("trialChanges", mapper.valueToTree(changes));
        if (previous != null && evidence.trial() != null) {
            user.set("previousTrialState", mapper.valueToTree(previous.trial()));
            user.put("previousStudyDesign", previous.studyDesign().name());
        }
        var fields = user.putObject("evidence");
        fields.put("title", snapshot.title());
        if (evidence.license() != NewsEditorialEvidence.License.UNKNOWN) {
            fields.put("abstract", snapshot.abstractText());
        }
        if (evidence.trial() != null) {
            fields.put("trial", snapshot.trialJson());
        }
        if (upstream != null) {
            user.set("upstreamScreening", upstream.payload());
        }
        String userPrompt = json(user);
        // 输入包络按 token 估算，而不是字节数：字节数对中文提示词会高估一个数量级，
        // 对 JSON Schema profile 又会把「系统提示里已内嵌的 schema」与「端点再注入的一份」按字节重复计入。
        // 估算是上界：CJK 按 1.5 token/字，其余按 0.5 token/字符，宁可高估也不让真实用量冲出预留包络。
        int size = estimateTokens(template.systemPrompt()) + estimateTokens(userPrompt) + 256;
        if (profile.responseFormat() == NewsModelProfile.Format.JSON_SCHEMA) {
            // 端点会把 schema 再注入一次提示词，这一份额外计入；系统提示里的那份已包含在上面的估算里。
            size += estimateTokens(template.schemaJson());
        }
        if (size > profile.maxInputTokens()) {
            throw new IllegalArgumentException("MODEL_INPUT_EXCEEDS_RESERVED_ENVELOPE");
        }
        String promptHash = sha256(json(List.of(version, prompt.name(), template.systemPrompt(), userPrompt)));
        String configHash = sha256(json(profile));
        Identity identity = new Identity(snapshot.materialRevisionId(), selection.namespace(), policy, prompt.stage,
                profile.provider(), profile.servingPlatform(), profile.modelId(), profile.pricingVersion().version(),
                prompt, version, promptHash, configHash, upstream == null ? null : upstream.digest(), eligible, changes,
                evidenceOverlay.sha256(), evidenceOverlay.attributes());
        String identityJson = json(identity);
        return new Prepared(identity, identityJson, sha256(identityJson), selection.profileKey(), profile, template, userPrompt);
    }

    /** The instruction text of one frozen prompt; the output contract operators and tests read. */
    String promptInstruction(Prompt prompt) {
        Template template = templates.get(prompt);
        return template == null ? null : template.instruction();
    }

    /** Upper-bound token estimate: CJK counts 1.5 tokens per character, everything else 0.5 tokens per character. */
    static int estimateTokens(String text) {
        int cjk = 0;
        for (int index = 0; index < text.length(); index++) {
            char value = text.charAt(index);
            if (value >= 0x4E00 && value <= 0x9FFF
                    || value >= 0x3400 && value <= 0x4DBF
                    || value >= 0x3040 && value <= 0x30FF
                    || value >= 0xAC00 && value <= 0xD7AF) {
                cjk++;
            }
        }
        int other = text.length() - cjk;
        return cjk + cjk / 2 + (other + 1) / 2;
    }

    JsonNode validatedOutput(String raw, Identity identity, EvidenceSnapshot snapshot, int maxChars) {
        String version = identity.promptVersion();
        if (version == null || raw == null || raw.isBlank() || raw.length() > maxChars) {
            return rejectOutput(identity, "EMPTY_OR_OVERSIZE");
        }
        Template contract = switch (version) {
            case CURRENT_VERSION -> templates.get(identity.prompt());
            case LAUNCH_VERSION -> identity.prompt() == Prompt.P05 ? launchJoint : null;
            case PRIOR_LAUNCH_VERSION -> identity.prompt() == Prompt.P05 ? priorLaunchJoint : null;
            case "wp08b-v1", "wp08b-v2" -> legacyTemplates.get(identity.prompt());
            default -> null;
        };
        if (contract == null) {
            return rejectOutput(identity, "CONTRACT_VERSION");
        }
        // Replay uses the overlay frozen into this call's identity, never the current ledger:
        // revoking an attribute later must not silently change what an already-paid answer meant.
        NewsEvidenceLedger.Overlay overlay = NewsEvidenceLedgerStore.frozen(
                snapshot.materialRevisionId(), identity.evidenceOverlay());
        JsonNode root;
        try {
            root = mapper.readTree(raw);
        } catch (JsonProcessingException ex) {
            return rejectOutput(identity, "INVALID_JSON");
        }
        boolean registry = "clinicaltrials-gov".equals(snapshot.source());
        if (root == null || !contract.schema().validate(root).isEmpty()) {
            return rejectOutput(identity, "SCHEMA");
        }
        boolean registryAbstention = registry && LAUNCH_VERSION.equals(version) && root.path("content").isNull();
        if (!safeText(root, registry && !registryAbstention)) {
            return rejectOutput(identity, "UNSAFE_TEXT");
        }
        if (registry && !registryAbstention && root.has("rationale")
                && !"TRIAL_REGISTRY_ONLY".equals(root.path("rationale").asText())) {
            return rejectOutput(identity, "REGISTRY_RATIONALE");
        }
        JsonNode content = switch (identity.stage()) {
            case SCREENING -> null;
            case GENERATION -> root;
            case JOINT -> root.get("content");
        };
        if (content != null && !content.isNull()) {
            if (!identity.eligibleType().name().equals(content.path("contentType").asText())) {
                return rejectOutput(identity, "CONTENT_TYPE");
            }
            boolean launchVersion = usesLaunchHeadline(version);
            if ((CURRENT_VERSION.equals(version) || launchVersion)
                    && !writtenInChinese(content, identity.eligibleType())) {
                return rejectOutput(identity, "PROSE_LANGUAGE");
            }
            if (launchVersion && !HAN.matcher(content.path("headline").asText()).find()) {
                return rejectOutput(identity, "HEADLINE_LANGUAGE");
            }
            if (registry && !validTrialSections(content.path("sections"), identity, snapshot, overlay)) {
                return rejectOutput(identity, "REGISTRY_FIELDS");
            }
            NewsEditorialEvidence trialEvidence = registry ? NewsEditorialEvidence.from(snapshot, mapper, overlay) : null;
            for (JsonNode claim : content.path("claims")) {
                if (trialEvidence != null) {
                    String value = claim.path("quote").asText();
                    if (!"trial".equals(claim.path("evidenceId").asText())
                            || !value.equals(claim.path("statement").asText())
                            || !(value.equals(trialEvidence.trial().status())
                            || value.equals(trialEvidence.studyDesign().name())
                            || trialEvidence.trial().phases().contains(value))) {
                        return rejectOutput(identity, "REGISTRY_QUOTE");
                    }
                }
                String evidence = switch (claim.path("evidenceId").textValue()) {
                    case "title" -> snapshot.title();
                    case "abstract" -> NewsEditorialEvidence.from(snapshot, mapper, overlay).license()
                            == NewsEditorialEvidence.License.UNKNOWN ? null : snapshot.abstractText();
                    case "trial" -> "clinicaltrials-gov".equals(snapshot.source()) ? snapshot.trialJson() : null;
                    default -> null;
                };
                if (evidence == null || !evidence.contains(claim.path("quote").textValue())) {
                    return rejectOutput(identity, "EXACT_QUOTE");
                }
            }
        }
        return root;
    }

    private JsonNode rejectOutput(Identity identity, String reason) {
        log.debug("News model response declined: revision={}, promptVersion={}, reason={}",
                identity.materialRevisionId(), identity.promptVersion(), reason);
        return null;
    }

    static boolean usesLaunchHeadline(String version) {
        return LAUNCH_VERSION.equals(version) || PRIOR_LAUNCH_VERSION.equals(version);
    }

    /**
     * 正文写作语言必须是中文。
     *
     * <p>契约（P02「400–800 个汉字」、P03「80–150 个汉字」）只管提示词，schema 表达不了语言：
     * 实测一次真实调用拿到了全英文的 body，拼进中文标题与章节名后仍能通过 schema、通过逐字引文核对，
     * 最后作为中文站点的资讯发布出去。语言因此在这里变成硬判据。
     *
     * <p>判据只看「人写的散文」：各内容类型的段落值 + 主张陈述。逐字引文保持证据原语言；
     * TRIAL_WATCH 的段落是登记值（状态、阶段、研究设计）而不是散文，整类跳过。
     */
    private static boolean writtenInChinese(JsonNode content, ContentType type) {
        List<String> prose = new ArrayList<>();
        switch (type) {
            case RESEARCH_INSIGHT -> addSections(content, prose,
                    "question", "studyDesign", "findings", "meaning", "limitations");
            case RESEARCH_RADAR -> addSections(content, prose,
                    "introduction", "reasonToWatch", "limitations");
            // TRIAL_WATCH 的段落是登记值，SKIP 没有正文；两者都不产生散文。
            case TRIAL_WATCH, SKIP -> {
                return true;
            }
        }
        for (JsonNode claim : content.path("claims")) {
            prose.add(claim.path("statement").asText(""));
        }
        // 判据是「这段文字是不是中文写的」，不是「这段文字够不够长」：
        // 长度是提示词层面的运营目标（400–800 字），由人工审核把关；
        // 把长度写进硬门禁会让一次措辞紧凑但合格的中文输出被整条拒掉，还照样计费。
        for (String text : prose) {
            int han = (int) HAN.matcher(text).results().count();
            if (text.isBlank() || han == 0) {
                return false;
            }
            // 汉字要占字母数的三分之一以上：纯英文（0 个汉字）与「英文段落里夹一个中文标题」都过不去，
            // 而带英文缩写、药名、登记编号的中文正文不受影响。
            int latin = (int) text.chars()
                    .filter(c -> (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'))
                    .count();
            if (han * 3 < han + latin) {
                return false;
            }
        }
        return true;
    }

    private static void addSections(JsonNode content, List<String> prose, String... keys) {
        JsonNode sections = content.path("sections");
        for (String key : keys) {
            prose.add(sections.path(key).asText(""));
        }
    }

    private boolean validTrialSections(JsonNode sections, Identity identity, EvidenceSnapshot snapshot,
                                       NewsEvidenceLedger.Overlay overlay) {
        NewsEditorialEvidence evidence = NewsEditorialEvidence.from(snapshot, mapper, overlay);
        return evidence.trial() != null
                && evidence.trial().status().equals(sections.path("status").asText())
                // 阶段按集合比：证据里的顺序是内部排序后的结果，模型照登记原序抄写也是同一组阶段。
                && samePhaseSet(evidence.trial().phases(), sections.path("phases"))
                && evidence.studyDesign().name().equals(sections.path("studyDesign").asText())
                && mapper.valueToTree(identity.trialChanges()).equals(sections.path("changes"))
                && "TRIAL_REGISTRY_ONLY".equals(sections.path("limitations").asText());
    }

    private static boolean samePhaseSet(List<String> expected, JsonNode actual) {
        if (!actual.isArray() || actual.size() != expected.size()) {
            return false;
        }
        Set<String> seen = new HashSet<>();
        for (JsonNode node : actual) {
            if (!node.isTextual() || !seen.add(node.textValue())) {
                return false;
            }
        }
        return seen.equals(new HashSet<>(expected));
    }

    private static List<TrialChange> trialChanges(NewsEditorialEvidence current, NewsEditorialEvidence previous) {
        if (current.trial() == null) {
            return List.of();
        }
        if (previous == null || previous.trial() == null) {
            return List.of(TrialChange.INITIAL);
        }
        List<TrialChange> changes = new ArrayList<>();
        if (!current.trial().status().equals(previous.trial().status())) {
            changes.add(TrialChange.STATUS);
        }
        if (!current.trial().phases().equals(previous.trial().phases())) {
            changes.add(TrialChange.PHASES);
        }
        if (current.studyDesign() != previous.studyDesign()) {
            changes.add(TrialChange.STUDY_DESIGN);
        }
        return List.copyOf(changes);
    }

    private static boolean safeText(JsonNode node, boolean trial) {
        return safeValue(node, trial, false);
    }

    /**
     * 逐字段判安全文本。
     *
     * <p>{@code quoted} 只对「claims[].quote」为真：引文必须是证据里的逐字片段，
     * 里面出现 {@code <}、URL 都是证据原样，不能按模型自写正文的规则杀掉。
     */
    private static boolean safeValue(JsonNode node, boolean trial, boolean quoted) {
        if (node.isTextual()) {
            String value = node.textValue();
            return !HTML_TAG.matcher(value).find()
                    && (quoted || !LINKISH.matcher(value).find())
                    && NewsEvidenceVerifier.findPromptInjectionMarker(value).isEmpty()
                    && NewsEvidenceVerifier.findProhibitedClinicalMarker(value).isEmpty()
                    && (!trial || NewsEvidenceVerifier.findUnsupportedTrialOutcome(value).isEmpty());
        }
        if (node.isArray()) {
            for (JsonNode child : node) {
                if (!safeValue(child, trial, false)) {
                    return false;
                }
            }
            return true;
        }
        boolean quotes = node.isObject() && node.has("evidenceId") && node.has("quote");
        for (var entry : node.properties()) {
            if (!safeValue(entry.getValue(), trial, quotes && "quote".equals(entry.getKey()))) {
                return false;
            }
        }
        return true;
    }

    static String sha256(String value) {
        return NewsMaterialCanonicalizer.sha256Hex(value.getBytes(StandardCharsets.UTF_8));
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Cannot freeze model call metadata", ex);
        }
    }
}
