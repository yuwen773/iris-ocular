import "@/styles/report.css"

import { useMemo, useState } from "react"
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  CircleAlert,
  ClipboardCheck,
  FileText,
  Image as ImageIcon,
  LockKeyhole,
  Printer,
  ScanEye,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react"
import { Link, Navigate, useParams } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { Button } from "glisse"

import { ClassScale } from "@/components/ClassScale"
import { DisclaimerBar } from "@/components/DisclaimerBar"
import { FaultPanel } from "@/components/FaultPanel"
import { RiskTag } from "@/components/RiskTag"
import { Dialog } from "@/components/ui/dialog"
import {
  archivalLabel,
  authorizationLabel,
  abstainReasonLabel,
  authorizationRestrictedLabel,
  canonicalClassName,
  classCode,
  confidenceBand,
  confidencePercent,
  draftReviewLabel,
  formatTimestamp,
  humanReviewState,
  isUrgentAdvice,
  normalizeConfidence,
  probabilityReading,
  rankClasses,
  recommendationLines,
  recordSourceLabel,
  recordNo,
  reviewerRoleLabel,
  severityLabel,
  severityRisk,
  shortHash,
  TRIAGE_FALLBACK,
} from "@/lib/domain"
import { describeError, getMyDiagnosis } from "@/lib/api"
import { queryKeys } from "@/lib/queryKeys"
import { useSession } from "@/lib/session"

// 质量门只说结论，不把一个没有刻度的分数摆给患者（「通过 · 87」读不出 87 是什么）。
function qualityLabel(state?: string | null) {
  if (state === "PASSED") return "通过"
  if (state === "FAILED") return "未通过"
  if (state === "NOT_EVALUATED") return "未评估"
  return "未记录"
}

function oodLabel(state?: string | null) {
  if (state === "IN_DISTRIBUTION") return "分布内"
  if (state === "OUT_OF_DISTRIBUTION") return "分布外"
  if (state === "NOT_EVALUATED") return "未评估"
  return state || "未记录"
}

/** OOD 检测器当前有意停用：未评估时返回的 0.0 是占位值，不能当读数上屏。 */
function oodEvaluated(state?: string | null) {
  return state === "IN_DISTRIBUTION" || state === "OUT_OF_DISTRIBUTION"
}

/** 没有可回放 URL 时，按真实归档状态解释原因，不能一律说「未归档」。 */
function archiveMissingCopy(state?: string | null) {
  if (state === "ARCHIVED_NOT_PUBLIC") {
    return {
      title: "影像已归档 · 按隐私策略不公开",
      body: "报告结论仍可核验；如需查看原图，请按隐私流程申请。",
    }
  }
  if (state === "NOT_ARCHIVED") {
    return {
      title: "原始影像未留存",
      body: "这次判读没有保存原图，结论仍可核验。",
    }
  }
  return {
    title: "影像暂不可回放",
    body: "归档状态无法确认，结论仍可核验。",
  }
}

function ReviewState({ status }: { status?: string | null }) {
  const review = humanReviewState(status)
  return <RiskTag risk={review.risk}>{review.label}</RiskTag>
}

function ReportCover({ reportId }: { reportId: string }) {
  return (
    <header className="report-cover" aria-label="Iris 报告封面">
      <div className="report-cover__copy">
        <div className="report-cover__brand">
          <span className="report-cover__name">Iris</span>
          <span className="report-cover__brandline">FUNDUS READING</span>
        </div>
        <p className="report-cover__title">完整医学报告</p>
        <p className="report-cover__sub">影像保真 · 证据可追溯 · 隐私与权限</p>
      </div>
      <div className="report-cover__art" aria-hidden="true">
        <svg viewBox="0 0 160 160" fill="none">
          <circle cx="80" cy="80" r="58" className="report-cover__orbit" />
          <ellipse
            cx="80"
            cy="80"
            rx="66"
            ry="26"
            transform="rotate(-32 80 80)"
            className="report-cover__orbit report-cover__orbit--wide"
          />
          <path
            d="M80 18C103 43 103 117 80 142C57 117 57 43 80 18Z"
            className="report-cover__iris"
          />
          <path
            d="M18 80C43 57 117 57 142 80C117 103 43 103 18 80Z"
            className="report-cover__iris"
          />
          <path
            d="M80 66L84 76L94 80L84 84L80 94L76 84L66 80L76 76L80 66Z"
            className="report-cover__star"
          />
          <circle cx="80" cy="80" r="7" className="report-cover__pupil" />
        </svg>
      </div>
      <div className="report-cover__meta">
        <span>REPORT</span>
        <strong className="num">{reportId}</strong>
      </div>
    </header>
  )
}

export function RecordDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { status, scope } = useSession()
  const authed = status === "authed"
  const [previewOpen, setPreviewOpen] = useState(false)

  const query = useQuery({
    queryKey: queryKeys.records.detail(scope, id ?? ""),
    queryFn: ({ signal }) => getMyDiagnosis(id as string, signal),
    enabled: authed && Boolean(id),
  })
  const rows = useMemo(() => rankClasses(query.data), [query.data])

  if (!id) return <Navigate to="/records" replace />

  if (status === "anon") {
    return (
      <div className="is-field is-brand-page">
        <main id="main-content" tabIndex={-1} className="wrap report-page">
          <div className="report-empty">
            <span className="report-empty__icon" aria-hidden="true">
              <LockKeyhole size={24} strokeWidth={1.7} />
            </span>
            <p className="report-empty__title">登录后才能查看这份报告</p>
            <p className="report-empty__body">报告只对记录归属人有权限。</p>
            <Link
              className="btn"
              to={`/login?redirect=${encodeURIComponent(`/records/${id}`)}`}
            >
              去登录
            </Link>
          </div>
        </main>
        <DisclaimerBar />
      </div>
    )
  }

  const loading =
    query.isPending || (query.isFetching && query.data === undefined)
  const fault =
    !loading && query.data === undefined && query.error
      ? describeError(query.error)
      : null
  const data = query.data

  if (loading) {
    return (
      <div className="is-field is-brand-page">
        <main
          id="main-content"
          tabIndex={-1}
          className="wrap report-page"
          aria-busy="true"
        >
          <div className="report-skeleton" role="status">
            <span className="report-skeleton__label">正在读取完整报告</span>
            <span className="report-skeleton__hero" aria-hidden="true" />
            <span className="report-skeleton__grid" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </div>
        </main>
        <DisclaimerBar />
      </div>
    )
  }

  if (fault || !data) {
    return (
      <div className="is-field is-brand-page">
        <main id="main-content" tabIndex={-1} className="wrap report-page">
          <Link className="report-back" to="/records">
            <ArrowLeft size={17} strokeWidth={1.8} aria-hidden="true" />
            返回判读记录
          </Link>
          {fault ? (
            <FaultPanel
              code={fault.code}
              title="这份报告没有读出来"
              body={fault.text}
              endpoint={`GET /diagnosis/get/${id}`}
              onRetry={() => void query.refetch()}
            />
          ) : null}
        </main>
        <DisclaimerBar />
      </div>
    )
  }

  const rejected = Boolean(data.aiRejected)
  const verdict =
    canonicalClassName(data.result ?? undefined) ??
    data.result ??
    "未给出判读结果"
  const code = classCode(data.result ?? undefined)
  const reading = probabilityReading(data)
  const confidence = normalizeConfidence(data.confidence ?? data.probability)
  const band = confidenceBand(data.confidence ?? data.probability)
  const review = humanReviewState(data.humanReviewStatus)
  const recos = recommendationLines(data)
  const risk = severityRisk(data.severity)
  const reportId = recordNo(id)
  const archival = data.source?.imageArchivalState
  const missingImage = archiveMissingCopy(archival)

  return (
    <div className="is-field is-brand-page report-page">
      <main id="main-content" tabIndex={-1} className="wrap report-page__main">
        <ReportCover reportId={reportId} />
        <header className="report-hero">
          <div className="report-hero__identity">
            <Link className="report-back" to="/records">
              <ArrowLeft size={17} strokeWidth={1.8} aria-hidden="true" />
              返回判读记录
            </Link>
            <div className="report-hero__title-row">
              <h1 className="report-hero__title">完整医学报告</h1>
              <span className="report-badge">
                <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
                AI 辅助判读
              </span>
            </div>
            <p className="report-hero__sub">
              基于眼底影像的 AI 辅助分析结果、模型证据与临床建议，供记录核验与医生参考。
            </p>
          </div>
          <div className="report-hero__actions no-print">
            <Button
              type="button"
              variant="glass"
              size="lg"
              icon={<Printer size={16} strokeWidth={1.8} aria-hidden="true" />}
              onClick={() => window.print()}
            >
              打印报告
            </Button>
            <Link className="report-action-link" to="/records">
              返回记录
              <ArrowUpRight size={15} strokeWidth={1.8} aria-hidden="true" />
            </Link>
          </div>
        </header>

        <section className="report-strip" aria-label="报告基本信息">
          <div className="report-strip__item">
            <FileText size={18} strokeWidth={1.7} aria-hidden="true" />
            <span>
              记录编号
              <strong className="num">{reportId}</strong>
            </span>
          </div>
          <div className="report-strip__item">
            <CalendarClock size={18} strokeWidth={1.7} aria-hidden="true" />
            <span>
              判读时间
              <strong className="num">{formatTimestamp(data.createTime)}</strong>
            </span>
          </div>
          <div className="report-strip__item">
            <ScanEye size={18} strokeWidth={1.7} aria-hidden="true" />
            <span>
              模型与版本
              <strong>{data.modelVersion ?? "未记录"}</strong>
            </span>
          </div>
          <div className="report-strip__item">
            <ShieldCheck size={18} strokeWidth={1.7} aria-hidden="true" />
            <span>
              影像质量
              <strong>{qualityLabel(data.imageQualityState)}</strong>
            </span>
          </div>
          <div className="report-strip__item">
            <ClipboardCheck size={18} strokeWidth={1.7} aria-hidden="true" />
            <span>
              复核状态
              <strong>
                <ReviewState status={data.humanReviewStatus} />
              </strong>
            </span>
          </div>
        </section>

        <div className="report-grid">
          <section className="report-panel report-panel--image">
            <div className="report-panel__head">
              <span className="report-panel__icon" aria-hidden="true">
                <ImageIcon size={18} strokeWidth={1.8} />
              </span>
              <div>
                <p className="report-panel__eyebrow">FUNDUS IMAGE</p>
                <h2>眼底影像</h2>
              </div>
            </div>
            <div className="report-image">
              {data.url ? (
                <button
                  type="button"
                  className="report-image__open"
                  onClick={() => setPreviewOpen(true)}
                  aria-label="放大查看眼底影像"
                >
                  <img src={data.url} alt="本次判读的眼底影像" />
                  <span className="report-image__zoom">
                    <ScanEye size={16} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                </button>
              ) : (
                <div className="report-image__missing">
                  <ImageIcon size={28} strokeWidth={1.4} aria-hidden="true" />
                  <p>{missingImage.title}</p>
                  <span>{missingImage.body}</span>
                </div>
              )}
            </div>
            <p className="report-image__caption">
              {archival
                ? archivalLabel(archival)
                : data.url
                  ? "影像地址随记录保存"
                  : "归档状态未记录"}
            </p>
            <dl className="report-image__meta">
              <div>
                <dt>质量门</dt>
                <dd>
                  {qualityLabel(data.imageQualityState)}
                </dd>
              </div>
              <div>
                <dt>分布状态</dt>
                <dd>{oodLabel(data.oodStatus)}</dd>
              </div>
            </dl>
            {data.url ? (
              <p className="report-image__hint">
                影像按原始比例完整显示；点击画面可放大核对。
              </p>
            ) : null}
          </section>

          <section className="report-panel report-panel--verdict">
            <div className="report-panel__head">
              <span className="report-panel__icon" aria-hidden="true">
                <Sparkles size={18} strokeWidth={1.8} />
              </span>
              <div>
                <p className="report-panel__eyebrow">AI ASSISTED READING</p>
                <h2>判读结果</h2>
              </div>
            </div>

            {rejected ? (
              <div className="report-rejected">
                <span className="report-rejected__mark" aria-hidden="true">
                  <CircleAlert size={24} strokeWidth={1.7} />
                </span>
                <div>
                  <p className="report-rejected__title">本次影像未形成判读结论</p>
                  <p className="report-rejected__body">
                    {data.abstainReason
                      ? `系统判定影像不足以支持判读：${abstainReasonLabel(data.abstainReason)}。`
                      : "系统判定影像不足以支持判读。"}
                    可以重新拍一张影像，或按流程申请人工复核。
                  </p>
                  <Link className="report-action-link" to="/diagnosis">
                    重新判读一张影像
                    <ArrowUpRight size={15} strokeWidth={1.8} aria-hidden="true" />
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <div className="report-verdict">
                  <span className="report-verdict__code num">{code}</span>
                  <div>
                    <p className="report-verdict__label">AI 判读结果</p>
                    <h2 className="report-verdict__name">{verdict}</h2>
                  </div>
                  <div className="report-verdict__score">
                    <span>{reading.label}</span>
                    <strong className="num">{confidencePercent(confidence)}</strong>
                    {reading.calibrated ? (
                      <RiskTag risk={band.risk}>{band.label}</RiskTag>
                    ) : null}
                  </div>
                </div>
                <div
                  className="report-verdict__track"
                  aria-hidden="true"
                  data-risk={risk}
                >
                  <span style={{ width: `${Math.max(confidence * 100, 2)}%` }} />
                </div>
                {reading.note ? (
                  <p className="report-note">{reading.note}</p>
                ) : null}
                {data.details ? (
                  <div className="report-copy">
                    <p className="report-copy__label">关键结论</p>
                    <p>{data.details}</p>
                  </div>
                ) : null}
              </>
            )}

            <div className="report-facts">
              <div>
                <span>严重程度</span>
                <strong>{severityLabel(data.severity)}</strong>
              </div>
              <div>
                <span>人工复核</span>
                <strong>
                  <RiskTag risk={review.risk}>{review.label}</RiskTag>
                </strong>
              </div>
              <div>
                <span>分布状态</span>
                <strong>{oodLabel(data.oodStatus)}</strong>
              </div>
              <div>
                <span>质量门</span>
                <strong>
                  {qualityLabel(data.imageQualityState)}
                </strong>
              </div>
            </div>
          </section>

          <section className="report-panel report-panel--classes">
            <div className="report-panel__head">
              <span className="report-panel__icon" aria-hidden="true">
                <ScanEye size={18} strokeWidth={1.8} />
              </span>
              <div>
                <p className="report-panel__eyebrow">CLASS PROBABILITY</p>
                <h2>分类结果与概率</h2>
              </div>
            </div>
            {rows.length > 0 ? (
              <>
                <ClassScale rows={rows} compact />
                <p className="report-note">
                  仅展示模型本次返回的类别，未返回的类别不补零。
                </p>
              </>
            ) : (
              <p className="report-note">本次判读未返回概率分布。</p>
            )}
          </section>
        </div>

        <div className="report-lower">
          <section className="report-panel report-panel--review">
            <div className="report-panel__head">
              <span className="report-panel__icon" aria-hidden="true">
                <CheckCircle2 size={18} strokeWidth={1.8} />
              </span>
              <div>
                <p className="report-panel__eyebrow">HUMAN REVIEW</p>
                <h2>人工复核信息</h2>
              </div>
              <span className="report-panel__aside">
                <ReviewState status={data.humanReviewStatus} />
              </span>
            </div>
            {data.humanResult ? (
              <>
                <p className="report-review__verdict">{data.humanResult}</p>
                {data.humanSeverity ? (
                  <p className="report-review__meta">
                    复核严重程度：
                    <RiskTag risk={severityRisk(data.humanSeverity)}>
                      {severityLabel(data.humanSeverity)}
                    </RiskTag>
                  </p>
                ) : null}
                {data.humanRecommendations ? (
                  <ol className="report-list">
                    {data.humanRecommendations
                      .split(/\r?\n/)
                      .filter(Boolean)
                      .map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                  </ol>
                ) : null}
                {data.humanReviewNote ? (
                  <p className="report-note">{data.humanReviewNote}</p>
                ) : null}
              </>
            ) : (
              <p className="report-note">
                {review.label}。这里只陈述系统记录，不代表已核验执业资质。
              </p>
            )}
          </section>

          <section className="report-panel report-panel--advice">
            <div className="report-panel__head">
              <span className="report-panel__icon" aria-hidden="true">
                <FileText size={18} strokeWidth={1.8} />
              </span>
              <div>
                <p className="report-panel__eyebrow">RECOMMENDATIONS</p>
                <h2>处理建议</h2>
              </div>
            </div>
            {recos.length > 0 ? (
              <ol className="report-list report-list--numbered">
                {recos.map((line) => (
                  <li
                    key={line}
                    data-urgent={isUrgentAdvice(line) ? "true" : undefined}
                  >
                    {isUrgentAdvice(line) ? (
                      <span className="report-list__flag">急</span>
                    ) : null}
                    {line}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="report-note">{TRIAGE_FALLBACK}</p>
            )}
          </section>

          {data.source ? (
            <section className="report-panel report-panel--provenance">
              <div className="report-panel__head">
                <span className="report-panel__icon" aria-hidden="true">
                  <ShieldCheck size={18} strokeWidth={1.8} />
                </span>
                <div>
                  <p className="report-panel__eyebrow">PROVENANCE</p>
                  <h2>来源与授权</h2>
                </div>
                <span className="report-panel__aside">只读</span>
              </div>
              <dl className="report-provenance">
                <div>
                  <dt>记录来源</dt>
                  <dd>{recordSourceLabel(data.source.recordSource)}</dd>
                </div>
                <div>
                  <dt>草稿审核</dt>
                  <dd>
                    {draftReviewLabel(data.source.draftReviewState) ??
                      (data.source.recordSource === "COLLABORATION_DRAFT"
                        ? "未记录"
                        : "—")}
                  </dd>
                </div>
                <div>
                  <dt>患者授权</dt>
                  <dd>
                    {data.source.authorizationDetailsRestricted
                      ? data.source.authorizationState
                        ? `${authorizationLabel(data.source.authorizationState)} · 详情按最小权限不展示`
                        : authorizationRestrictedLabel()
                      : data.source.recordSource === "DIRECT" &&
                          !data.source.authorizationState
                        ? "本人上传，无需授权"
                        : authorizationLabel(
                            data.source.authorizationState,
                            data.source.authorizedAt,
                            data.source.authorizationReceipt,
                          )}
                  </dd>
                </div>
                <div>
                  <dt>复核人角色</dt>
                  <dd className="num">
                    {reviewerRoleLabel(data.source.reviewerRole)}
                  </dd>
                </div>
                <div>
                  <dt>影像归档</dt>
                  <dd>{archivalLabel(data.source.imageArchivalState)}</dd>
                </div>
              </dl>
              <p className="report-note">
                复核人角色取自账号，系统内没有可核验的执业资质数据；角色不等于临床资质证明。
                患者授权保存只表示同意保存这份材料，不表示已完成临床复核。
              </p>
            </section>
          ) : null}
        </div>

        <details className="report-tech-disclosure">
          <summary>模型技术标识 · 供核验</summary>
          <section className="report-tech" aria-label="模型与技术信息">
            <div>
              <span>模型版本</span>
              <strong className="num">{data.modelVersion ?? "—"}</strong>
            </div>
            <div>
              <span>权重 SHA-256</span>
              <strong className="num">{shortHash(data.weightSha256)}</strong>
            </div>
            <div>
              <span>预处理版本</span>
              <strong className="num">{data.preprocessVersion ?? "—"}</strong>
            </div>
            <div>
              <span>推理策略</span>
              <strong className="num">{data.inferencePolicyVersion ?? "—"}</strong>
            </div>
            <div>
              <span>OOD 评分</span>
              <strong className="num">
                {!oodEvaluated(data.oodStatus)
                  ? "未评估"
                  : typeof data.oodScore === "number"
                    ? data.oodScore.toFixed(3)
                    : "—"}
              </strong>
            </div>
            <div>
              <span>校准版本</span>
              <strong className="num">{data.calibrationVersion ?? "—"}</strong>
            </div>
          </section>
        </details>

        <footer className="report-disclaimer">
          <span className="report-disclaimer__icon" aria-hidden="true">
            <CircleAlert size={20} strokeWidth={1.8} />
          </span>
          <div className="report-disclaimer__body">
            <strong className="report-disclaimer__label">免责声明</strong>
            <p>
              {data.disclaimer ||
                "本报告为 AI 辅助判读结果，仅供临床医生参考，不替代执业医师的独立临床诊断。最终诊断、治疗决策及随访方案应由具备资质的临床医生结合患者病史、其他检查及临床表现综合判断。"}
            </p>
          </div>
        </footer>
      </main>

      <Dialog
        open={previewOpen}
        title="眼底影像预览"
        onClose={() => setPreviewOpen(false)}
        className="report-preview"
      >
        <button
          type="button"
          className="report-preview__close"
          onClick={() => setPreviewOpen(false)}
          aria-label="关闭影像预览"
        >
          <X size={16} strokeWidth={1.9} aria-hidden="true" />
        </button>
        {data.url ? (
          <figure className="report-preview__figure">
            <img src={data.url} alt="眼底影像原图" />
            <figcaption>
              {reportId} · {formatTimestamp(data.createTime)}
            </figcaption>
          </figure>
        ) : null}
      </Dialog>

      <DisclaimerBar />
    </div>
  )
}
