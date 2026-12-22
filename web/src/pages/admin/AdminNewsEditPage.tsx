import {
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type ReactElement,
} from "react"
import { Tabs } from "@base-ui/react/tabs"
import { useManualTabStops } from "@/components/ui/useManualTabStops"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate, useParams } from "react-router-dom"
import {
  ArrowLeft,
  Check,
  History,
  ImagePlus,
  Monitor,
  Save,
  Send,
  Smartphone,
  Trash2,
  Upload,
} from "lucide-react"

import "@/styles/admin-news-preview.css"
import "@/styles/admin-news-workbench.css"
import "@/styles/admin-polish-cms.css"

import { AdminPageHead } from "@/components/admin/AdminPageHead"
import { Drawer } from "@/components/admin/Drawer"
import { NewsArticleView } from "@/components/news/NewsArticleView"
import { RiskTag } from "@/components/RiskTag"
import { FaultNote } from "@/components/fault"
import { useTheme } from "@/components/theme-provider"
import {
  changeNewsStatusBatch,
  getNews,
  listNewsRevisions,
  saveNews,
  uploadNewsCover,
  type AdminNews,
} from "@/lib/adminApi"
import { newsStatusOptionsForRow, newsStatusView, userRoleView } from "@/lib/adminDomain"
import { describeError, type ErrorDetail } from "@/lib/api"
import { formatTimestamp } from "@/lib/domain"
import { queryKeys } from "@/lib/queryKeys"
import { fault, infoFault, validationFault } from "@/lib/faults"
import { renderNewsHtml } from "@/lib/markdown"
import { newsPlainText } from "@/lib/news"
import { UPLOAD_LIMIT_BYTES, UPLOAD_LIMIT_MB } from "@/lib/uploadLimits"
import {
  PREVIEW_DEVICE_HEIGHT,
  PREVIEW_DEVICE_WIDTH,
  previewScale,
  type PreviewDevice,
} from "@/lib/newsPreview"
import { sanitizeNewsHtml } from "@/lib/sanitize"
import { htmlToMarkdown } from "@/lib/htmlToMarkdown"
import { revisionActionLabel } from "./adminNewsLabels"
import {
  clearNewsDraft,
  newsDraftDiffers,
  readNewsDraft,
  useNewsDraftPersist,
  writeNewsDraft,
  type NewsDraft,
} from "./useNewsDraft"

/** 编辑器单独成块：约 1.1MB 的编辑器与高亮库不随编辑页路由块一起下载。 */
const NewsMarkdownEditor = lazy(() => import("@/components/admin/NewsMarkdownEditor"))

/** 表单是唯一真源：加载完成后把 getNews 的结果一次灌进来。
 *  status 缺省表示「后端没给」（老数据）——保存时省略该键，靠 MyBatis-Plus
 *  NOT_NULL 策略保留库中现值，绝不凭空把已发布新闻写成草稿。
 *  候选稿发布单独填写本次审核意见。其他编辑仍可回填已有下架原因。 */
type Form = {
  title: string
  content: string
  coverImage?: string
  status?: number
  note?: string
  publishNote?: string
}

/** 新建默认草稿：后端在 status 缺席时也落草稿，显式给出让下拉能显示当前值。 */
const EMPTY_FORM: Form = { title: "", content: "", status: 0 }

const MAX_COVER_BYTES = UPLOAD_LIMIT_BYTES
const NEWS_STATUS_PUBLISHED = 1
/** 新建文章的草稿键：id 还没生成，所有「新建」共用一份本机草稿。 */
const NEW_DRAFT_KEY = "new"
const COVER_ACCEPT = "image/jpeg,image/png"
const SUMMARY_HINT = "正文至少 30 个字符（后端以正文前 30 个字符生成摘要）"
const MIN_VISIBLE_LENGTH = 30
const LEAVE_CONFIRM =
  "有未保存的修改，确定离开编辑页吗？修改会先存进本机草稿，下次打开这篇文章时可以恢复。"
/** 新建模式封面引导：uploadCover 需要已存在的 id，首次保存后才能上传。 */
const NEW_COVER_HINT = "新建保存后会生成记录并进入编辑模式，之后可上传封面。"

/** 封面预检：JPG/PNG + 服务端单张上限。返回 null 表示通过，否则给出页内提示文案（句号收尾）。 */
function coverProblem(file: File): string | null {
  if (file.type !== "image/jpeg" && file.type !== "image/png") {
    return "只能上传 JPG/PNG 格式的图片。"
  }
  if (file.size > MAX_COVER_BYTES) {
    return `图片大小不能超过 ${UPLOAD_LIMIT_MB}MB。`
  }
  return null
}

/** 正文里参与摘要的可见字数：与后端 `buildSummary` 同一口径——
 *  先按落库管线渲染成 HTML，再剥标签、反转义、压缩空白。Markdown 记号
 *  不进正文，代码块与链接文字则和后端一样计入（后端只剥 HTML）。
 *
 *  注意这里数的是**字符**，服务于后端那条「正文至少 30 字」的守卫；
 *  文章眉线上的「N 字」是另一套口径（`newsWordCount`：汉字按字、拉丁按词），
 *  与公开页同一个组件、同一个读数。两者数字不同是口径不同，不是少了字，
 *  所以界面上把编辑器这一侧写成「字符」，不跟眉线的「字」混用。
 *
 *  计数对象是「保存时会真正写进库的那份正文」：旧版 HTML 且正文未改时
 *  提交的是原始 HTML，不是编辑器里的 Markdown 副本。 */
/** 正则字面量提到模块级：每次按键新建 RegExp 没有必要。 */
const WHITESPACE_RUN = /\s+/g

function visibleLength(html: string): number {
  return newsPlainText(html).replace(WHITESPACE_RUN, " ").trim().length
}

/**
 * 资讯编辑（真实端点）。
 *
 * 路由 `/admin/news/:id/edit`，`id === "new"` 为新建。编辑模式挂载时 getNews(id)
 * 灌表单，加载/失败走页内三态；取数沿用 requestSeq 递增序号挡过期响应（StrictMode
 * 双挂载下只有最后一次写 view）。
 *
 * 新建模式直接走 `POST /news/edit`：后端在 id 为空时创建记录并返回新 id
 * （NewsLifecycleService.applyEdit → create）。保存成功后用 replace 跳到
 * `/admin/news/:id/edit`，后续保存与封面上传都带 id；封面在拿到 id 前不可传。
 *
 * 保存有两条硬规矩：一是 30 字守卫（后端按剥标签后的可见文本判定，短文返回业务
 * 错误码），界面读数与守卫都按「这次要写进库的正文」的可见字符数算；二是成功留在
 * 本页用页内成功条，且回执写清这次动了哪些状态。状态下拉按后端合法迁移表收窄
 * （newsStatusOptionsForRow），并透传 note 作为审核意见 / 下架原因。清除封面把
 * coverImage 置 undefined，保存时以空串显式上送（后端 NOT_NULL 策略会丢 null，
 * 空串才会真正写入库），保存后生效。
 *
 * 标题与正文另有本机草稿保护（见 useNewsDraft）：未提交的内容不会因为会话过期
 * 或误关页面而消失，但草稿只在本机，恢复与否由用户决定。
 */
export function AdminNewsEditPage(): ReactElement {
  const { id } = useParams()
  const isNew = id === "new" || !id
  const newsId = isNew ? null : id!
  // 成功提示挂在加载层：新建保存后路由换成 /:id/edit，表单会重挂，提示不能跟着丢。
  const [success, setSuccess] = useState<string | null>(null)
  // 草稿是否有未保存修改：页头的「返回列表」与编辑器共用同一份状态。
  const [dirty, setDirty] = useState(false)

  const newsQuery = useQuery({
    queryKey: queryKeys.admin.newsDetail(newsId ?? ""),
    queryFn: () => getNews(newsId!),
    enabled: !isNew,
  })
  const newsFault = newsQuery.error ? describeError(newsQuery.error) : null

  let body: ReactElement
  if (!isNew && newsQuery.isPending) {
    body = <p className="admin-newsedit__state">正在读取资讯…</p>
  } else if (newsFault) {
    body = (
      <FaultNote
        className="admin-newsedit__fault"
        fault={fault({
          severity: "attention",
          kind: "client",
          title: newsFault.text,
          code: newsFault.code,
        })}
      />
    )
  } else {
    // 表单用 key 重挂：初值只在挂载时读一次（新建保存后换成带 id 的路由），
    // 不需要「数据回来再 setState 回填」的 effect。
    body = (
      <NewsEditor
        key={newsId ?? "new"}
        newsId={newsId}
        initial={newsQuery.data ?? null}
        success={success}
        setSuccess={setSuccess}
        dirty={dirty}
        setDirty={setDirty}
      />
    )
  }

  return (
    <div className="admin-newsedit">
      <AdminPageHead
        code="03"
        title={isNew ? "新建资讯" : "编辑资讯"}
        eyebrow="ADMIN · NEWS EDIT"
        description="标题、正文与发布设置在同一屏内完成；预览与公开页共用同一条净化管线。"
        actions={<BackButton dirty={dirty} />}
      />
      {body}
    </div>
  )
}

function BackButton({ dirty }: { dirty: boolean }): ReactElement {
  const navigate = useNavigate()
  return (
    <button
      type="button"
      className="admin-btn admin-btn--ghost admin-newsedit__back"
      onClick={() => {
        if (dirty && !window.confirm(LEAVE_CONFIRM)) return
        navigate("/admin/news")
      }}
    >
      <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
      返回列表
    </button>
  )
}

function NewsEditor(props: {
  newsId: string | null
  initial: AdminNews | null
  success: string | null
  setSuccess: (message: string | null) => void
  dirty: boolean
  setDirty: (dirty: boolean) => void
}): ReactElement {
  const { newsId, initial, success, setSuccess, dirty, setDirty } = props
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { resolvedTheme } = useTheme()
  const isNew = newsId === null
  const draftKey = newsId ?? NEW_DRAFT_KEY

  /** 进入页面时服务器给的版本：草稿比较与「哪些状态变了」都以它为基线。 */
  const [initialForm] = useState<Form>(() => {
    if (!initial) return EMPTY_FORM
    const raw = initial.content ?? ""
    const isHtml = /<[a-z][\s\S]*>/i.test(raw)
    return {
      title: initial.title ?? "",
      content: isHtml ? htmlToMarkdown(raw) : raw,
      coverImage: initial.coverImage ?? undefined,
      status: initial.status ?? undefined,
      note: initial.offlineReason ?? undefined,
    }
  })
  const [form, setForm] = useState<Form>(initialForm)
  /** 本机未提交草稿：进入页面时读一次；与服务器版本逐字相同就当没有（顺手清掉）。 */
  const [pendingDraft, setPendingDraft] = useState<NewsDraft | null>(() => {
    const stored = readNewsDraft(draftKey)
    if (!stored) return null
    const baseline = { title: initialForm.title, content: initialForm.content }
    if (!newsDraftDiffers(stored, baseline)) {
      clearNewsDraft(draftKey)
      return null
    }
    return stored
  })
  const draft = useNewsDraftPersist(
    draftKey,
    { title: form.title, content: form.content },
    { title: initialForm.title, content: initialForm.content },
  )
  /** 旧文章的原始 HTML；正文未改时原样提交，避免有损往返。 */
  const [legacyHtml] = useState<string | null>(() => {
    const raw = initial?.content ?? ""
    return /<[a-z][\s\S]*>/i.test(raw) ? raw : null
  })
  const [contentDirty, setContentDirty] = useState(false)

  const [tab, setTab] = useState<"edit" | "preview">("edit")
  const { listFocusProps, tabStopProps } = useManualTabStops(tab)
  /** 预览设备档位：桌面看整页留白，手机看 390px 下断点是否真的生效。 */
  const [device, setDevice] = useState<PreviewDevice>("desktop")
  /** 设备框的呈现状态：等比例缩放系数与缩放后的画布高度。
   *  逻辑宽度固定（桌面 1240 / 手机 390），画布装不下就整体缩小，
   *  版式仍按逻辑宽度算——不按画布宽度重排。 */
  const [frame, setFrame] = useState<{ scale: number; height: number }>({
    scale: 1,
    height: 0,
  })
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [revisionsOpen, setRevisionsOpen] = useState(false)
  const [formFault, setFormFault] = useState<ReturnType<typeof validationFault> | null>(null)
  const [actionError, setActionError] = useState<ErrorDetail | null>(null)

  const revisionsQuery = useQuery({
    queryKey: queryKeys.admin.newsRevisions(newsId ?? ""),
    queryFn: () => listNewsRevisions(newsId!),
    enabled: Boolean(newsId && revisionsOpen),
  })
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  /** 画布元素：预览区里真正可用的宽度，缩放系数按它算。 */
  const stageRef = useRef<HTMLDivElement | null>(null)
  /** 设备框元素：逻辑宽度固定，画布高度按它乘缩放系数。 */
  const deviceRef = useRef<HTMLDivElement | null>(null)
  /** 表单修订号：请求返回时只清掉「提交时的那个版本」的 dirty，不吞掉在途编辑。 */
  const revisionRef = useRef(0)

  // 未保存离开提醒：beforeunload 管「关标签 / 刷新」，捕获阶段的站点内链接
  // 管「点侧栏去别的页」。BrowserRouter 没有 useBlocker，所以只拦真实 <a href>，
  // 不伪造路由守卫，也不改写保存状态。
  // 新标签意图（修饰键点击）与指向当前路由的链接不拦——前者用户明确要开新窗口，
  // 后者的「离开」根本不成立，拦下来是假警报。
  useEffect(() => {
    if (!dirty) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    const guardLinks = (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
        return
      }
      if (!(event.target instanceof Element)) return
      const anchor = event.target.closest("a[href]")
      if (!anchor) return
      const href = anchor.getAttribute("href") ?? ""
      if (!href.startsWith("/")) return
      if (href === window.location.pathname + window.location.search) return
      if (window.confirm(LEAVE_CONFIRM)) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener("beforeunload", handler)
    document.addEventListener("click", guardLinks, true)
    return () => {
      window.removeEventListener("beforeunload", handler)
      document.removeEventListener("click", guardLinks, true)
    }
  }, [dirty])

  // 画布宽度 → 设备框的等比例缩放：画布装不下逻辑宽度时整体缩小，
  // 而不是按画布宽度重新排版——那样看到的就是另一篇文章了。
  // 画布高度同步按缩放系数收掉，缩放后不留一截空白。
  // 用 useLayoutEffect：切到预览的那一帧就量好，避免先闪一屏未缩放的高度。
  useLayoutEffect(() => {
    const stage = stageRef.current
    const frameElement = deviceRef.current
    if (!stage || !frameElement) return
    const measure = () => {
      const available = stage.clientWidth
      if (!available) return
      const scale = previewScale(available, PREVIEW_DEVICE_WIDTH[device])
      const height = Math.round(frameElement.offsetHeight * scale)
      setFrame((prev) =>
        prev.scale === scale && prev.height === height ? prev : { scale, height },
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    observer.observe(frameElement)
    return () => observer.disconnect()
  }, [tab, device])

  function patch(next: Partial<Form>) {
    revisionRef.current += 1
    setDirty(true)
    // 新修改出现后，上一次「已保存」不再是当前状态，立刻收掉成功提示。
    setSuccess(null)
    // 只有正文变了才走渲染管线重写；封面的插入也算正文变更。
    if (Object.prototype.hasOwnProperty.call(next, "content")) setContentDirty(true)
    setForm((prev) => ({ ...prev, ...next }))
  }

  /** 恢复本机草稿：正文与服务器版本不同时按 Markdown 重写（旧 HTML 的有损转换必须经用户确认）。 */
  function restoreDraft() {
    if (!pendingDraft) return
    revisionRef.current += 1
    setForm((prev) => ({ ...prev, title: pendingDraft.title, content: pendingDraft.content }))
    if (pendingDraft.content !== initialForm.content) setContentDirty(true)
    setDirty(true)
    setSuccess(null)
    setPendingDraft(null)
  }

  /** 丢弃本机草稿：只删本机副本，服务器上的文章不受影响。 */
  function discardDraft() {
    clearNewsDraft(draftKey)
    setPendingDraft(null)
  }

  // 字数走 markdown 渲染 + 剥标签，长文每次按键约 30–45ms。延迟内容让输入
  // 保持紧急优先级，读数落后一帧用户看不出来。
  const deferredContent = useDeferredValue(form.content)
  // 计数对象是「保存时会写进库的那份正文」：旧版 HTML 且正文未改时提交的是
  // 原始 HTML，读数与保存守卫都必须按它算，否则界面数字和保存结果对不上。
  const submittedPreview = legacyHtml && !contentDirty ? legacyHtml : renderNewsHtml(deferredContent)
  const contentLength = useMemo(() => visibleLength(submittedPreview), [submittedPreview])
  // 预览内容与「保存时会写进库的东西」保持一致：旧版 HTML 且正文没改时，
  // 保存提交的是原始 HTML，预览就按 HTML 渲染，避免有损往返让预览与线上不一样。
  const previewContent = legacyHtml && !contentDirty ? legacyHtml : form.content
  const previewFormat: "html" | "markdown" = legacyHtml && !contentDirty ? "html" : "markdown"
  // 摘要真实口径：后端取剥标签后正文的前 30 字。这里显示同一段文字，不另编摘要。
  const summaryText = useMemo(() => {
    // 摘要只在预览页签消费；编辑态算它就是每个按键白跑一遍 markdown + 净化。
    if (tab !== "preview") return ""
    // 旧版 HTML 原样提交时按 HTML 剥标签；Markdown 先走渲染管线再剥——两条路径
    // 都必须得到可见文字，不能把 <p> 当摘要显示出来。
    const html =
      previewFormat === "html" ? sanitizeNewsHtml(previewContent) : renderNewsHtml(previewContent)
    return newsPlainText(html).replace(/\s+/g, " ").trim().slice(0, 30)
  }, [tab, previewContent, previewFormat])
  const publishingCandidate = newsId !== null && initial?.curationCandidateId != null
    && form.status === NEWS_STATUS_PUBLISHED && initial.status !== NEWS_STATUS_PUBLISHED
  // 侧栏读数位窄：同一状态用短标签，避免「没有未保存的修改」把数字列挤歪。
  const saveStateShort = saving
    ? publishingCandidate
      ? "正在发布…"
      : "正在保存…"
    : dirty
      ? "未保存"
      : success
        ? "已保存"
        : isNew
          ? "尚未创建"
          : "已同步"
  // 保存状态只在这一处读数（工具行）。色点只是提示，颜色不是唯一信息载体：
  // 真正的状态是那行字。
  const saveStateKind = saving ? "saving" : dirty ? "dirty" : success ? "saved" : "idle"

  /** 状态读数：缺省（老数据）不冒充草稿。 */
  function statusLabel(status?: number | null): string {
    return status == null ? "未知" : newsStatusView(status).label
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setFormFault(null)
    setActionError(null)
    setSuccess(null)

    const note = (publishingCandidate ? form.publishNote : form.note)?.trim()
    if (publishingCandidate && !note) {
      setFormFault(validationFault("请输入本次发布的审核意见。"))
      return
    }

    // 正文未改时原样保留已提交的 HTML。
    const content = legacyHtml && !contentDirty ? legacyHtml : renderNewsHtml(form.content)
    const submittedContent = initial?.content ?? ""
    // 与界面读数同一个口径：数「这次要写进库的正文」的可见字符。
    // 原始 Markdown 长度不是后端的判定依据，按它放行只会把失败留到服务端。
    if (!publishingCandidate && visibleLength(content) < MIN_VISIBLE_LENGTH) {
      setFormFault(validationFault(SUMMARY_HINT))
      return
    }
    if (publishingCandidate && (
      form.title !== (initial.title ?? "")
      || (form.content !== submittedContent && content !== submittedContent)
      || (form.coverImage ?? "") !== (initial.coverImage ?? "")
    )) {
      setFormFault(validationFault("稿件有未保存的改动，请先保存并重新提交审核。"))
      return
    }

    setSaving(true)
    // 快照：保存期间用户还能继续输入，响应回来时不能把这些新修改也标成已保存。
    const submittedRevision = revisionRef.current
    try {
      let savedId: string
      if (publishingCandidate) {
        // 状态入口只发布已送审的版本，保留其正文和证据摘要。
        // 修订号取「最新的服务端数据」：发布成功后详情会被重新取回，
        // 下一次发布必须带上新版本，不能停在进入页面时的旧读数。
        const reviewedRevisionNo = initial.currentRevisionNo
        const reviewedRevisions = reviewedRevisionNo == null ? undefined : { [newsId]: reviewedRevisionNo }
        const result = await changeNewsStatusBatch([newsId], NEWS_STATUS_PUBLISHED, note, reviewedRevisions)
        if (result.succeeded !== 1) {
          setActionError({ code: null, text: result.message ?? "发布未完成，请核对稿件状态后重试。" })
          return
        }
        savedId = newsId
      } else {
        savedId = await saveNews({
          ...(newsId ? { id: newsId } : {}),
          title: form.title,
          content,
          // status 缺席时保留老数据的状态。封面清除以空串显式写入。
          ...(form.status === undefined ? {} : { status: form.status }),
          ...(note ? { note } : {}),
          coverImage: form.coverImage ?? "",
        })
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.admin.newsAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.admin.statsAll }),
      ])
      const unchanged = revisionRef.current === submittedRevision
      if (unchanged) setDirty(false)
      if (isNew) {
        // 新建后回填路由：换成带 id 的编辑路由，下一次保存与封面上传都带 id。
        // 草稿跟着换键：保存期间的新修改挂到新 id 下，回来还能恢复。
        draft.handoff()
        clearNewsDraft(draftKey)
        if (!unchanged) writeNewsDraft(savedId, { title: form.title, content: form.content })
        setSuccess(
          unchanged
            ? `已创建（${statusLabel(form.status)}），可继续上传封面或修改`
            : "已创建；保存期间的新修改尚未保存",
        )
        navigate(`/admin/news/${savedId}/edit`, { replace: true })
      } else {
        // 回执写清这次操作动了哪些状态：「保存」和「发布 / 提审」不是一回事。
        const from = statusLabel(initial?.status)
        const to = statusLabel(form.status)
        const receipt = publishingCandidate
          ? `已发布：${from} → ${to}，本次审核意见已留痕`
          : form.status !== initial?.status
            ? `已保存，发布状态：${from} → ${to}`
            : `已保存，发布状态未变（${to}）`
        setSuccess(unchanged ? receipt : `${receipt}；保存期间的新修改尚未保存`)
        // 没有在途修改才算「已落盘」；否则草稿继续保护那些还没保存的输入。
        if (unchanged) draft.clear()
      }
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setSaving(false)
    }
  }

  function onPickCover(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = "" // 允许再次选择同名文件
    if (!file || !newsId) return

    const problem = coverProblem(file)
    if (problem) {
      setFormFault(validationFault(problem))
      return
    }

    setFormFault(null)
    setActionError(null)
    setSuccess(null)
    setUploading(true)
    uploadNewsCover(newsId, file).then(
      (url) => {
        setUploading(false)
        // 封面已即时写库：只回填表单，不把 dirty 抹成 false——
        // 用户可能在等待上传时已经改了标题 / 正文，那些修改仍未保存。
        setForm((prev) => ({ ...prev, coverImage: url }))
        setSuccess("封面已更新")
      },
      (cause) => {
        setUploading(false)
        setActionError(describeError(cause))
      },
    )
  }

  function clearCover() {
    // 置 undefined 表示「清除意图」；保存时 onSubmit 把它序列化成空串上送
    // （coverImage: form.coverImage ?? ""），空串非 null、能过后端 NOT_NULL
    // 策略写进 UPDATE SET，真正把旧封面从库里抹掉。
    patch({ coverImage: undefined })
    setFormFault(null)
    setActionError(null)
    setSuccess("封面已清除，保存后生效")
  }

  function insertCoverIntoContent() {
    if (!form.coverImage) return
    patch({ content: `${form.content}\n\n![封面](${form.coverImage})\n` })
    setTab("edit")
  }

  return (
    <>
    <form className="admin-newsedit__form" onSubmit={onSubmit}>
      <Tabs.Root
        value={tab}
        onValueChange={setTab}
        className={`admin-newsedit__workspace${
          tab === "preview" ? " admin-newsedit__workspace--preview" : ""
        }`}
      >
        <div className="admin-newsedit__main">
          {/* 工具行：编辑 / 预览 tab + 保存态 + 主保存。 */}
          <div className="admin-newsedit__topbar">
            <Tabs.List className="admin-newsedit__tabs" aria-label="编辑视图" {...listFocusProps}>
              <Tabs.Tab
                type="button"
                value="edit"
                className="admin-newsedit__tab num"
                {...tabStopProps("edit")}
              >
                编辑
              </Tabs.Tab>
              <Tabs.Tab
                type="button"
                value="preview"
                className="admin-newsedit__tab num"
                {...tabStopProps("preview")}
              >
                预览
              </Tabs.Tab>
            </Tabs.List>

            {/* 保存状态读数：色点 + 文字。这一处是全页唯一的保存状态读数，
                右侧栏不再重复一份（重复的读数会让人以为有两个状态）。 */}
            <span className="admin-newsedit__save-state" role="status" aria-live="polite">
              <span
                className="admin-newsedit__dot"
                data-state={saveStateKind}
                aria-hidden="true"
              />
              {saveStateShort}
            </span>

            <button
              className="admin-btn admin-btn--primary admin-newsedit__save"
              type="submit"
              disabled={saving}
            >
              {saving ? (
                publishingCandidate ? (
                  "正在发布…"
                ) : (
                  "正在保存…"
                )
              ) : publishingCandidate ? (
                <>
                  <Send size={14} strokeWidth={2} aria-hidden="true" />
                  发布
                </>
              ) : isNew ? (
                <>
                  <Check size={14} strokeWidth={2} aria-hidden="true" />
                  创建
                </>
              ) : (
                <>
                  <Save size={14} strokeWidth={2} aria-hidden="true" />
                  保存
                </>
              )}
            </button>
          </div>

          {/* 本机草稿：会话过期、误关页面后回来，先问要不要恢复，不静默覆盖当前正文。 */}
          {pendingDraft ? (
            <div className="admin-newsedit__draft" role="status">
              <p className="admin-newsedit__draft-text">
                本机存有一份未提交的草稿（{new Date(pendingDraft.savedAt).toLocaleString("zh-CN")}
                {" "}保存），与服务器上的版本不同。
              </p>
              <div className="admin-newsedit__draft-actions">
                <button
                  type="button"
                  className="admin-btn admin-btn--primary admin-btn--sm"
                  onClick={restoreDraft}
                >
                  恢复草稿
                </button>
                <button
                  type="button"
                  className="admin-btn admin-btn--ghost admin-btn--sm"
                  onClick={discardDraft}
                >
                  丢弃草稿
                </button>
              </div>
            </div>
          ) : null}

          {/* 新建模式：先落库拿 id，才能上传封面。 */}
          {isNew ? (
            <p className="admin-newsedit__guide num">{NEW_COVER_HINT}</p>
          ) : null}

          {legacyHtml ? (
            <p className="admin-newsedit__guide num">
              本文为旧版 HTML，正文已转换为 Markdown 供编辑；一旦修改并保存，将以 Markdown 重写正文。
            </p>
          ) : null}

          {formFault ? (
            <FaultNote className="admin-newsedit__fault" fault={formFault} variant="field" />
          ) : null}
          {actionError ? (
            <FaultNote
              className="admin-newsedit__fault"
              fault={fault({
                severity: "attention",
                kind: "client",
                title: actionError.text,
                code: actionError.code,
              })}
            />
          ) : null}
          {success ? (
            <FaultNote
              className="admin-newsedit__fault"
              fault={infoFault(success)}
              variant="field"
            />
          ) : null}

          <label className="admin-newsedit__field">
            <span className="admin-newsedit__label">标题 · TITLE</span>
            <input
              className="admin-newsedit__input admin-newsedit__input--title"
              type="text"
              value={form.title}
              onChange={(event) => patch({ title: event.target.value })}
              placeholder="输入文章标题…"
              aria-label="标题"
            />
          </label>

          <div className="admin-newsedit__editor" data-color-mode={resolvedTheme}>
            <div className="admin-newsedit__editor-head">
              <span className="admin-newsedit__label">正文 · MARKDOWN</span>
              <span
                className="admin-newsedit__editor-count num"
                title="可见字符（含标点与空格）· 后端「正文至少 30 字符」的保存校验按这个口径数"
              >
                {contentLength} 字符 · 摘要取前 30 字符
              </span>
            </div>
            <Tabs.Panel value="edit">
              <Suspense
                fallback={
                  <div
                    className="admin-newsedit__editor-loading"
                    role="status"
                    aria-live="polite"
                  >
                    正在加载正文编辑器…
                  </div>
                }
              >
                <NewsMarkdownEditor
                  value={form.content}
                  onChange={(value) => {
                    patch({ content: value })
                  }}
                />
              </Suspense>
            </Tabs.Panel>
            <Tabs.Panel value="preview" className="admin-newsedit__preview">
                <div className="admin-newsedit__preview-bar">
                  <p className="admin-newsedit__preview-note num">
                    {/* 拼成一段字符串：JSX 换行会被折叠成空格，渲染出「； 」这种断句。 */}
                    {[
                      "预览 · 与公开页同一组件",
                      "不会保存，也不会改变发布状态",
                      "预览时收起发布设置栏（保存按钮在顶部工具行）",
                      dirty ? "当前有未保存修改" : "",
                    ]
                      .filter(Boolean)
                      .join("；")}
                  </p>
                  <span className="admin-newsedit__preview-viewport num">
                    {/* 纵向按声明的模拟高度排版，写明，免得读成「访客看到的就是这个」。
                        宽度写的是逻辑宽度（排版按它算）；画布装不下时说明缩放比例。 */}
                    {`模拟视口 ${PREVIEW_DEVICE_WIDTH[device]} × ${
                      PREVIEW_DEVICE_HEIGHT[device]
                    }（纵向按此高度排版）`}
                    {frame.scale < 1
                      ? ` · 画布放不下，按 ${Math.round(frame.scale * 100)}% 等比呈现`
                      : ""}
                  </span>
                  <div
                    className="admin-newsedit__device-toggle"
                    role="group"
                    aria-label="预览设备"
                  >
                    <button
                      type="button"
                      className="admin-newsedit__device-btn num"
                      aria-pressed={device === "desktop"}
                      onClick={() => setDevice("desktop")}
                    >
                      <Monitor size={13} strokeWidth={2} aria-hidden="true" />
                      桌面
                    </button>
                    <button
                      type="button"
                      className="admin-newsedit__device-btn num"
                      aria-pressed={device === "mobile"}
                      onClick={() => setDevice("mobile")}
                    >
                      <Smartphone size={13} strokeWidth={2} aria-hidden="true" />
                      手机
                    </button>
                  </div>
                </div>

                <p className="admin-newsedit__preview-summary num">
                  <span>保存后摘要（前 30 字符）</span>
                  <span>
                    {summaryText.length >= 30
                      ? summaryText
                      : "正文不足 30 个字符，保存会被拒绝"}
                  </span>
                  {initial?.summary && initial.summary !== summaryText ? (
                    <span className="admin-newsedit__preview-summary-old">
                      库里当前摘要：{initial.summary}
                    </span>
                  ) : null}
                </p>

                {/* 画布 = 预览真正可用的宽度；设备框在画布里按逻辑宽度等比缩放。
                    高度由脚本按缩放系数收掉，免得缩放后下面留一截空白。 */}
                <div
                  ref={stageRef}
                  className="admin-newsedit__preview-stage"
                  style={frame.height > 0 ? { height: frame.height } : undefined}
                >
                  <div
                    ref={deviceRef}
                    className={`admin-newsedit__device admin-newsedit__device--${device}`}
                    style={
                      {
                        // 逻辑宽度与模拟视口高度由这里注入：CSS 只消费，不另存一份，
                        // 免得「设备框多宽」这件事有两个真源。
                        "--news-preview-logical-width": `${PREVIEW_DEVICE_WIDTH[device]}px`,
                        "--news-sim-vh": `${PREVIEW_DEVICE_HEIGHT[device]}px`,
                        "--news-preview-scale": frame.scale,
                      } as CSSProperties
                    }
                  >
                    <div className="admin-newsedit__device-page is-brand-page">
                      <NewsArticleView
                        article={{
                          title: form.title,
                          content: previewContent,
                          coverImage: form.coverImage,
                          author: initial?.author,
                          publishTime: initial?.publishTime,
                        }}
                        contentFormat={previewFormat}
                        authorFallback="未署名"
                        headingLevel={2}
                        kicker={
                          // 只有「已发布」的文章才真的在公开页上；草稿 / 待审核 /
                          // 下架即使带着 publishTime 也不会出现，不能让它冒充已上线。
                          initial?.status === 1
                            ? undefined
                            : "预览稿 · 尚未发布，公开页不会出现"
                        }
                      />
                    </div>
                  </div>
                </div>
            </Tabs.Panel>
            <p className="admin-newsedit__editor-hint">
              <span>Markdown · 支持标题 / 粗斜体 / 链接 / 列表 / 引用 / 代码块</span>
              <span>Ctrl+Z 撤销 · Ctrl+Shift+Z 重做</span>
              {/* 两套口径都是真读数，差在哪要写在界面上（不只藏在 title 里）。 */}
              <span>
                「字符」= 可见字符数（含标点与空格），服务于「正文至少 30 字符」的保存校验；
                文章眉线的「字」是另一套口径（汉字按字、拉丁按词）
              </span>
            </p>
          </div>
        </div>

        <aside className="admin-newsedit__rail" aria-label="发布设置">
          <section className="admin-newsedit__rail-group">
            <h2 className="admin-newsedit__rail-title">发布设置</h2>
            <label className="admin-newsedit__field">
              <span className="admin-newsedit__label">发布状态 · STATUS</span>
              <select
                className="admin-newsedit__select"
                value={form.status ?? ""}
                onChange={(event) =>
                  patch({
                    status:
                      event.target.value === ""
                        ? undefined
                        : Number(event.target.value),
                    publishNote: undefined,
                  })
                }
                aria-label="发布状态"
              >
                {/* 后端没给状态时（老数据）留一条只读占位，保存仍省略该键。 */}
                {form.status === undefined ? (
                  <option value="">未知（保存时保持原值）</option>
                ) : null}
                {/* 绑定精选候选的草稿不能直接发布（后端要求先经待审核并写审核意见），
                    下拉里不提供这条注定被拒的路。 */}
                {newsStatusOptionsForRow(isNew ? form.status : initial?.status, initial?.curationCandidateId).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-newsedit__field">
              <span className="admin-newsedit__label">
                {publishingCandidate ? "本次审核意见（必填）" : "审核意见 / 下架原因 · NOTE"}
              </span>
              <input
                className="admin-newsedit__input"
                type="text"
                value={(publishingCandidate ? form.publishNote : form.note) ?? ""}
                maxLength={200}
                onChange={(event) => patch(publishingCandidate
                  ? { publishNote: event.target.value }
                  : { note: event.target.value })}
                placeholder="状态变更时写入审核留痕"
                aria-label={publishingCandidate ? "本次审核意见（必填）" : "审核意见或下架原因"}
                aria-required={publishingCandidate || undefined}
              />
            </label>
          </section>

          <section className="admin-newsedit__cover" aria-label="封面图片">
            <h2 className="admin-newsedit__rail-title">封面 · COVER</h2>
            <div className="admin-newsedit__cover-row">
              {form.coverImage ? (
                <img
                  className="admin-newsedit__cover-thumb"
                  src={form.coverImage}
                  alt="资讯封面"
                />
              ) : (
                <span className="admin-newsedit__cover-empty num" aria-hidden="true">
                  暂无封面
                </span>
              )}
              <div className="admin-newsedit__cover-actions">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={COVER_ACCEPT}
                  className="admin-newsedit__file-input"
                  onChange={onPickCover}
                  aria-label="选择封面图片"
                />
                <button
                  type="button"
                  className="admin-btn admin-btn--ghost admin-btn--sm"
                  disabled={isNew || uploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={13} strokeWidth={2} aria-hidden="true" />
                  {uploading ? "上传中…" : form.coverImage ? "更换" : "上传封面"}
                </button>
                {form.coverImage ? (
                  <>
                    <button
                      type="button"
                      className="admin-btn admin-btn--ghost admin-btn--sm"
                      disabled={isNew}
                      onClick={insertCoverIntoContent}
                    >
                      <ImagePlus size={13} strokeWidth={2} aria-hidden="true" />
                      插入正文
                    </button>
                    <button
                      type="button"
                      className="admin-btn admin-btn--ghost admin-btn--sm"
                      disabled={isNew}
                      onClick={clearCover}
                    >
                      <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                      清除
                    </button>
                  </>
                ) : null}
                <span className="admin-newsedit__cover-hint num">JPG / PNG · ≤{UPLOAD_LIMIT_MB}MB</span>
              </div>
            </div>
          </section>

          <div className="admin-newsedit__meta-list">
            <div className="admin-newsedit__meta-row">
              <span>正文字符</span>
              <b className="num">{contentLength}</b>
            </div>
            <div className="admin-newsedit__meta-row">
              <span>摘要长度</span>
              <b className="num">
                {contentLength >= 30 ? "30 字符" : "不足 30 字符"}
              </b>
            </div>
          </div>

          {!isNew && newsId ? (
            <section className="admin-newsedit__provenance" aria-label="证据溯源与修订">
              <h2 className="admin-newsedit__rail-title">证据溯源与修订 · PROVENANCE</h2>
              <div className="admin-newsedit__provrow">
                <span className="admin-newsedit__provkey">候选绑定</span>
                <span className="admin-newsedit__provval">
                  {initial?.curationCandidateId ? `#${initial.curationCandidateId}` : "手工撰写"}
                </span>
              </div>
              {initial?.materialRevisionId ? (
                <div className="admin-newsedit__provrow">
                  <span className="admin-newsedit__provkey">资料修订</span>
                  <span className="admin-newsedit__provval">#{initial.materialRevisionId}</span>
                </div>
              ) : null}
              {initial?.evidenceSnapshotSha256 ? (
                <div className="admin-newsedit__provrow">
                  <span className="admin-newsedit__provkey">快照摘要</span>
                  <span
                    className="admin-newsedit__provval"
                    title={initial.evidenceSnapshotSha256}
                  >
                    {`${initial.evidenceSnapshotSha256.slice(0, 12)}…`}
                  </span>
                </div>
              ) : null}
              <div className="admin-newsedit__provrow">
                <span className="admin-newsedit__provkey">当前 / 已发修订</span>
                <span className="admin-newsedit__provval">
                  {initial?.currentRevisionNo ?? "—"} / {initial?.publishedRevisionNo ?? "—"}
                </span>
              </div>
              <button
                type="button"
                className="admin-btn admin-btn--ghost admin-btn--sm"
                onClick={() => setRevisionsOpen(true)}
              >
                <History size={13} strokeWidth={2} aria-hidden="true" />
                查看修订历史
              </button>
            </section>
          ) : null}

          <p className="admin-newsedit__footer num">{SUMMARY_HINT}</p>
        </aside>
      </Tabs.Root>
    </form>

    <Drawer
      open={revisionsOpen}
      title="内容修订历史"
      size="workspace"
      onClose={() => setRevisionsOpen(false)}
    >
      {revisionsQuery.isPending ? (
        <p className="admin-workbench__note">正在读取修订历史…</p>
      ) : revisionsQuery.error ? (
        <FaultNote
          fault={fault({
            severity: "attention",
            kind: "client",
            title: describeError(revisionsQuery.error).text,
            code: describeError(revisionsQuery.error).code,
          })}
        />
      ) : (revisionsQuery.data ?? []).length === 0 ? (
        <p className="admin-workbench__note">暂无不可变内容修订记录。</p>
      ) : (
        <ul className="admin-workbench__revlist">
          {(revisionsQuery.data ?? []).map((rev) => {
            const statusView = newsStatusView(rev.status)
            return (
              <li
                key={rev.id ?? String(rev.revisionNo)}
                className="admin-workbench__revcard"
              >
                <div className="admin-workbench__sourcehead">
                  <span className="admin-workbench__mono">
                    v{rev.revisionNo ?? "?"} · {revisionActionLabel(rev.action)}
                  </span>
                  <RiskTag risk={statusView.risk}>{statusView.label}</RiskTag>
                </div>
                <div className="admin-workbench__mono">
                  {formatTimestamp(rev.createdAt ?? undefined)} · {rev.actorRole ? userRoleView(rev.actorRole).label : "—"}
                </div>
                {rev.reviewNote ? (
                  <p className="admin-workbench__note">变更/审核说明：{rev.reviewNote}</p>
                ) : null}
                {rev.contentSha256 ? (
                  <div className="admin-workbench__mono" title={rev.contentSha256}>
                    正文哈希：{rev.contentSha256.slice(0, 12)}…
                  </div>
                ) : null}
                {rev.evidenceSnapshotJson ? (
                  <details>
                    <summary className="admin-workbench__mono">冻结证据快照</summary>
                    <pre className="admin-workbench__pre">{rev.evidenceSnapshotJson}</pre>
                  </details>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </Drawer>
    </>
  )
}

export default AdminNewsEditPage
