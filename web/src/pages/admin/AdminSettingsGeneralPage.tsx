import "@/styles/admin-settings.css"

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react"
import { History, RotateCcw, Send, ShieldCheck } from "lucide-react"

import { AdminPageHead } from "@/components/admin/AdminPageHead"
import { Modal } from "@/components/admin/Modal"
import { ApiError, describeError, type ErrorDetail } from "@/lib/api"
import { formatTimestamp } from "@/lib/domain"
import { useBrand } from "@/lib/brand"
import {
  approvePublishRequest,
  createDraft,
  fetchActiveConfig,
  fetchConfigRegistry,
  fetchDraft,
  fetchPublishRequests,
  fetchReleases,
  newRequestId,
  rejectPublishRequest,
  requestPublish,
  rollbackRelease,
  updateDraft,
  validateDraft,
  type ActiveConfig,
  type ConfigValues,
  type Draft,
  type PublishRequest,
  type Registry,
  type Release,
} from "@/lib/controlCenterApi"

const SITE_KEY = "brand.siteName"
const SHORT_KEY = "brand.shortName"

/** 与 `ConfigKey` 的默认值一致：读取失败时表单也不能是空的。 */
const FALLBACK = { siteName: "Iris", shortName: "Iris" } as const

const FIELD_LABELS: Record<string, string> = {
  siteName: "站点名称",
  shortName: "短名称",
}

const FIELD_ERROR_TEXT: Record<string, string> = {
  REQUIRED: "必填",
  LENGTH_OUT_OF_RANGE: "长度超出允许范围",
  CONTROL_CHARACTER: "不能包含控制字符",
  TYPE_MISMATCH: "必须是文本",
}

type Loaded = {
  registry: Registry
  active: ActiveConfig
  draft: Draft
  pending: PublishRequest[]
  releases: Release[]
}

type NameForm = { siteName: string; shortName: string }

const asText = (value: unknown): string => (typeof value === "string" ? value : "")

/** 表单初值：草稿优先，其次已发布值，最后内置默认值（逐字段回落）。 */
function seedForm(draft: Draft, active: ActiveConfig): NameForm {
  const draftValues: ConfigValues = draft.values ?? {}
  const activeValues: ConfigValues = active.values ?? {}
  return {
    siteName:
      asText(draftValues[SITE_KEY]) || asText(activeValues[SITE_KEY]) || FALLBACK.siteName,
    shortName:
      asText(draftValues[SHORT_KEY]) || asText(activeValues[SHORT_KEY]) || FALLBACK.shortName,
  }
}

const codePointLength = (value: string): number => Array.from(value.trim()).length

export function AdminSettingsGeneralPage(): ReactElement {
  const { refresh: refreshBrand } = useBrand()

  const [data, setData] = useState<Loaded | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<ErrorDetail | null>(null)
  const [form, setForm] = useState<NameForm>({ ...FALLBACK })
  const [baseline, setBaseline] = useState<NameForm>({ ...FALLBACK })
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [permissionDenied, setPermissionDenied] = useState(false)
  const [publishNote, setPublishNote] = useState("")
  const [rejectTarget, setRejectTarget] = useState<PublishRequest | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [rollbackTarget, setRollbackTarget] = useState<Release | null>(null)
  const [rollbackReason, setRollbackReason] = useState("")

  const seqRef = useRef(0)

  const load = useCallback(async (reseed: boolean) => {
    const seq = ++seqRef.current
    try {
      const [registry, active, draft, pending, releases] = await Promise.all([
        fetchConfigRegistry(),
        fetchActiveConfig(),
        fetchDraft(),
        fetchPublishRequests({ status: "PENDING" }),
        fetchReleases(1, 20),
      ])
      if (seq !== seqRef.current) return
      setLoadError(null)
      setData({ registry, active, draft, pending: pending.records, releases: releases.records })
      if (reseed) {
        const next = seedForm(draft, active)
        setForm(next)
        setBaseline(next)
      }
    } catch (error) {
      if (seq === seqRef.current) setLoadError(describeError(error))
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    // state 只写在 await 之后的续体里（react-hooks/set-state-in-effect）。
    void (async () => {
      await load(true)
    })()
  }, [load])

  const dirty = form.siteName !== baseline.siteName || form.shortName !== baseline.shortName

  // 关闭 / 刷新前提示未保存修改。应用内跳转无法在 BrowserRouter 下可靠拦截，
  // 因此页面同时把「未保存」做成常驻状态标记，而不是只靠一次性弹窗。
  useEffect(() => {
    if (!dirty) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", handler)
    return () => window.removeEventListener("beforeunload", handler)
  }, [dirty])

  const reportActionError = (error: unknown, action: string) => {
    if (error instanceof ApiError && error.code === 40301) {
      setPermissionDenied(true)
      setNotice({
        tone: "warn",
        text: `${action}被服务端拒绝（40301）：${error.message}。发布、批准与回滚仅对配置发布人名单内的账号开放。`,
      })
      return
    }
    const detail = describeError(error)
    setNotice({
      tone: "warn",
      text: `${action}失败：${detail.text}${detail.code ? `（${detail.code}）` : ""}`,
    })
  }

  const limitFor = (key: string): { min: number; max: number } => {
    const definition = data?.registry.keys.find((item) => item.key === key)
    return { min: definition?.minLength ?? 2, max: definition?.maxLength ?? 40 }
  }

  const validateNames = (values: NameForm): Record<string, string> => {
    const errors: Record<string, string> = {}
    for (const [field, key] of [
      ["siteName", SITE_KEY],
      ["shortName", SHORT_KEY],
    ] as const) {
      const { min, max } = limitFor(key)
      const length = codePointLength(values[field])
      if (length === 0) {
        errors[field] = "必填"
      } else if (length < min || length > max) {
        errors[field] = `长度需为 ${min}–${max} 个字符（当前 ${length}）`
      }
    }
    return errors
  }

  /** 服务端字段错误码 → 中文；键名按表单字段重命名。 */
  const remapServerErrors = (source: Record<string, string[]>): Record<string, string> => {
    const errors: Record<string, string> = {}
    for (const [field, key] of [
      ["siteName", SITE_KEY],
      ["shortName", SHORT_KEY],
    ] as const) {
      const codes = source[key]
      if (!codes?.length) continue
      const { min, max } = limitFor(key)
      errors[field] = codes
        .map((code) =>
          code === "LENGTH_OUT_OF_RANGE"
            ? `长度需为 ${min}–${max} 个字符`
            : (FIELD_ERROR_TEXT[code] ?? code),
        )
        .join("；")
    }
    return errors
  }

  const handleSave = async () => {
    if (!data) return
    const errors = validateNames(form)
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return

    // 全量覆盖草稿：保留本页未编辑的键（例如将来的 Logo 引用），只替换两个名称。
    const values: ConfigValues = {
      ...(data.draft.values ?? {}),
      [SITE_KEY]: form.siteName.trim(),
      [SHORT_KEY]: form.shortName.trim(),
    }
    setBusy("save")
    try {
      const saved =
        data.draft.revision === 0
          ? await createDraft(values)
          : await updateDraft(1, values, data.draft.revision)
      const next = seedForm(saved, data.active)
      setForm(next)
      setBaseline(next)
      setFieldErrors({})
      setNotice({ tone: "ok", text: `草稿已保存 · revision ${saved.revision}（尚未发布）` })
      await load(false)
    } catch (error) {
      reportActionError(error, "保存草稿")
    } finally {
      setBusy(null)
    }
  }

  const handleValidate = async () => {
    if (!data || data.draft.revision === 0) {
      setNotice({ tone: "warn", text: "先保存草稿才能校验。" })
      return
    }
    setBusy("validate")
    try {
      const result = await validateDraft(1, data.draft.revision)
      if (result.valid) {
        setFieldErrors({})
        setNotice({ tone: "ok", text: `校验通过 · revision ${result.revision}` })
      } else {
        const errors = remapServerErrors(result.fieldErrors)
        setFieldErrors(errors)
        setNotice({
          tone: "warn",
          text: `校验未通过：${Object.entries(errors)
            .map(([field, text]) => `${FIELD_LABELS[field] ?? field} ${text}`)
            .join("；")}`,
        })
      }
      await load(false)
    } catch (error) {
      reportActionError(error, "校验草稿")
    } finally {
      setBusy(null)
    }
  }

  const canRequestPublish =
    !!data &&
    data.draft.status === "VALIDATED" &&
    data.draft.validationRevision !== null &&
    data.draft.validationRevision === data.draft.revision

  const handleRequestPublish = async () => {
    if (!data || !canRequestPublish) {
      setNotice({ tone: "warn", text: "草稿需先校验通过（且校验结论对应当前 revision）才能申请发布。" })
      return
    }
    setBusy("request")
    try {
      const request = await requestPublish(1, {
        revision: data.draft.revision,
        expectedActiveReleaseId: data.active.releaseId,
        note: publishNote.trim() || undefined,
        requestId: newRequestId(),
      })
      setPublishNote("")
      setNotice({ tone: "ok", text: `已提交发布申请 #${request.id}，等待发布人批准。` })
      await load(false)
    } catch (error) {
      reportActionError(error, "提交发布申请")
    } finally {
      setBusy(null)
    }
  }

  const handleApprove = async (request: PublishRequest) => {
    setBusy(`approve-${request.id}`)
    try {
      const release = await approvePublishRequest(request.id, newRequestId())
      setNotice({ tone: "ok", text: `已批准并发布 v${release.releaseVersion}，公开站点即时生效。` })
      setPermissionDenied(false)
      await refreshBrand()
      await load(false)
    } catch (error) {
      reportActionError(error, "批准发布")
    } finally {
      setBusy(null)
    }
  }

  const handleReject = async () => {
    if (!rejectTarget) return
    setBusy(`reject-${rejectTarget.id}`)
    try {
      await rejectPublishRequest(
        rejectTarget.id,
        newRequestId(),
        rejectReason.trim() || undefined,
      )
      setNotice({ tone: "ok", text: `已拒绝发布申请 #${rejectTarget.id}。` })
      setRejectTarget(null)
      setRejectReason("")
      await load(false)
    } catch (error) {
      reportActionError(error, "拒绝发布申请")
    } finally {
      setBusy(null)
    }
  }

  const handleRollback = async () => {
    if (!data || !rollbackTarget) return
    setBusy(`rollback-${rollbackTarget.id}`)
    try {
      const release = await rollbackRelease(rollbackTarget.id, {
        expectedActiveReleaseId: data.active.releaseId,
        requestId: newRequestId(),
        reason: rollbackReason.trim() || undefined,
      })
      setNotice({
        tone: "ok",
        text: `已回滚：生成新版本 v${release.releaseVersion}（来源 v${rollbackTarget.releaseVersion}）。`,
      })
      setPermissionDenied(false)
      setRollbackTarget(null)
      setRollbackReason("")
      await refreshBrand()
      await load(false)
    } catch (error) {
      reportActionError(error, "回滚")
    } finally {
      setBusy(null)
    }
  }

  const siteLimit = limitFor(SITE_KEY)
  const shortLimit = limitFor(SHORT_KEY)
  const previewSite = form.siteName.trim() || "—"
  const previewShort = form.shortName.trim() || "—"
  const publishedSummary = data
    ? data.active.source === "RELEASE"
      ? `线上 v${data.active.releaseVersion}`
      : "尚未发布 · 内置品牌"
    : "读取中"

  if (!data) {
    return (
      <div className="admin-settings" aria-busy={loading}>
        <AdminPageHead
          code="07"
          title="品牌与站点"
          eyebrow="BRAND & SITE"
          description="站点名称会作用于公开站点的铭牌、页脚与浏览器标题。"
        />
        {loadError ? (
          <p className="admin-settings__alert" role="alert" data-tone="warn">
            配置读取失败：{loadError.text}
            {loadError.code ? `（${loadError.code}）` : ""}
            。若控制中心未启用，本页不可用。
          </p>
        ) : (
          <p className="admin-settings__loading" role="status">
            正在读取配置…
          </p>
        )}
      </div>
    )
  }

  const draft = data.draft
  const draftStatus = draft.revision === 0 ? "NONE" : draft.status
  const publishable = canRequestPublish && !dirty

  return (
    <div className="admin-settings" aria-busy={loading}>
      <AdminPageHead
        code="07"
        title="品牌与站点"
        eyebrow="BRAND & SITE"
        description="修改站点名称与短名称，保存草稿、校验收口后提交发布申请；批准即发布，公开站点随后读取新值。"
        meta={
          <>
            <span className="admin-settings__chip" data-tone="muted">
              草稿 {draftStatus} · rev {draft.revision}
            </span>
            <span className="admin-settings__chip" data-tone="signal">
              {publishedSummary}
            </span>
            {dirty ? (
              <span className="admin-settings__chip" data-tone="warn">
                有未保存修改
              </span>
            ) : null}
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => void handleValidate()}
              disabled={busy !== null || draft.revision === 0}
            >
              校验草稿
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--primary"
              onClick={() => void handleSave()}
              disabled={busy !== null || !dirty}
            >
              {busy === "save" ? "保存中…" : "保存草稿"}
            </button>
          </>
        }
      />

      <div className="admin-settings__grid">
        <div className="admin-settings__stack">
          <section className="panel" aria-labelledby="brand-form-title">
            <div className="panel__head">
              <h2 id="brand-form-title" className="admin-sec-title">
                站点名称
              </h2>
              <span className="panel__note">2–40 个字符 · 按 Unicode 码点计</span>
            </div>
            <div className="panel__body">
              <form
                className="admin-form admin-settings__form"
                onSubmit={(event) => {
                  event.preventDefault()
                  void handleSave()
                }}
              >
                <div className="admin-form__field">
                  <label className="admin-form__label" htmlFor="brand-site-name">
                    站点名称 · SITE NAME
                  </label>
                  <input
                    id="brand-site-name"
                    className="admin-settings__input"
                    value={form.siteName}
                    maxLength={siteLimit.max * 2}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, siteName: event.target.value }))
                    }
                    aria-invalid={Boolean(fieldErrors.siteName)}
                    aria-describedby="brand-site-name-hint"
                    autoComplete="off"
                  />
                  <p id="brand-site-name-hint" className="admin-form__hint">
                    用于浏览器标题、页脚版权行与站点主标题。当前 {codePointLength(form.siteName)}{" "}
                    个字符。
                    {fieldErrors.siteName ? (
                      <span className="admin-settings__field-error"> {fieldErrors.siteName}</span>
                    ) : null}
                  </p>
                </div>

                <div className="admin-form__field">
                  <label className="admin-form__label" htmlFor="brand-short-name">
                    短名称 · SHORT NAME
                  </label>
                  <input
                    id="brand-short-name"
                    className="admin-settings__input"
                    value={form.shortName}
                    maxLength={shortLimit.max * 2}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, shortName: event.target.value }))
                    }
                    aria-invalid={Boolean(fieldErrors.shortName)}
                    aria-describedby="brand-short-name-hint"
                    autoComplete="off"
                  />
                  <p id="brand-short-name-hint" className="admin-form__hint">
                    用于顶栏铭牌、管理端侧栏与责任边界印章。当前{" "}
                    {codePointLength(form.shortName)} 个字符。
                    {fieldErrors.shortName ? (
                      <span className="admin-settings__field-error"> {fieldErrors.shortName}</span>
                    ) : null}
                  </p>
                </div>

                <p className="admin-form__hint">
                  编辑中的内容只存在于草稿，公开站点不会读取；必须经过「校验 → 申请 → 批准发布」。
                </p>
              </form>
            </div>
          </section>

          <section className="panel" aria-labelledby="brand-preview-title">
            <div className="panel__head">
              <h2 id="brand-preview-title" className="admin-sec-title">
                实时预览
              </h2>
              <span className="panel__note">按当前输入渲染，不代表已发布</span>
            </div>
            <div className="panel__body">
              <div className="brand-preview" aria-live="polite">
                <div className="brand-preview__bar">
                  <span className="brand-preview__mark" aria-hidden="true">
                    ◉
                  </span>
                  <span className="brand-preview__name">{previewShort}</span>
                  <span className="brand-preview__nav" aria-hidden="true">
                    判读 · Agent · 资讯
                  </span>
                  <span className="brand-preview__cta" aria-hidden="true">
                    开始判读
                  </span>
                </div>
                <p className="brand-preview__title">{previewSite}</p>
                <p className="brand-preview__line num">{previewSite} · 眼底影像判读</p>
                <p className="brand-preview__foot">© 2026 {previewSite}</p>
              </div>
            </div>
          </section>
        </div>

        <aside className="admin-settings__stack" aria-label="发布与版本">
          {notice ? (
            <p
              className="admin-settings__alert"
              role="status"
              data-tone={notice.tone === "ok" ? "ok" : "warn"}
            >
              {notice.text}
            </p>
          ) : null}

          <section className="panel" aria-labelledby="brand-permission-title">
            <div className="panel__head">
              <h2 id="brand-permission-title" className="admin-sec-title">
                权限
              </h2>
            </div>
            <div className="panel__body">
              <p className="admin-settings__note">
                <ShieldCheck size={14} strokeWidth={1.8} aria-hidden="true" />
                编辑、校验：所有管理员；发布、批准、回滚：仅发布人名单内的账号。
                服务端对每次越权尝试返回 40301 并留痕。
              </p>
              {permissionDenied ? (
                <p className="admin-settings__alert" data-tone="warn" role="status">
                  当前账号不在配置发布人名单内。本页不会伪称你可以发布——按钮仍可点，
                  但服务端会拒绝，并在此说明原因。
                </p>
              ) : null}
            </div>
          </section>

          <section className="panel" aria-labelledby="brand-publish-title">
            <div className="panel__head">
              <h2 id="brand-publish-title" className="admin-sec-title">
                发布申请
              </h2>
              <span className="panel__note">
                {draft.revision === 0
                  ? "尚无草稿"
                  : `rev ${draft.revision} · ${draft.status}`}
              </span>
            </div>
            <div className="panel__body">
              <label className="admin-form__label" htmlFor="brand-publish-note">
                备注（可选，最长 255）
              </label>
              <input
                id="brand-publish-note"
                className="admin-settings__input"
                value={publishNote}
                maxLength={255}
                onChange={(event) => setPublishNote(event.target.value)}
                placeholder="例如：品牌更名，已与运营确认"
              />
              <button
                type="button"
                className="admin-btn admin-btn--primary admin-settings__block"
                onClick={() => void handleRequestPublish()}
                disabled={busy !== null || !publishable}
              >
                <Send size={14} strokeWidth={1.9} aria-hidden="true" />
                {busy === "request" ? "提交中…" : "提交发布申请"}
              </button>
              {!canRequestPublish ? (
                <p className="admin-form__hint">
                  需先保存草稿并校验通过；修改草稿后校验结论会失效。
                </p>
              ) : dirty ? (
                <p className="admin-form__hint">当前有未保存修改，请先保存再申请。</p>
              ) : (
                <p className="admin-form__hint">
                  申请会钉住 rev {draft.revision} 与线上版本（
                  {data.active.releaseId ?? "未发布"}）。
                </p>
              )}
            </div>
          </section>

          <section className="panel" aria-labelledby="brand-pending-title">
            <div className="panel__head">
              <h2 id="brand-pending-title" className="admin-sec-title">
                待审批
              </h2>
              <span className="panel__note">{data.pending.length} 条</span>
            </div>
            <div className="panel__body">
              {data.pending.length === 0 ? (
                <p className="admin-form__hint">没有待处理的发布申请。</p>
              ) : (
                <ul className="admin-settings__list">
                  {data.pending.map((request) => (
                    <li key={request.id} className="admin-settings__item">
                      <div className="admin-settings__item-head">
                        <span className="admin-settings__item-title">
                          申请 #{request.id} · rev {request.draftRevision}
                        </span>
                        <span className="admin-settings__item-meta num">
                          {formatTimestamp(request.requestedTime ?? undefined)}
                        </span>
                      </div>
                      {request.note ? (
                        <p className="admin-settings__item-note">{request.note}</p>
                      ) : null}
                      <div className="admin-settings__item-actions">
                        <button
                          type="button"
                          className="admin-btn admin-btn--primary admin-btn--sm"
                          onClick={() => void handleApprove(request)}
                          disabled={busy !== null}
                        >
                          {busy === `approve-${request.id}` ? "发布中…" : "批准并发布"}
                        </button>
                        <button
                          type="button"
                          className="admin-btn admin-btn--ghost admin-btn--sm"
                          onClick={() => {
                            setRejectTarget(request)
                            setRejectReason("")
                          }}
                          disabled={busy !== null}
                        >
                          拒绝
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="panel" aria-labelledby="brand-history-title">
            <div className="panel__head">
              <h2 id="brand-history-title" className="admin-sec-title">
                版本历史
              </h2>
              <span className="panel__note">
                <History size={13} strokeWidth={1.9} aria-hidden="true" /> 最近 20 条
              </span>
            </div>
            <div className="panel__body">
              {data.releases.length === 0 ? (
                <p className="admin-form__hint">还没有发布过任何版本。</p>
              ) : (
                <ul className="admin-settings__list">
                  {data.releases.map((release) => {
                    const active = release.id === data.active.releaseId
                    return (
                      <li key={release.id} className="admin-settings__item">
                        <div className="admin-settings__item-head">
                          <span className="admin-settings__item-title">
                            v{release.releaseVersion}
                            {release.rollbackFromReleaseId ? " · 回滚生成" : ""}
                            {active ? " · 当前线上" : ""}
                          </span>
                          <span className="admin-settings__item-meta num">
                            {formatTimestamp(release.createdTime ?? undefined)}
                          </span>
                        </div>
                        <p className="admin-settings__item-note">
                          {asText(release.values[SITE_KEY]) || FALLBACK.siteName} ·{" "}
                          {asText(release.values[SHORT_KEY]) || FALLBACK.shortName}
                        </p>
                        {!active ? (
                          <div className="admin-settings__item-actions">
                            <button
                              type="button"
                              className="admin-btn admin-btn--ghost admin-btn--sm"
                              onClick={() => {
                                setRollbackTarget(release)
                                setRollbackReason("")
                              }}
                              disabled={busy !== null}
                            >
                              <RotateCcw size={13} strokeWidth={1.9} aria-hidden="true" />
                              回滚到此版本
                            </button>
                          </div>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </section>
        </aside>
      </div>

      <Modal
        open={rejectTarget !== null}
        title={`拒绝发布申请 #${rejectTarget?.id ?? ""}`}
        onClose={() => setRejectTarget(null)}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => setRejectTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--danger"
              onClick={() => void handleReject()}
              disabled={busy !== null}
            >
              确认拒绝
            </button>
          </>
        }
      >
        <div className="admin-form">
          <div className="admin-form__field">
            <label className="admin-form__label" htmlFor="brand-reject-reason">
              拒绝理由（可选，最长 255）
            </label>
            <input
              id="brand-reject-reason"
              className="admin-settings__input"
              value={rejectReason}
              maxLength={255}
              onChange={(event) => setRejectReason(event.target.value)}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={rollbackTarget !== null}
        title={`回滚到 v${rollbackTarget?.releaseVersion ?? ""}`}
        onClose={() => setRollbackTarget(null)}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => setRollbackTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--primary"
              onClick={() => void handleRollback()}
              disabled={busy !== null}
            >
              确认回滚
            </button>
          </>
        }
      >
        <div className="admin-form">
          <p className="admin-form__hint">
            回滚不会修改历史版本：服务端会以该版本内容新建一个发布版本，并切换线上指针。
          </p>
          <div className="admin-form__field">
            <label className="admin-form__label" htmlFor="brand-rollback-reason">
              回滚理由（可选，最长 255）
            </label>
            <input
              id="brand-rollback-reason"
              className="admin-settings__input"
              value={rollbackReason}
              maxLength={255}
              onChange={(event) => setRollbackReason(event.target.value)}
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}
