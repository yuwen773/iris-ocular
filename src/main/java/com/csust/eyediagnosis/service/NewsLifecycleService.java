package com.csust.eyediagnosis.service;

import cn.hutool.http.HtmlUtil;
import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.csust.eyediagnosis.common.BatchResultVO;
import com.csust.eyediagnosis.common.Sha256;
import com.csust.eyediagnosis.config.JsonConfig;
import com.csust.eyediagnosis.constant.NewsStatus;
import com.csust.eyediagnosis.constant.NotificationType;
import com.csust.eyediagnosis.exception.BusinessException;
import com.csust.eyediagnosis.exception.ErrorCode;
import com.csust.eyediagnosis.exception.ThrowUtils;
import com.csust.eyediagnosis.mapper.NewsAuditMapper;
import com.csust.eyediagnosis.mapper.NewsMapper;
import com.csust.eyediagnosis.model.entity.News;
import com.csust.eyediagnosis.model.entity.NewsAudit;
import com.csust.eyediagnosis.model.entity.User;
import com.csust.eyediagnosis.model.vo.news.NewsRevisionVO;
import com.csust.eyediagnosis.newscuration.NewsCurationModels;
import com.csust.eyediagnosis.newscuration.NewsCurationProperties;
import com.csust.eyediagnosis.newscuration.NewsEditorialDraft;
import com.csust.eyediagnosis.newscuration.NewsEvidenceLedger;
import com.csust.eyediagnosis.newscuration.NewsEvidenceLedgerStore;
import com.csust.eyediagnosis.newscuration.NewsEvidenceVerifier;
import com.csust.eyediagnosis.newscuration.NewsEvidenceWithdrawalGate;
import com.csust.eyediagnosis.utils.JsonUtils;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 新闻发布生命周期的写入 module：证据绑定、服务层发布门禁、不可变内容修订、审计、
 * 软删与提交后缓存纪元推进都在事务控制下协同完成（V17 + WP-04）。
 */
@Service
public class NewsLifecycleService {

    private static final TypeReference<List<String>> STRING_LIST_TYPE = new TypeReference<>() {};
    private static final TypeReference<List<NewsCurationModels.CurationClaim>> CLAIM_LIST_TYPE = new TypeReference<>() {};
    private static final TypeReference<List<NewsCurationModels.EvidenceViolation>> VIOLATION_LIST_TYPE = new TypeReference<>() {};
    private static final Pattern HTML_BODY_BREAK = Pattern.compile(
            "(?i)<(?:br\\b[^<>]*|/(?:p|div|h[1-6]|li|blockquote|pre|td|th|tr)\\s*)>");

    private static final Map<Integer, Set<Integer>> ALLOWED = Map.of(
            NewsStatus.DRAFT, Set.of(NewsStatus.PENDING_REVIEW, NewsStatus.PUBLISHED),
            NewsStatus.PENDING_REVIEW, Set.of(
                    NewsStatus.PUBLISHED, NewsStatus.DRAFT, NewsStatus.OFFLINE),
            NewsStatus.PUBLISHED, Set.of(NewsStatus.OFFLINE, NewsStatus.DRAFT),
            NewsStatus.OFFLINE, Set.of(
                    NewsStatus.PUBLISHED, NewsStatus.DRAFT, NewsStatus.PENDING_REVIEW)
    );

    private final NewsMapper newsMapper;
    private final NewsAuditMapper newsAuditMapper;
    private final JdbcTemplate jdbc;
    private final NewsListCacheService newsListCacheService;
    private final ObjectMapper protocolMapper;
    private final NewsCurationProperties curationProperties;
    @Autowired(required = false)
    private NotificationService notifications;

    public NewsLifecycleService(NewsMapper newsMapper, NewsAuditMapper newsAuditMapper) {
        this(newsMapper, newsAuditMapper, null, null, JsonConfig.createNewsProtocolObjectMapper());
    }

    public NewsLifecycleService(
            NewsMapper newsMapper,
            NewsAuditMapper newsAuditMapper,
            JdbcTemplate jdbc,
            NewsListCacheService newsListCacheService,
            ObjectMapper protocolMapper) {
        this(newsMapper, newsAuditMapper, jdbc, newsListCacheService, protocolMapper, new NewsCurationProperties());
    }

    @Autowired
    public NewsLifecycleService(
            NewsMapper newsMapper,
            NewsAuditMapper newsAuditMapper,
            @Autowired(required = false) JdbcTemplate jdbc,
            @Autowired(required = false) NewsListCacheService newsListCacheService,
            @Autowired(required = false) @Qualifier("newsProtocolObjectMapper") ObjectMapper protocolMapper,
            NewsCurationProperties curationProperties) {
        this.newsMapper = newsMapper;
        this.newsAuditMapper = newsAuditMapper;
        this.jdbc = jdbc;
        this.newsListCacheService = newsListCacheService;
        this.curationProperties = curationProperties;
        this.protocolMapper = protocolMapper != null
                ? protocolMapper
                : JsonConfig.createNewsProtocolObjectMapper();
    }

    /**
     * WP-04：从已通过 WP-03 证据校验证明可进入编辑环节的精选候选生成草稿/待审核资讯，
     * 不可变绑定候选 id、可见原始资料修订 id 与冻结证据快照 SHA-256。严禁跳过人工草稿/审核直接发布。
     */
    @Transactional
    public Long createDraftFromCandidate(long candidateId, User actor, boolean submitForReview) {
        ThrowUtils.throwIf(jdbc == null, ErrorCode.OPERATION_ERROR, "未配置数据源，无法从精选候选生成资讯");
        ThrowUtils.throwIf(actor == null || actor.getId() == null, ErrorCode.NO_AUTH_ERROR);

        CandidateRow candidate = lockAndVerifyCandidate(candidateId, false);
        ensureNoActiveNewsForCandidate(candidateId);

        int initialStatus = submitForReview ? NewsStatus.PENDING_REVIEW : NewsStatus.DRAFT;
        NewsEditorialDraft.Draft structured = structuredDraft(candidate);
        String title = structured != null ? structured.title() : resolveCandidateTitle(candidate);
        String content = structured != null ? structured.html() : buildCandidateEditorialContent(candidate);
        String summary = structured != null ? structured.summary() : resolveCandidateSummary(candidate, content);
        String category = truncate(candidate.category, 32);
        String sourceLabel = truncate(candidate.source + ":" + candidate.sourceRecordId, 255);

        validateClinicalAndInjectionSafety(title, summary, content);

        Date now = new Date();
        News news = new News();
        news.setTitle(title);
        news.setContent(content);
        news.setSummary(summary);
        news.setCoverImg("");
        news.setCategory(category);
        news.setSource(sourceLabel);
        news.setFeatured(0);
        news.setStatus(initialStatus);
        news.setUserId(actor.getId());
        if (submitForReview) {
            news.setSubmittedById(actor.getId());
            news.setSubmittedAt(now);
        }
        news.setCurationCandidateId(candidate.id);
        news.setMaterialRevisionId(candidate.materialRevisionId);
        news.setEvidenceSnapshotSha256(candidate.evidenceSnapshotSha256);
        news.setCurrentRevisionNo(1);
        news.setPublishedRevisionNo(null);
        news.setPublishTime(now);
        news.setEditTime(now);

        int rows = newsMapper.insert(news);
        ThrowUtils.throwIf(rows != 1 || news.getId() == null, ErrorCode.OPERATION_ERROR);

        insertRevisionRow(
                news.getId(), 1, "CREATE_FROM_CANDIDATE", initialStatus,
                title, summary, content, "", category, sourceLabel, 0,
                candidate.id, candidate.materialRevisionId, candidate.evidenceSnapshotSha256,
                candidate.evidenceSnapshotJson, actor, null);

        List<String> auditPayload = List.of(
                "title", "content", "summary", "status",
                "curationCandidateId", "materialRevisionId", "evidenceSnapshotSha256", "revisionNo");
        audit(news.getId(), actor, "CREATE_FROM_CANDIDATE", null, initialStatus, auditPayload);
        bumpCacheEpochIfConfigured();
        return news.getId();
    }

    /**
     * 编辑通道：校验状态迁移、服务层发布门禁、落审核人/时间、更新、写不可变内容修订、写审计。
     * id 为空时创建草稿或手动发布文章；返还落库后的新闻 id。
     */
    @Transactional
    public Long applyEdit(News patch, User actor, String note) {
        return applyEdit(patch, actor, note, null);
    }

    @Transactional
    public Long applyEdit(News patch, User actor, String note, Integer reviewedRevisionNo) {
        ThrowUtils.throwIf(patch == null, ErrorCode.PARAMS_ERROR);
        if (patch.getId() == null) {
            return create(patch, actor, note);
        }
        lockEvidenceWithdrawal();
        News current = selectCurrentState(patch.getId());
        if (current == null) {
            return null;
        }
        rejectEvidenceBindingMutation(patch, current);

        Integer from = current.getStatus();
        Integer to = patch.getStatus();
        boolean structured = isStructuredArticle(current);
        if (structured) {
            enforceStructuredEditorialWorkflow(current, patch, actor, note, reviewedRevisionNo);
        }
        if (to != null) {
            ThrowUtils.throwIf(!isAllowed(from, to),
                    ErrorCode.PARAMS_ERROR,
                    "非法状态迁移: " + NewsStatus.label(from) + " → " + NewsStatus.label(to));
            stampReview(patch, from, to, actor, note, structured);
        }

        int effectiveStatus = to != null ? to : (from == null ? NewsStatus.DRAFT : from);
        String effectiveTitle = firstNonNull(patch.getTitle(), current.getTitle());
        String effectiveSummary = firstNonNull(patch.getSummary(), current.getSummary());
        String effectiveContent = firstNonNull(patch.getContent(), current.getContent());
        String effectiveCoverImg = firstNonNull(patch.getCoverImg(), current.getCoverImg());
        String effectiveCategory = firstNonNull(patch.getCategory(), current.getCategory());
        String effectiveSource = firstNonNull(patch.getSource(), current.getSource());
        int effectiveFeatured = patch.getFeatured() != null
                ? patch.getFeatured()
                : (current.getFeatured() != null ? current.getFeatured() : 0);
        // 列宽是硬约束：超长值在这里给出 400，而不是让 UPDATE 撞 varchar 抛 500
        // （批量迁移的 Catch 只看 BusinessException，DataAccessException 会把整批打断）。
        enforceColumnWidths(effectiveTitle, effectiveSummary, effectiveCategory, effectiveSource, note);

        CandidateRow boundCandidate = enforcePublishGateOnEdit(
                current, from, to, effectiveStatus, effectiveTitle, effectiveSummary, effectiveContent,
                note, actor);

        String action = to == null ? "EDIT" : actionFor(from, to);
        Integer nextRevisionNo = null;
        if (jdbc != null) {
            int baseRev = current.getCurrentRevisionNo() == null ? 0 : current.getCurrentRevisionNo();
            nextRevisionNo = baseRev + 1;
            patch.setCurrentRevisionNo(nextRevisionNo);
            if (effectiveStatus == NewsStatus.PUBLISHED) {
                patch.setPublishedRevisionNo(nextRevisionNo);
            }
        }

        int rows = newsMapper.updateById(patch);
        ThrowUtils.throwIf(rows <= 0 && jdbc != null, ErrorCode.OPERATION_ERROR);
        if (rows <= 0) {
            return null;
        }

        if (jdbc != null) {
            String snapshotJson = boundCandidate != null
                    ? boundCandidate.evidenceSnapshotJson
                    : loadExistingSnapshotJson(patch.getId(), current.getCurationCandidateId());
            insertRevisionRow(
                    patch.getId(), nextRevisionNo, action, effectiveStatus,
                    nonNullString(effectiveTitle), effectiveSummary, nonNullString(effectiveContent),
                    nonNullString(effectiveCoverImg), effectiveCategory, effectiveSource, effectiveFeatured,
                    current.getCurationCandidateId(), current.getMaterialRevisionId(),
                    current.getEvidenceSnapshotSha256(), snapshotJson, actor, note);
        }

        audit(patch.getId(), actor, action, from, to == null ? from : to, changedFields(patch, note));
        bumpCacheEpochIfConfigured();
        return patch.getId();
    }

    private Long create(News patch, User actor, String note) {
        Integer to = patch.getStatus();
        ThrowUtils.throwIf(to != null && !NewsStatus.isValid(to), ErrorCode.PARAMS_ERROR,
                "非法初始状态: " + NewsStatus.label(to));
        enforceColumnWidths(patch.getTitle(), patch.getSummary(), patch.getCategory(), patch.getSource(), note);
        int initialStatus = to == null ? NewsStatus.DRAFT : to;

        boolean hasCandidateId = patch.getCurationCandidateId() != null;
        boolean hasRawBinding = patch.getMaterialRevisionId() != null || patch.getEvidenceSnapshotSha256() != null;
        ThrowUtils.throwIf(!hasCandidateId && hasRawBinding, ErrorCode.PARAMS_ERROR,
                "未绑定精选候选时不允许直接写入证据快照");

        CandidateRow verifiedCandidate = null;
        if (hasCandidateId) {
            ThrowUtils.throwIf(jdbc == null, ErrorCode.OPERATION_ERROR, "未配置数据源，无法绑定精选候选");
            ThrowUtils.throwIf(initialStatus == NewsStatus.PUBLISHED, ErrorCode.PARAMS_ERROR,
                    "精选候选资讯需先建草稿或提交审核后再发布");
            verifiedCandidate = lockAndVerifyCandidate(patch.getCurationCandidateId(), false);
            ensureNoActiveNewsForCandidate(verifiedCandidate.id);
            if (patch.getMaterialRevisionId() != null
                    && !Objects.equals(patch.getMaterialRevisionId(), verifiedCandidate.materialRevisionId)) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "绑定的原始资料修订与精选候选不一致");
            }
            if (patch.getEvidenceSnapshotSha256() != null
                    && !Objects.equals(patch.getEvidenceSnapshotSha256(), verifiedCandidate.evidenceSnapshotSha256)) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "证据快照摘要与精选候选不一致");
            }
            patch.setMaterialRevisionId(verifiedCandidate.materialRevisionId);
            patch.setEvidenceSnapshotSha256(verifiedCandidate.evidenceSnapshotSha256);
        }

        if (initialStatus == NewsStatus.PUBLISHED) {
            ThrowUtils.throwIf(isBlank(patch.getTitle()) || isBlank(patch.getContent()),
                    ErrorCode.PARAMS_ERROR, "直接发布资讯必须提供非空标题与正文");
            validateClinicalAndInjectionSafety(patch.getTitle(), patch.getSummary(), patch.getContent());
        }

        Date now = new Date();
        // 允许人工新建时直接发布：编辑页的「发布」按钮对人工文章送 status=1；精选候选已在上文拦截。
        patch.setStatus(initialStatus);
        patch.setUserId(actorId(actor));
        if (initialStatus == NewsStatus.PENDING_REVIEW) {
            patch.setSubmittedById(actorId(actor));
            patch.setSubmittedAt(now);
        } else if (initialStatus == NewsStatus.PUBLISHED) {
            patch.setReviewedById(actorId(actor));
            patch.setReviewedAt(now);
        }
        // V15 的 t_news 对 content / coverImg / publishTime 有 NOT NULL 约束。
        patch.setContent(patch.getContent() == null ? "" : patch.getContent());
        patch.setCoverImg(patch.getCoverImg() == null ? "" : patch.getCoverImg());
        patch.setTitle(patch.getTitle() == null ? "" : patch.getTitle());
        patch.setPublishTime(now);
        patch.setEditTime(now);
        if (jdbc != null) {
            patch.setCurrentRevisionNo(1);
            patch.setPublishedRevisionNo(initialStatus == NewsStatus.PUBLISHED ? 1 : null);
        }

        int rows = newsMapper.insert(patch);
        ThrowUtils.throwIf(rows != 1, ErrorCode.OPERATION_ERROR);

        if (jdbc != null) {
            insertRevisionRow(
                    patch.getId(), 1, "CREATE", initialStatus,
                    patch.getTitle(), patch.getSummary(), patch.getContent(), patch.getCoverImg(),
                    patch.getCategory(), patch.getSource(),
                    patch.getFeatured() == null ? 0 : patch.getFeatured(),
                    patch.getCurationCandidateId(), patch.getMaterialRevisionId(),
                    patch.getEvidenceSnapshotSha256(),
                    verifiedCandidate == null ? null : verifiedCandidate.evidenceSnapshotJson,
                    actor, note);
        }

        audit(patch.getId(), actor, "CREATE", null, patch.getStatus(),
                changedFields(patch, note));
        bumpCacheEpochIfConfigured();
        return patch.getId();
    }

    /**
     * 封面更新（供 NewsServiceImpl.uploadCoverImage 调用）：锁行更新 coverImg、写入新修订并推进缓存纪元。
     */
    @Transactional
    public void recordCoverUpdate(Long newsId, String coverUrl, Date editTime, User actor) {
        ThrowUtils.throwIf(newsId == null || newsId <= 0 || isBlank(coverUrl), ErrorCode.PARAMS_ERROR);
        lockEvidenceWithdrawal();
        News current = selectCurrentState(newsId);
        ThrowUtils.throwIf(current == null, ErrorCode.NOT_FOUND_ERROR);
        if (Integer.valueOf(NewsStatus.PUBLISHED).equals(current.getStatus())) {
            enforcePublishGateOnEdit(current, current.getStatus(), null, NewsStatus.PUBLISHED,
                    current.getTitle(), current.getSummary(), current.getContent(), null, actor);
        }

        News patch = new News();
        patch.setId(newsId);
        patch.setCoverImg(coverUrl);
        patch.setEditTime(editTime != null ? editTime : new Date());

        Integer nextRev = null;
        if (jdbc != null) {
            int baseRev = current.getCurrentRevisionNo() == null ? 0 : current.getCurrentRevisionNo();
            nextRev = baseRev + 1;
            patch.setCurrentRevisionNo(nextRev);
            if (Integer.valueOf(NewsStatus.PUBLISHED).equals(current.getStatus())) {
                patch.setPublishedRevisionNo(nextRev);
            }
        }

        int rows = newsMapper.updateById(patch);
        ThrowUtils.throwIf(rows != 1, ErrorCode.OPERATION_ERROR);

        if (jdbc != null) {
            String snapshotJson = loadExistingSnapshotJson(newsId, current.getCurationCandidateId());
            insertRevisionRow(
                    newsId, nextRev, "COVER_UPDATE",
                    current.getStatus() == null ? NewsStatus.DRAFT : current.getStatus(),
                    nonNullString(current.getTitle()), current.getSummary(), nonNullString(current.getContent()),
                    coverUrl, current.getCategory(), current.getSource(),
                    current.getFeatured() == null ? 0 : current.getFeatured(),
                    current.getCurationCandidateId(), current.getMaterialRevisionId(),
                    current.getEvidenceSnapshotSha256(), snapshotJson, actor, null);
        }

        audit(newsId, actor, "EDIT", current.getStatus(), current.getStatus(), List.of("coverImg"));
        bumpCacheEpochIfConfigured();
    }

    /** 软删除：@TableLogic 把 deleteById 变成 UPDATE isDelete=1，并写修订与提交后缓存纪元。 */
    @Transactional
    public boolean softDelete(Long newsId, User actor) {
        lockEvidenceWithdrawal();
        News current = selectCurrentState(newsId);
        ThrowUtils.throwIf(current == null, ErrorCode.NOT_FOUND_ERROR);
        ThrowUtils.throwIf(Integer.valueOf(NewsStatus.PUBLISHED).equals(current.getStatus())
                        && isStructuredArticle(current),
                ErrorCode.PARAMS_ERROR, "已发布的 AI 稿件须先由发布人或值班人下架");
        int rows = newsMapper.deleteById(newsId);

        if (rows > 0 && jdbc != null) {
            int nextRev = (current.getCurrentRevisionNo() == null ? 0 : current.getCurrentRevisionNo()) + 1;
            String snapshotJson = loadExistingSnapshotJson(newsId, current.getCurationCandidateId());
            insertRevisionRow(
                    newsId, nextRev, "DELETE",
                    current.getStatus() == null ? NewsStatus.DRAFT : current.getStatus(),
                    nonNullString(current.getTitle()), current.getSummary(), nonNullString(current.getContent()),
                    nonNullString(current.getCoverImg()), current.getCategory(), current.getSource(),
                    current.getFeatured() == null ? 0 : current.getFeatured(),
                    current.getCurationCandidateId(), current.getMaterialRevisionId(),
                    current.getEvidenceSnapshotSha256(), snapshotJson, actor, null);
        }

        audit(newsId, actor, "DELETE", current.getStatus(), null,
                Map.of("deleted", true));
        if (rows > 0) {
            bumpCacheEpochIfConfigured();
        }
        return rows > 0;
    }

    /**
     * 批量软删除：逐条执行，部分失败如实回执；整个批次共用一个事务与提交后单次缓存失效。
     */
    @Transactional
    public BatchResultVO softDeleteBatch(List<Long> newsIds, User actor) {
        List<Long> targets = normalizeIds(newsIds);
        List<String> failedIds = new ArrayList<>();
        List<String> reasons = new ArrayList<>();
        int succeeded = 0;
        for (Long id : targets) {
            try {
                softDelete(id, actor);
                succeeded++;
            } catch (BusinessException e) {
                failedIds.add(String.valueOf(id));
                reasons.add(id + "：" + e.getMessage());
            }
        }
        String message = reasons.isEmpty()
                ? "已删除 " + succeeded + " 篇资讯"
                : String.join("；", reasons);
        return new BatchResultVO(targets.size(), succeeded, failedIds, message);
    }

    /**
     * 批量改发布状态：逐条经过服务层状态迁移表与发布门禁校验，非法迁移或未达门禁条目的写入不执行。
     */
    @Transactional
    public BatchResultVO changeStatusBatch(List<Long> newsIds, Integer status, String note, User actor) {
        return changeStatusBatch(newsIds, status, note, actor, null);
    }

    @Transactional
    public BatchResultVO changeStatusBatch(List<Long> newsIds, Integer status, String note, User actor,
                                          Map<Long, Integer> reviewedRevisions) {
        ThrowUtils.throwIf(!NewsStatus.isValid(status), ErrorCode.PARAMS_ERROR,
                "非法目标状态: " + NewsStatus.label(status));
        List<Long> targets = normalizeIds(newsIds);
        List<String> failedIds = new ArrayList<>();
        List<String> reasons = new ArrayList<>();
        int succeeded = 0;
        for (Long id : targets) {
            try {
                News patch = new News();
                patch.setId(id);
                patch.setStatus(status);
                Integer reviewedRevisionNo = reviewedRevisions == null ? null : reviewedRevisions.get(id);
                Long applied = applyEdit(patch, actor, note, reviewedRevisionNo);
                if (applied == null) {
                    failedIds.add(String.valueOf(id));
                    reasons.add(id + "：状态未变更");
                    continue;
                }
                succeeded++;
            } catch (BusinessException e) {
                failedIds.add(String.valueOf(id));
                reasons.add(id + "：" + e.getMessage());
            }
        }
        String message = reasons.isEmpty()
                ? "已更新 " + succeeded + " 篇资讯的状态"
                : String.join("；", reasons);
        return new BatchResultVO(targets.size(), succeeded, failedIds, message);
    }

    /** 查询文章按修订号升序排列的不可变修订历史。 */
    public List<NewsRevisionVO> listRevisions(Long newsId) {
        if (newsId == null || newsId <= 0 || jdbc == null) {
            return List.of();
        }
        return jdbc.query("""
                SELECT id, newsId, revisionNo, action, status, title, summary, content,
                       coverImg, category, source, featured, curationCandidateId,
                       materialRevisionId, evidenceSnapshotSha256, evidenceSnapshotJson,
                       contentSha256, actorId, actorRole, reviewNote, createdAt
                FROM t_news_revision
                WHERE newsId = ?
                ORDER BY revisionNo ASC
                """, (rs, rowNum) -> mapRevisionRow(rs), newsId);
    }

    private CandidateRow enforcePublishGateOnEdit(News current,
                                                  Integer from,
                                                  Integer to,
                                                  int effectiveStatus,
                                                  String effectiveTitle,
                                                  String effectiveSummary,
                                                  String effectiveContent,
                                                  String note,
                                                  User actor) {
        if (effectiveStatus != NewsStatus.PUBLISHED) {
            return null;
        }
        boolean hasAnyEvidence = current.getCurationCandidateId() != null
                || current.getMaterialRevisionId() != null
                || current.getEvidenceSnapshotSha256() != null;

        CandidateRow boundCandidate = null;
        if (hasAnyEvidence && jdbc != null && current.getCurationCandidateId() != null) {
            boundCandidate = lockAndVerifyCandidate(current.getCurationCandidateId(), true);
            verifyBindingMatchesCandidate(current, boundCandidate);
            if (!Integer.valueOf(NewsStatus.PUBLISHED).equals(from) && boundCandidate.contentType != null) {
                ThrowUtils.throwIf(!curationProperties.getPublicationSources().contains(boundCandidate.source)
                                || ("TRIAL_WATCH".equals(boundCandidate.contentType)
                                && !curationProperties.isTrialWatchEnabled()),
                        ErrorCode.PARAMS_ERROR, "信源或试验观察体裁尚未通过发布放行");
            }
        } else if (hasAnyEvidence) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "资讯证据绑定字段不完整，禁止发布");
        }

        ThrowUtils.throwIf(effectiveTitle != null && effectiveTitle.isBlank(),
                ErrorCode.PARAMS_ERROR, "已发布资讯标题不能为空");
        ThrowUtils.throwIf(effectiveContent != null && effectiveContent.isBlank(),
                ErrorCode.PARAMS_ERROR, "已发布资讯正文不能为空");
        validateClinicalAndInjectionSafety(effectiveTitle, effectiveSummary, effectiveContent);
        if (boundCandidate != null && "clinicaltrials-gov".equals(boundCandidate.source)) {
            String bodyText = effectiveContent == null ? null : HTML_BODY_BREAK.matcher(effectiveContent).replaceAll(" ");
            ThrowUtils.throwIf(NewsEvidenceVerifier.findUnsupportedTrialOutcome(
                            effectiveTitle, effectiveSummary, effectiveContent, normalizeBodyForSafetyCheck(effectiveContent),
                            normalizeBodyForSafetyCheck(bodyText)).isPresent(),
                    ErrorCode.PARAMS_ERROR, "试验登记快照缺少支持疗效或审批论断的结果证据");
        }

        if (!hasAnyEvidence) {
            return null;
        }

        ThrowUtils.throwIf(current.getCurationCandidateId() == null
                        || current.getMaterialRevisionId() == null
                        || isBlank(current.getEvidenceSnapshotSha256()),
                ErrorCode.PARAMS_ERROR, "资讯证据绑定字段不完整，禁止发布");
        ThrowUtils.throwIf(isBlank(effectiveTitle) || isBlank(effectiveContent),
                ErrorCode.PARAMS_ERROR, "证据绑定资讯发布前须具备完整标题与正文");
        ThrowUtils.throwIf(actor == null || actor.getId() == null,
                ErrorCode.NO_AUTH_ERROR, "发布需要已认证的审核操作人");

        if ("CURATED_NEEDS_REVIEW".equals(boundCandidate.status)) {
            boolean editingAlreadyPublished = (from != null && from == NewsStatus.PUBLISHED)
                    && (to == null || to == NewsStatus.PUBLISHED);
            if (editingAlreadyPublished) {
                boolean hasReviewNote = !isBlank(note) || !isBlank(current.getReviewNote());
                ThrowUtils.throwIf(!hasReviewNote, ErrorCode.PARAMS_ERROR,
                        "待复核候选必须填写人工审核意见后方可发布");
            } else {
                boolean cameFromApprovedReviewPath = (from != null && from == NewsStatus.PENDING_REVIEW)
                        || (from != null && from == NewsStatus.OFFLINE && current.getReviewedById() != null);
                ThrowUtils.throwIf(!cameFromApprovedReviewPath || isBlank(note),
                        ErrorCode.PARAMS_ERROR,
                        "待复核候选必须经待审核流转并填写人工审核意见后方可发布");
            }
        }
        return boundCandidate;
    }

    private boolean isStructuredArticle(News current) {
        return jdbc != null && current.getCurationCandidateId() != null
                && Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM t_news_curation_candidate
                    WHERE id = ? AND contentType IS NOT NULL)
                """, Boolean.class, current.getCurationCandidateId()));
    }

    private void enforceStructuredEditorialWorkflow(News current, News patch, User actor, String note,
                                                     Integer reviewedRevisionNo) {
        int from = current.getStatus();
        Integer to = patch.getStatus();
        Long operator = actor == null ? null : actor.getId();
        boolean contentChanged = fieldChanged(patch.getTitle(), current.getTitle())
                || fieldChanged(patch.getSummary(), current.getSummary())
                || fieldChanged(patch.getContent(), current.getContent())
                || fieldChanged(patch.getCategory(), current.getCategory())
                || fieldChanged(patch.getSource(), current.getSource());
        if (from == NewsStatus.PUBLISHED) {
            if (to != null && to != NewsStatus.PUBLISHED) {
                ThrowUtils.throwIf(to != NewsStatus.OFFLINE || isBlank(note), ErrorCode.PARAMS_ERROR,
                        "撤回已公开的 AI 稿件须填写下架原因");
                ThrowUtils.throwIf(operator == null || (!operator.equals(current.getReviewedById())
                                && !curationProperties.getOnDutyIds().contains(operator)),
                        ErrorCode.NO_AUTH_ERROR, "只有发布人或值班人可以撤回 AI 稿件");
            }
            ThrowUtils.throwIf(contentChanged, ErrorCode.PARAMS_ERROR, "请先下架，再编辑并重新提交审核");
            return;
        }
        if (Integer.valueOf(NewsStatus.PUBLISHED).equals(to)) {
            ThrowUtils.throwIf(from != NewsStatus.PENDING_REVIEW || current.getSubmittedById() == null
                            || contentChanged || isBlank(note),
                    ErrorCode.PARAMS_ERROR, "AI 稿件须先提交审核，发布时须核对已提交版本并填写审核意见");
            ThrowUtils.throwIf(operator == null || operator.equals(current.getSubmittedById())
                            || !curationProperties.getReviewerIds().contains(operator),
                    ErrorCode.NO_AUTH_ERROR, "AI 稿件须由采编人之外的专业审发人发布");
            ThrowUtils.throwIf(reviewedRevisionNo == null || !reviewedRevisionNo.equals(current.getCurrentRevisionNo()),
                    ErrorCode.PARAMS_ERROR, "送审稿件版本已变化或未提供，请刷新并核对当前版本后重新审发");
            ThrowUtils.throwIf(fieldChanged(patch.getCoverImg(), current.getCoverImg())
                            || (patch.getFeatured() != null && !Objects.equals(patch.getFeatured(), current.getFeatured())),
                    ErrorCode.PARAMS_ERROR, "请核对已送审版本，发布时不能同时修改封面或精选状态");
        } else if (from == NewsStatus.PENDING_REVIEW && contentChanged) {
            ThrowUtils.throwIf(to == null || (to != NewsStatus.DRAFT && to != NewsStatus.PENDING_REVIEW),
                    ErrorCode.PARAMS_ERROR, "改动待审核稿件后须重新提交审核");
        }
    }

    private static boolean fieldChanged(String patchValue, String currentValue) {
        return patchValue != null && !Objects.equals(patchValue, currentValue);
    }

    private void rejectEvidenceBindingMutation(News patch, News current) {
        if (patch.getCurationCandidateId() != null
                && !Objects.equals(patch.getCurationCandidateId(), current.getCurationCandidateId())) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "已创建资讯不允许修改或追加精选候选绑定");
        }
        if (patch.getMaterialRevisionId() != null
                && !Objects.equals(patch.getMaterialRevisionId(), current.getMaterialRevisionId())) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "已创建资讯不允许修改原始资料修订绑定");
        }
        if (patch.getEvidenceSnapshotSha256() != null
                && !Objects.equals(patch.getEvidenceSnapshotSha256(), current.getEvidenceSnapshotSha256())) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "已创建资讯不允许修改证据快照摘要");
        }
    }

    private CandidateRow lockAndVerifyCandidate(long candidateId, boolean forPublish) {
        List<CandidateRow> rows = jdbc.query("""
                SELECT id, materialId, materialRevisionId, source, sourceRecordId, contentDigest,
                       policyVersion, callId, status, decision, evidenceTier, relevanceScore,
                       suggestedTitle, suggestedSummary, category, limitationsJson, claimsJson,
                       violationsJson, evidenceSnapshotJson, evidenceSnapshotSha256, evidenceVerificationSha256,
                       contentType, draftTemplateVersion, structuredContentJson, researchValueScore
                FROM t_news_curation_candidate
                WHERE id = ?
                FOR UPDATE
                """, (rs, rowNum) -> mapCandidateRow(rs), candidateId);
        if (rows.isEmpty()) {
            throw new BusinessException(ErrorCode.NOT_FOUND_ERROR, "绑定的精选候选不存在: " + candidateId);
        }
        CandidateRow candidate = rows.getFirst();

        ThrowUtils.throwIf(NewsEvidenceWithdrawalGate.retracted(jdbc, candidate.materialId),
                ErrorCode.PARAMS_ERROR, "原研究已确认撤稿");
        ThrowUtils.throwIf(NewsEvidenceWithdrawalGate.isNotice(jdbc, candidate.materialRevisionId),
                ErrorCode.PARAMS_ERROR, "撤稿或关注声明不可作为研究稿件发布");
        ThrowUtils.throwIf(NewsEvidenceWithdrawalGate.hasUnreviewedConcern(jdbc, candidate.materialId,
                        candidate.materialRevisionId),
                ErrorCode.PARAMS_ERROR, "原研究有待核实的完整性信号");
        ThrowUtils.throwIf(candidate.contentType != null
                        && !NewsEvidenceVerifier.meetsEditorialRelevance(candidate.relevanceScore),
                ErrorCode.PARAMS_ERROR, "候选未达到眼科选题相关性门槛");
        if (!"CURATED_ACCEPTED".equals(candidate.status) && !"CURATED_NEEDS_REVIEW".equals(candidate.status)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR,
                    (forPublish ? "候选未通过证据门禁或尚待对账，禁止发布: " : "候选状态不允许建稿: ") + candidate.status);
        }
        if (!readJsonList(candidate.violationsJson, VIOLATION_LIST_TYPE).isEmpty()) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "候选包含证据违规记录，禁止使用");
        }
        if (isBlank(candidate.evidenceSnapshotJson) || isBlank(candidate.evidenceSnapshotSha256)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "候选缺少冻结证据快照");
        }
        String computedSha = Sha256.hexUtf8(candidate.evidenceSnapshotJson);
        if (!computedSha.equals(candidate.evidenceSnapshotSha256)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "冻结证据快照 SHA-256 校验失败，内容可能被篡改");
        }
        verifySnapshotIdentity(candidate);

        Integer matchingRevision = jdbc.queryForObject("""
                SELECT COUNT(*) FROM t_news_material_revision
                WHERE id = ? AND materialId = ? AND source = ? AND sourceRecordId = ? AND contentDigest = ?
                """, Integer.class, candidate.materialRevisionId, candidate.materialId, candidate.source,
                candidate.sourceRecordId, candidate.contentDigest);
        if (!Integer.valueOf(1).equals(matchingRevision)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "绑定的原始资料修订不存在或摘要不匹配");
        }

        if (isBlank(candidate.callId)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "候选缺少有效模型调用回执");
        }
        List<Map<String, Object>> receipts = jdbc.queryForList("""
                SELECT state, logicalCallSha256, callIdentityJson, frozenResponseJson, responseSha256
                FROM t_news_model_call_receipt
                WHERE callId = ? AND materialRevisionId = ? AND policyVersion = ?
                """, candidate.callId, candidate.materialRevisionId, candidate.policyVersion);
        if (receipts.size() != 1 || !"SUCCEEDED".equals(receipts.getFirst().get("state"))) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "模型调用回执未成功或与候选证据不匹配");
        }
        Map<String, Object> receipt = receipts.getFirst();
        if (receipt.get("logicalCallSha256") != null) {
            verifyStagedReceipt(candidate, receipt);
        }

        return candidate;
    }

    /**
     * WP-08B.2：B1 staged 回执（带逻辑调用身份与冻结响应）可以绑定候选，但只在以下条件下：
     * 身份属于 production 命名空间的联合精选阶段、候选绑定的证据核验摘要与该调用冻结的完全一致，
     * 且该核验此刻仍然有效。任一条件不满足都拒绝建稿——撤回核验会立刻让已冻结的调用不可用。
     */
    private void verifyStagedReceipt(CandidateRow candidate, Map<String, Object> receipt) {
        if (isBlank(Objects.toString(receipt.get("callIdentityJson"), ""))
                || isBlank(Objects.toString(receipt.get("frozenResponseJson"), ""))
                || isBlank(Objects.toString(receipt.get("responseSha256"), ""))) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "模型调用回执缺少冻结身份或冻结响应");
        }
        JsonNode identity;
        try {
            identity = protocolMapper.readTree(Objects.toString(receipt.get("callIdentityJson")));
        } catch (JsonProcessingException ex) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "模型调用回执身份无法解析");
        }
        if (!"production".equals(identity.path("namespace").asText())
                || !"JOINT".equals(identity.path("stage").asText())) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "实验命名空间或非联合精选阶段的模型结果不得转为候选");
        }
        if (identity.path("materialRevisionId").asLong() != candidate.materialRevisionId) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "模型调用回执与候选资料修订不一致");
        }
        String frozenOverlay = identity.path("evidenceOverlaySha256").asText("");
        if (isBlank(candidate.evidenceVerificationSha256)
                || !candidate.evidenceVerificationSha256.equals(frozenOverlay)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "候选未绑定本次调用冻结的证据核验结果");
        }
        // Lock the active verification rows for the rest of this transaction: a revocation racing this
        // publish either commits first (mismatch refuses the draft) or waits for the commit.
        String activeOverlay = new NewsEvidenceLedgerStore(jdbc)
                .overlayForUpdate(candidate.materialRevisionId).sha256();
        if (!activeOverlay.equals(frozenOverlay)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "证据核验已撤回或变更，需重新核验后才能建稿");
        }
    }

    private void verifySnapshotIdentity(CandidateRow candidate) {
        JsonNode snapshot;
        try {
            snapshot = protocolMapper.readTree(candidate.evidenceSnapshotJson);
        } catch (JsonProcessingException ex) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "无法读取冻结证据快照");
        }
        if (snapshot == null || !snapshot.isObject()
                || !snapshot.path("materialId").isIntegralNumber()
                || !snapshot.path("materialId").canConvertToLong()
                || snapshot.path("materialId").longValue() != candidate.materialId
                || !snapshot.path("materialRevisionId").isIntegralNumber()
                || !snapshot.path("materialRevisionId").canConvertToLong()
                || snapshot.path("materialRevisionId").longValue() != candidate.materialRevisionId
                || !Objects.equals(snapshot.path("source").textValue(), candidate.source)
                || !Objects.equals(snapshot.path("sourceRecordId").textValue(), candidate.sourceRecordId)
                || !Objects.equals(snapshot.path("contentDigest").textValue(), candidate.contentDigest)
                || !Objects.equals(snapshot.path("evidenceTier").textValue(), candidate.evidenceTier)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "冻结证据快照与候选身份不一致");
        }
    }

    private void verifyBindingMatchesCandidate(News current, CandidateRow candidate) {
        if (!Objects.equals(current.getCurationCandidateId(), candidate.id)
                || !Objects.equals(current.getMaterialRevisionId(), candidate.materialRevisionId)
                || !Objects.equals(current.getEvidenceSnapshotSha256(), candidate.evidenceSnapshotSha256)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "资讯行与候选证据快照绑定不一致，禁止发布");
        }
    }

    private void ensureNoActiveNewsForCandidate(long candidateId) {
        Integer existing = jdbc.queryForObject(
                "SELECT COUNT(*) FROM t_news WHERE curationCandidateId = ? AND isDelete = 0",
                Integer.class, candidateId);
        ThrowUtils.throwIf(existing != null && existing > 0,
                ErrorCode.PARAMS_ERROR, "该精选候选已关联活跃资讯，请勿重复生成");
    }

    private static void validateClinicalAndInjectionSafety(String title, String summary, String content) {
        String separatedBody = content == null ? null : HTML_BODY_BREAK.matcher(content).replaceAll(" ");
        for (String fieldText : new String[]{title, summary, content,
                normalizeBodyForSafetyCheck(content), normalizeBodyForSafetyCheck(separatedBody)}) {
            NewsEvidenceVerifier.findProhibitedClinicalMarker(fieldText).ifPresent(marker -> {
                throw new BusinessException(ErrorCode.PARAMS_ERROR,
                        "发布内容触及医学安全边界，包含禁用表述: " + marker);
            });
            NewsEvidenceVerifier.findPromptInjectionMarker(fieldText).ifPresent(marker -> {
                throw new BusinessException(ErrorCode.PARAMS_ERROR,
                        "发布内容包含疑似提示词注入指令: " + marker);
            });
        }
    }

    private static String normalizeBodyForSafetyCheck(String content) {
        return content == null ? null : HtmlUtil.unescape(HtmlUtil.cleanHtmlTag(content))
                .replaceAll("[\\[\\]*_`~\\\\]", "")
                .replaceAll("[\\s\\u00A0]+", " ");
    }

    private News selectCurrentState(Long newsId) {
        if (jdbc == null) {
            return newsMapper.selectOne(new QueryWrapper<News>()
                    .select("status")
                    .eq("id", newsId));
        }
        List<News> rows = jdbc.query("""
                SELECT id, status, title, summary, content, coverImg, category, source,
                       featured, reviewNote, submittedById, reviewedById, curationCandidateId,
                       materialRevisionId, evidenceSnapshotSha256, currentRevisionNo, publishedRevisionNo
                FROM t_news
                WHERE id = ? AND isDelete = 0
                FOR UPDATE
                """, (rs, rowNum) -> {
            News n = new News();
            n.setId(rs.getLong("id"));
            n.setStatus(getOptionalInt(rs, "status"));
            n.setTitle(rs.getString("title"));
            n.setSummary(rs.getString("summary"));
            n.setContent(rs.getString("content"));
            n.setCoverImg(rs.getString("coverImg"));
            n.setCategory(rs.getString("category"));
            n.setSource(rs.getString("source"));
            n.setFeatured(getOptionalInt(rs, "featured"));
            n.setReviewNote(rs.getString("reviewNote"));
            n.setSubmittedById(getOptionalLong(rs, "submittedById"));
            n.setReviewedById(getOptionalLong(rs, "reviewedById"));
            n.setCurationCandidateId(getOptionalLong(rs, "curationCandidateId"));
            n.setMaterialRevisionId(getOptionalLong(rs, "materialRevisionId"));
            n.setEvidenceSnapshotSha256(rs.getString("evidenceSnapshotSha256"));
            n.setCurrentRevisionNo(getOptionalInt(rs, "currentRevisionNo"));
            n.setPublishedRevisionNo(getOptionalInt(rs, "publishedRevisionNo"));
            return n;
        }, newsId);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private String loadExistingSnapshotJson(Long newsId, Long candidateId) {
        List<String> prev = jdbc.query("""
                SELECT evidenceSnapshotJson
                FROM t_news_revision
                WHERE newsId = ? AND evidenceSnapshotJson IS NOT NULL
                ORDER BY revisionNo DESC
                LIMIT 1
                """, (rs, rowNum) -> rs.getString(1), newsId);
        if (!prev.isEmpty() && !isBlank(prev.getFirst())) {
            return prev.getFirst();
        }
        if (candidateId != null) {
            List<String> fromCandidate = jdbc.query(
                    "SELECT evidenceSnapshotJson FROM t_news_curation_candidate WHERE id = ?",
                    (rs, rowNum) -> rs.getString(1),
                    candidateId);
            if (!fromCandidate.isEmpty()) {
                return fromCandidate.getFirst();
            }
        }
        return null;
    }

    private void insertRevisionRow(Long newsId,
                                   int revisionNo,
                                   String action,
                                   int status,
                                   String title,
                                   String summary,
                                   String content,
                                   String coverImg,
                                   String category,
                                   String source,
                                   int featured,
                                   Long curationCandidateId,
                                   Long materialRevisionId,
                                   String evidenceSnapshotSha256,
                                   String evidenceSnapshotJson,
                                   User actor,
                                   String reviewNote) {
        String contentSha256 = Sha256.hex(
                JsonUtils.toJson(List.of(
                        nonNullString(title),
                        nonNullString(summary),
                        nonNullString(content),
                        nonNullString(coverImg),
                        nonNullString(category),
                        nonNullString(source),
                        featured
                )).getBytes(StandardCharsets.UTF_8));
        jdbc.update("""
                INSERT INTO t_news_revision
                    (newsId, revisionNo, action, status, title, summary, content, coverImg,
                     category, source, featured, curationCandidateId, materialRevisionId,
                     evidenceSnapshotSha256, evidenceSnapshotJson, contentSha256,
                     actorId, actorRole, reviewNote)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                newsId,
                revisionNo,
                action,
                status,
                truncate(nonNullString(title), 255),
                truncate(summary, 512),
                nonNullString(content),
                truncate(nonNullString(coverImg), 512),
                truncate(category, 32),
                truncate(source, 255),
                featured,
                curationCandidateId,
                materialRevisionId,
                evidenceSnapshotSha256,
                evidenceSnapshotJson,
                contentSha256,
                actorId(actor),
                actor == null ? null : truncate(actor.getUserRole(), 24),
                truncate(reviewNote, 512));
    }

    private void bumpCacheEpochIfConfigured() {
        if (newsListCacheService != null) {
            newsListCacheService.bumpEpochInTransaction();
        }
    }

    private void lockEvidenceWithdrawal() {
        if (jdbc != null) {
            NewsEvidenceWithdrawalGate.lock(jdbc);
        }
    }

    /** Called in the collection/evidence transaction after a confirmed official signal. */
    @Transactional
    public void withdrawRetractedStudy(long materialId, String evidenceUrl, String reportedBy) {
        lockEvidenceWithdrawal();
        // A PubMed citation and its Europe PMC copy are the same study when their PMID or DOI matches.
        jdbc.update("""
                INSERT INTO t_news_material_retraction (materialId, evidenceUrl, reportedBy)
                SELECT DISTINCT matched.materialId, ?, ?
                FROM t_news_material_revision origin
                  JOIN t_news_material_revision matched
                    ON matched.materialId = origin.materialId
                      OR (origin.pmid IS NOT NULL AND matched.pmid = origin.pmid)
                      OR (origin.doi IS NOT NULL AND lower(matched.doi) = lower(origin.doi))
                WHERE origin.materialId = ?
                ON CONFLICT (materialId) DO NOTHING
                """, evidenceUrl, reportedBy, materialId);
        withdrawConfirmedRetractions();
    }

    /** The target is the original study's PMID, not the PMID of the PubMed notice. */
    @Transactional
    public void withdrawRetractionNotice(List<String> targetPmids, String evidenceUrl) {
        lockEvidenceWithdrawal();
        jdbc.batchUpdate("""
                INSERT INTO t_news_retraction_notice_target (targetPmid, evidenceUrl)
                VALUES (?, ?) ON CONFLICT (targetPmid) DO NOTHING
                """, targetPmids.stream().map(pmid -> new Object[]{pmid, evidenceUrl}).toList());
        withdrawConfirmedRetractions();
    }

    @Transactional
    public void withdrawConfirmedRetractions() {
        lockEvidenceWithdrawal();
        List<Long> articles = jdbc.queryForList("""
                SELECT n.id FROM t_news n
                  JOIN t_news_curation_candidate c ON c.id = n.curationCandidateId
                WHERE n.status = ? AND n.isDelete = 0
                  AND EXISTS (SELECT 1 FROM v_news_retracted_material r WHERE r.materialId = c.materialId)
                ORDER BY n.id
                """, Long.class, NewsStatus.PUBLISHED);
        for (long article : articles) {
            withdrawInvalidArticle(article, "原研究撤稿已确认");
        }
    }

    @Transactional
    public void withdrawRevokedEvidence(NewsEvidenceLedger.Verification verification) {
        lockEvidenceWithdrawal();
        List<Long> articles = jdbc.queryForList("""
                SELECT n.id FROM t_news n
                  JOIN t_news_curation_candidate c ON c.id = n.curationCandidateId
                WHERE n.status = ? AND n.isDelete = 0 AND c.materialRevisionId = ?
                  AND CASE c.contentType
                      WHEN 'RESEARCH_INSIGHT' THEN ? IN ('CONTENT_SCOPE', 'PEER_REVIEW', 'INTEGRITY', 'STUDY_DESIGN', 'LICENSE')
                      WHEN 'RESEARCH_RADAR' THEN ? IN ('LICENSE', 'INTEGRITY')
                      WHEN 'TRIAL_WATCH' THEN ? IN ('STUDY_DESIGN', 'INTEGRITY')
                      ELSE false END
                  AND EXISTS (SELECT 1 FROM jsonb_array_elements(c.evidenceVerificationJson) AS a
                              WHERE a ->> 'attribute' = ? AND (a ->> 'verifiedAt')::timestamptz = ?)
                ORDER BY n.id
                """, Long.class, NewsStatus.PUBLISHED, verification.materialRevisionId(),
                verification.attribute().name(), verification.attribute().name(),
                verification.attribute().name(), verification.attribute().name(),
                Timestamp.from(verification.verifiedAt()));
        for (long article : articles) {
            withdrawInvalidArticle(article, "已绑定的必要证据核验被正式撤销");
        }
    }

    public void alertEvidenceConcern(long revisionId) {
        notifyNewsDuty(NotificationType.NEWS_EVIDENCE_CONCERN, Long.toString(revisionId));
    }

    public void alertSourceUnavailable(String source) {
        notifyNewsDuty(NotificationType.NEWS_SOURCE_UNAVAILABLE, source);
    }

    private void withdrawInvalidArticle(long newsId, String reason) {
        News current = selectCurrentState(newsId);
        if (current == null || !Integer.valueOf(NewsStatus.PUBLISHED).equals(current.getStatus())) {
            return;
        }
        User system = new User();
        system.setUserRole("system");
        int revision = current.getCurrentRevisionNo() == null ? 1 : current.getCurrentRevisionNo() + 1;
        News patch = new News();
        patch.setId(newsId);
        patch.setStatus(NewsStatus.OFFLINE);
        patch.setEditTime(new Date());
        patch.setOfflineReason(reason);
        patch.setCurrentRevisionNo(revision);
        ThrowUtils.throwIf(newsMapper.updateById(patch) != 1, ErrorCode.OPERATION_ERROR);
        insertRevisionRow(newsId, revision, "EVIDENCE_WITHDRAWAL", NewsStatus.OFFLINE,
                current.getTitle(), current.getSummary(), current.getContent(), current.getCoverImg(),
                current.getCategory(), current.getSource(), current.getFeatured() == null ? 0 : current.getFeatured(),
                current.getCurationCandidateId(), current.getMaterialRevisionId(), current.getEvidenceSnapshotSha256(),
                loadExistingSnapshotJson(newsId, current.getCurationCandidateId()), system, reason);
        audit(newsId, system, "EVIDENCE_WITHDRAWAL", NewsStatus.PUBLISHED, NewsStatus.OFFLINE, Map.of("reason", reason));
        bumpCacheEpochIfConfigured();
        notifyNewsDuty(NotificationType.NEWS_EVIDENCE_WITHDRAWN, Long.toString(newsId));
    }

    private void notifyNewsDuty(String type, String reference) {
        if (notifications != null) {
            for (Long recipient : curationProperties.getOnDutyIds()) {
                notifications.notifyAfterCommit(recipient, type, reference);
            }
        }
    }

    /**
     * WP-08B.2：{@code draftTemplateVersion=deterministic-v1} 的候选按冻结的结构化内容确定性建稿——
     * Insight / Radar / Trial Watch 各自的章节模板、中文标题与摘要都只依赖那一次付费调用冻结的 content，
     * 不额外调用模型；同一份回执任何时候算出的标题、正文与摘要都相同。该列为 NULL 的旧候选返回
     * {@code null}，继续走旧版拼接，行为不变。
     */
    private NewsEditorialDraft.Draft structuredDraft(CandidateRow c) {
        boolean launchTemplate = NewsEditorialDraft.LAUNCH_TEMPLATE_VERSION.equals(c.draftTemplateVersion);
        if (c.contentType == null) {
            return null;
        }
        ThrowUtils.throwIf((!launchTemplate && !NewsEditorialDraft.TEMPLATE_VERSION.equals(c.draftTemplateVersion))
                        || isBlank(c.structuredContentJson),
                ErrorCode.PARAMS_ERROR, "候选缺少受支持的建稿模板或结构化稿件");
        JsonNode content;
        try {
            content = protocolMapper.readTree(c.structuredContentJson);
        } catch (JsonProcessingException ex) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "候选结构化内容无法解析");
        }
        if (content == null || !content.isObject()) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "候选结构化内容缺失");
        }
        try {
            return NewsEditorialDraft.render(new NewsEditorialDraft.Input(
                    c.contentType,
                    content.path("sections"),
                    readJsonList(c.claimsJson, CLAIM_LIST_TYPE),
                    readJsonList(c.limitationsJson, STRING_LIST_TYPE),
                    c.source,
                    c.sourceRecordId,
                    extractSnapshotUrl(c.evidenceSnapshotJson),
                    extractSnapshotTitle(c.evidenceSnapshotJson),
                    c.relevanceScore,
                    c.researchValueScore,
                    c.callId,
                    c.evidenceVerificationSha256,
                    launchTemplate ? content.path("headline").asText() : null));
        } catch (IllegalArgumentException invalid) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR,
                    "候选结构化内容无法建稿: " + invalid.getMessage());
        }
    }

    private String resolveCandidateTitle(CandidateRow c) {
        if (!isBlank(c.suggestedTitle)) {
            return truncate(c.suggestedTitle.trim(), 255);
        }
        try {
            JsonNode root = protocolMapper.readTree(c.evidenceSnapshotJson);
            if (root.hasNonNull("title") && !root.get("title").asText().isBlank()) {
                return truncate(root.get("title").asText().trim(), 255);
            }
        } catch (JsonProcessingException ignored) {
            // Fall through to deterministic fallback title.
        }
        return truncate("眼科研究动态 (" + c.sourceRecordId + ")", 255);
    }

    private String resolveCandidateSummary(CandidateRow c, String fallbackContent) {
        if (!isBlank(c.suggestedSummary)) {
            return truncate(c.suggestedSummary.trim(), 512);
        }
        String collapsed = HtmlUtil.cleanHtmlTag(fallbackContent).replaceAll("\\s+", " ").trim();
        return truncate(collapsed, 512);
    }

    /**
     * 库内 {@code t_news.content} 的既有约定是富文本：编辑页保存时走 {@code renderNewsHtml}
     * 把 Markdown 转成 HTML，公开页再按 HTML 渲染。这里直接产出 HTML 并在拼接时逐段转义
     * （候选与声明文本来自模型输出，不能当可信标记），否则读者看到的是字面的「## 证据要点」。
     */
    private String buildCandidateEditorialContent(CandidateRow c) {
        StringBuilder sb = new StringBuilder();
        if (!isBlank(c.suggestedSummary)) {
            sb.append("<p>").append(HtmlUtil.escape(c.suggestedSummary.trim())).append("</p>\n");
        }
        List<NewsCurationModels.CurationClaim> claims = readJsonList(c.claimsJson, CLAIM_LIST_TYPE);
        if (!claims.isEmpty()) {
            sb.append("<h2>证据要点</h2>\n<ul>\n");
            for (NewsCurationModels.CurationClaim claim : claims) {
                sb.append("<li><strong>[").append(HtmlUtil.escape(claim.field())).append("]</strong> ")
                        .append(HtmlUtil.escape(claim.statement()))
                        .append("（原文引文：&ldquo;").append(HtmlUtil.escape(claim.quote()))
                        .append("&rdquo;）</li>\n");
            }
            sb.append("</ul>\n");
        }
        List<String> limitations = readJsonList(c.limitationsJson, STRING_LIST_TYPE);
        if (!limitations.isEmpty()) {
            sb.append("<h2>局限与边界说明</h2>\n<ul>\n");
            for (String limitation : limitations) {
                sb.append("<li>").append(HtmlUtil.escape(limitation)).append("</li>\n");
            }
            sb.append("</ul>\n");
        }
        String originUrl = extractSnapshotUrl(c.evidenceSnapshotJson);
        sb.append("<h2>原始资料索引</h2>\n<p>来源：")
                .append(HtmlUtil.escape(c.source)).append(" / ").append(HtmlUtil.escape(c.sourceRecordId));
        if (!isBlank(originUrl)) {
            sb.append("（").append(HtmlUtil.escape(originUrl)).append("）");
        }
        sb.append("</p>");
        return sb.toString().trim();
    }

    private String extractSnapshotUrl(String snapshotJson) {
        if (isBlank(snapshotJson)) {
            return null;
        }
        try {
            JsonNode root = protocolMapper.readTree(snapshotJson);
            return root.hasNonNull("url") ? root.get("url").asText() : null;
        } catch (JsonProcessingException ignored) {
            return null;
        }
    }

    private String extractSnapshotTitle(String snapshotJson) {
        if (isBlank(snapshotJson)) {
            return null;
        }
        try {
            JsonNode root = protocolMapper.readTree(snapshotJson);
            return root.hasNonNull("title") ? root.get("title").asText() : null;
        } catch (JsonProcessingException ignored) {
            return null;
        }
    }

    private <T> List<T> readJsonList(String json, TypeReference<List<T>> type) {
        if (isBlank(json)) {
            return List.of();
        }
        try {
            List<T> list = protocolMapper.readValue(json, type);
            return list == null ? List.of() : list;
        } catch (JsonProcessingException e) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "候选结构化 JSON 解析失败");
        }
    }

    private static CandidateRow mapCandidateRow(ResultSet rs) throws SQLException {
        return new CandidateRow(
                rs.getLong("id"),
                rs.getLong("materialId"),
                rs.getLong("materialRevisionId"),
                rs.getString("source"),
                rs.getString("sourceRecordId"),
                rs.getString("contentDigest"),
                rs.getString("policyVersion"),
                rs.getString("callId"),
                rs.getString("status"),
                rs.getString("decision"),
                rs.getString("evidenceTier"),
                getOptionalInt(rs, "relevanceScore"),
                rs.getString("suggestedTitle"),
                rs.getString("suggestedSummary"),
                rs.getString("category"),
                rs.getString("limitationsJson"),
                rs.getString("claimsJson"),
                rs.getString("violationsJson"),
                rs.getString("evidenceSnapshotJson"),
                rs.getString("evidenceSnapshotSha256"),
                rs.getString("evidenceVerificationSha256"),
                rs.getString("contentType"),
                rs.getString("draftTemplateVersion"),
                rs.getString("structuredContentJson"),
                getOptionalInt(rs, "researchValueScore")
        );
    }

    private static NewsRevisionVO mapRevisionRow(ResultSet rs) throws SQLException {
        NewsRevisionVO vo = new NewsRevisionVO();
        vo.setId(rs.getLong("id"));
        vo.setNewsId(rs.getLong("newsId"));
        vo.setRevisionNo(rs.getInt("revisionNo"));
        vo.setAction(rs.getString("action"));
        vo.setStatus(rs.getInt("status"));
        vo.setTitle(rs.getString("title"));
        vo.setSummary(rs.getString("summary"));
        vo.setContent(rs.getString("content"));
        vo.setCoverImage(rs.getString("coverImg"));
        vo.setCategory(rs.getString("category"));
        vo.setSource(rs.getString("source"));
        vo.setFeatured(rs.getInt("featured"));
        vo.setCurationCandidateId(getOptionalLong(rs, "curationCandidateId"));
        vo.setMaterialRevisionId(getOptionalLong(rs, "materialRevisionId"));
        vo.setEvidenceSnapshotSha256(rs.getString("evidenceSnapshotSha256"));
        vo.setEvidenceSnapshotJson(rs.getString("evidenceSnapshotJson"));
        vo.setContentSha256(rs.getString("contentSha256"));
        vo.setActorId(getOptionalLong(rs, "actorId"));
        vo.setActorRole(rs.getString("actorRole"));
        vo.setReviewNote(rs.getString("reviewNote"));
        Timestamp createdAt = rs.getTimestamp("createdAt");
        vo.setCreatedAt(createdAt == null ? null : new Date(createdAt.getTime()));
        return vo;
    }

    private static Integer getOptionalInt(ResultSet rs, String col) throws SQLException {
        Object val = rs.getObject(col);
        if (val == null) {
            return null;
        }
        if (val instanceof Boolean b) {
            return b ? 1 : 0;
        }
        return ((Number) val).intValue();
    }

    private static Long getOptionalLong(ResultSet rs, String col) throws SQLException {
        Object val = rs.getObject(col);
        if (val == null) {
            return null;
        }
        if (val instanceof Boolean b) {
            return b ? 1L : 0L;
        }
        return ((Number) val).longValue();
    }

    /** id 列表去重 + 去空。 */
    private List<Long> normalizeIds(List<Long> ids) {
        if (ids == null || ids.isEmpty()) {
            return List.of();
        }
        Set<Long> unique = new LinkedHashSet<>();
        for (Long id : ids) {
            if (id != null && id > 0) {
                unique.add(id);
            }
        }
        return new ArrayList<>(unique);
    }

    /** 合法迁移表：DRAFT→PUBLISHED 是人工编辑兼容通道，受发布门禁约束。 */
    /**
     * 正文表的列宽校验（与 {@code t_news} 的 DDL 对齐）。
     *
     * <p>不可变修订行本来就会按同样宽度截断（{@code insertRevisionRow}），但正文表是权威读侧：
     * 一次超长分类或审核意见会在 {@code updateById} 上撞 {@code varchar} 约束抛 500，
     * 批量迁移还会把整批连带打断。这里在写之前给出可读的 400。
     */
    private static void enforceColumnWidths(String title, String summary, String category,
                                            String source, String note) {
        ThrowUtils.throwIf(title != null && title.length() > 255,
                ErrorCode.PARAMS_ERROR, "标题过长（上限 255 字符）");
        ThrowUtils.throwIf(summary != null && summary.length() > 512,
                ErrorCode.PARAMS_ERROR, "摘要过长（上限 512 字符）");
        ThrowUtils.throwIf(category != null && category.length() > 32,
                ErrorCode.PARAMS_ERROR, "分类过长（上限 32 字符）");
        ThrowUtils.throwIf(source != null && source.length() > 255,
                ErrorCode.PARAMS_ERROR, "来源过长（上限 255 字符）");
        ThrowUtils.throwIf(note != null && note.length() > 512,
                ErrorCode.PARAMS_ERROR, "审核意见 / 下架原因过长（上限 512 字符）");
    }

    private static boolean isAllowed(Integer from, Integer to) {        if (!NewsStatus.isValid(from) || !NewsStatus.isValid(to)) {
            return false;
        }
        if (from.equals(to)) {
            return true;
        }
        return ALLOWED.get(from).contains(to);
    }

    private static void stampReview(News patch, Integer from, Integer to, User actor, String note, boolean structured) {
        Date now = new Date();
        boolean publishing = NewsStatus.PUBLISHED == to && (!structured || from != NewsStatus.PUBLISHED);
        if (publishing) {
            // publishTime 是对外可见的时间：公开页按它排序与展示「发布于」，
            // 刊物预览按它分期刊。建稿时写它只为满足 NOT NULL，真正的发布时刻在这里覆盖。
            patch.setPublishTime(now);
        }
        if (NewsStatus.PENDING_REVIEW == to) {
            patch.setSubmittedById(actorId(actor));
            patch.setSubmittedAt(now);
        }
        if (publishing || (NewsStatus.OFFLINE == to && !structured)
                || (NewsStatus.DRAFT == to && from != null && NewsStatus.PENDING_REVIEW == from)) {
            patch.setReviewedById(actorId(actor));
            patch.setReviewedAt(now);
        }
        if (note != null) {
            patch.setReviewNote(note);
            if (NewsStatus.OFFLINE == to) {
                patch.setOfflineReason(note);
            }
        }
    }

    private void audit(Long newsId, User actor, String action,
                       Integer fromStatus, Integer toStatus, Object payload) {
        NewsAudit entry = new NewsAudit();
        entry.setNewsId(newsId);
        entry.setActorId(actorId(actor));
        entry.setActorRole(actor == null ? null : actor.getUserRole());
        entry.setAction(action);
        entry.setFromStatus(fromStatus == null ? null : NewsStatus.label(fromStatus));
        entry.setToStatus(toStatus == null ? null : NewsStatus.label(toStatus));
        entry.setCreatedTime(new Date());
        entry.setPayload(JsonUtils.toJson(payload));
        newsAuditMapper.insert(entry);
    }

    private static Long actorId(User actor) {
        return actor == null ? null : actor.getId();
    }

    private static String actionFor(Integer from, Integer to) {
        return switch (to) {
            case NewsStatus.PENDING_REVIEW -> "SUBMIT_REVIEW";
            case NewsStatus.PUBLISHED -> "PUBLISH";
            case NewsStatus.OFFLINE -> "OFFLINE";
            case NewsStatus.DRAFT ->
                    from != null && NewsStatus.PENDING_REVIEW == from ? "REJECT" : "EDIT";
            default -> "EDIT";
        };
    }

    /** 字段级 diff 摘要：只记「哪些字段被改」，不复制富文本正文全文。 */
    private static List<String> changedFields(News patch, String note) {
        List<String> changed = new ArrayList<>();
        if (patch.getTitle() != null) changed.add("title");
        if (patch.getContent() != null) changed.add("content");
        if (patch.getSummary() != null) changed.add("summary");
        if (patch.getCoverImg() != null) changed.add("coverImg");
        if (patch.getStatus() != null) changed.add("status");
        if (patch.getCategory() != null) changed.add("category");
        if (patch.getSource() != null) changed.add("source");
        if (patch.getFeatured() != null) changed.add("featured");
        if (patch.getCurationCandidateId() != null) changed.add("curationCandidateId");
        if (note != null) changed.add("note");
        return changed;
    }

    private static boolean isBlank(String text) {
        return text == null || text.isBlank();
    }

    private static String nonNullString(String text) {
        return text == null ? "" : text;
    }

    private static String firstNonNull(String preferred, String fallback) {
        return preferred != null ? preferred : fallback;
    }

    private static String truncate(String value, int maxLen) {
        if (value == null) {
            return null;
        }
        return value.length() <= maxLen ? value : value.substring(0, maxLen);
    }

    private record CandidateRow(
            long id,
            long materialId,
            long materialRevisionId,
            String source,
            String sourceRecordId,
            String contentDigest,
            String policyVersion,
            String callId,
            String status,
            String decision,
            String evidenceTier,
            Integer relevanceScore,
            String suggestedTitle,
            String suggestedSummary,
            String category,
            String limitationsJson,
            String claimsJson,
            String violationsJson,
            String evidenceSnapshotJson,
            String evidenceSnapshotSha256,
            String evidenceVerificationSha256,
            String contentType,
            String draftTemplateVersion,
            String structuredContentJson,
            Integer researchValueScore
    ) {
    }
}
