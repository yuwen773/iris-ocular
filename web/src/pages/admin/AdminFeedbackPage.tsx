import "@/styles/admin-feedback.css"

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "react-router-dom"
import { FileText, MessageSquareText, RotateCcw } from "lucide-react"

import { useMediaQuery } from "@/lib/useMediaQuery"

import { AdminEmpty } from "@/components/admin/AdminEmpty"
import { AdminPageHead } from "@/components/admin/AdminPageHead"
import { DataTable, type Column } from "@/components/admin/DataTable"
import { FilterActions } from "@/components/admin/FilterActions"
import { Modal } from "@/components/admin/Modal"
import { RowMenu } from "@/components/admin/RowMenu"
import { RiskTag } from "@/components/RiskTag"
import { FaultNote, useFault } from "@/components/fault"
import { IrisFormAlert } from "@/components/system/IrisFormAlert"
import { useListWorkspace } from "@/hooks/useListWorkspace"
import {
  adminUserFeedbackAttachmentUrl,
  changeUserFeedbackStatus,
  listAdminUserFeedback,
  replyUserFeedback,
  userFeedbackPendingCount,
  type AdminFeedback,
  type AdminFeedbackQuery,
} from "@/lib/adminApi"
import { describeError, type ErrorDetail } from "@/lib/api"
import { formatStatNumber } from "@/lib/adminDomain"
import { formatTimestamp } from "@/lib/domain"
import { fault, faultFromError, infoFault, validationFault, type Fault } from "@/lib/faults"
import { queryKeys } from "@/lib/queryKeys"
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_STATUSES,
  FEEDBACK_TEXT_LIMIT,
  feedbackCategoryLabel,
  feedbackIsClosed,
  feedbackNextStatuses,
  feedbackStatusLabel,
  feedbackStatusRisk,
  feedbackTargetLabel,
} from "@/lib/userFeedbackDomain"

const CATEGORY_FILTERS = [
  { value: "", label: "全部" },
  ...FEEDBACK_CATEGORIES.map((category) => ({ value: category.value, label: category.label })),
]

const STATUS_FILTERS = [
  { value: "", label: "全部" },
  ...FEEDBACK_STATUSES.map((status) => ({ value: status.value, label: status.label })),
]

const CONTENT_LIMIT = 64
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

type Query = {
  category: string
  status: string
  keyword: string
  startDate: string
  endDate: string
}

/** URL → 已应用筛选。非法值（分类 / 状态不在枚举里、日期不是 YYYY-MM-DD）按未设置处理。 */
function readFilterQuery(searchParams: URLSearchParams): Query {
  const category = searchParams.get("category") ?? ""
  const status = searchParams.get("status") ?? ""
  const startDate = searchParams.get("startDate") ?? ""
  const endDate = searchParams.get("endDate") ?? ""
  return {
    category: FEEDBACK_CATEGORIES.some((option) => option.value === category) ? category : "",
    status: FEEDBACK_STATUSES.some((option) => option.value === status) ? status : "",
    keyword: (searchParams.get("keyword") ?? "").trim(),
    startDate: DATE_ONLY.test(startDate) ? startDate : "",
    endDate: DATE_ONLY.test(endDate) ? endDate : "",
  }
}

/** 已应用筛选 → URL 参数（空值不占位）。 */
function filterToParams(query: Query): Record<string, string> {
  return {
    ...(query.category ? { category: query.category } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.keyword ? { keyword: query.keyword } : {}),
    ...(query.startDate ? { startDate: query.startDate } : {}),
    ...(query.endDate ? { endDate: query.endDate } : {}),
  }
}

/** 已结案时告诉用户该按哪个真实存在的按钮重开，而不是指向一个没渲染的「重新打开」。 */
function reopenHint(status?: string | null): string {
  const next = feedbackNextStatuses(status)
  if (next.length === 0) {
    return "已结案：当前状态没有可用的重开动作，刷新后再看。"
  }
  const controls = next.map((value) => `「标记为${feedbackStatusLabel(value)}」`).join("或")
  return `已结案：先${controls}才能继续回复。`
}

function truncate(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit)}…` : value
}

function Fact({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }): ReactElement {
  return (
    <div className="admin-feedback__fact">
      <dt className="admin-feedback__fact-label">{label}</dt>
      <dd className={"admin-feedback__fact-value" + (mono ? " num" : "")}>{value}</dd>
    </div>
  )
}

/**
 * 意见反馈（Management，管理端工作台）。
 *
 * <p>台账 + 详情 + 状态流转 + 回复，闭环落在这一页。反馈是**产品意见通道**，
 * 不是医疗记录（见 `GLOSSARY.md`）：它不进入判读统计、复核队列与数据分析口径，
 * 页面也不提供任何改写医学结论的动作。
 *
 * <p>状态迁移只在当前状态允许的目标里出按钮（后端仍是裁决者，40900 = 别人先改过）。
 * 标记「已解决」前必须有一句回复：结论不能只是一个状态码。
 */
export function AdminFeedbackPage(): ReactElement {
  const queryClient = useQueryClient()
  const { push } = useFault()

  /* ── 筛选 ─────────────────────────────────────────────── */
  // 筛选以 URL search params 为真源：刷新、前进 / 后退、从别处带条件进来，都还原同一份条件。
  const [searchParams, setSearchParams] = useSearchParams()
  const query = useMemo(() => readFilterQuery(searchParams), [searchParams])
  // 输入草稿与「已应用的查询」分开：打字不触发请求，回车 / 查询按钮才提交。
  const [keywordDraft, setKeywordDraft] = useState(query.keyword)
  const [startDraft, setStartDraft] = useState(query.startDate)
  const [endDraft, setEndDraft] = useState(query.endDate)

  const {
    page,
    sort,
    applyFilter,
    resetFilters,
    changePage,
    changeSort,
  } = useListWorkspace()

  // URL 是筛选的真源：查询、清空、浏览器前进 / 后退都从这里回填表单与分页。
  // 只在筛选键真的变化时同步（并回第一页）；挂载时页面本来就是第 1 页，不重复 setState。
  const filterKey = [
    query.category,
    query.status,
    query.keyword,
    query.startDate,
    query.endDate,
  ].join("|")
  const syncedFilterKey = useRef<string | null>(null)
  useEffect(() => {
    if (syncedFilterKey.current === filterKey) return
    const shouldReset = syncedFilterKey.current !== null
    syncedFilterKey.current = filterKey
    setKeywordDraft(query.keyword)
    setStartDraft(query.startDate)
    setEndDraft(query.endDate)
    if (shouldReset) applyFilter()
  }, [filterKey, query.keyword, query.startDate, query.endDate, applyFilter])

  const { current, pageSize } = page
  const params = useMemo<AdminFeedbackQuery>(
    () => ({
      current,
      pageSize,
      ...(query.category ? { category: query.category } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.keyword ? { keyword: query.keyword } : {}),
      ...(query.startDate ? { startDate: query.startDate } : {}),
      ...(query.endDate ? { endDate: query.endDate } : {}),
      ...(sort ? { sortField: sort.field, sortOrder: sort.order } : {}),
    }),
    [current, pageSize, query, sort],
  )

  const listQuery = useQuery({
    queryKey: queryKeys.admin.feedback(params),
    queryFn: () => listAdminUserFeedback(params),
  })
  const listFault = listQuery.error ? describeError(listQuery.error) : null

  /** 待处理数：侧栏 / 页头的读数。读不到时显示「—」，不补成 0。 */
  const pendingQuery = useQuery({
    queryKey: queryKeys.admin.feedbackPendingCount,
    queryFn: userFeedbackPendingCount,
  })

  const [actionError, setActionError] = useState<ErrorDetail | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const refreshFeedback = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.feedbackAll }),
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.feedbackPendingCount }),
    ])

  function onSearch(event: FormEvent) {
    event.preventDefault()
    setActionError(null)
    applyFilter()
    setSearchParams(
      filterToParams({
        ...query,
        keyword: keywordDraft.trim(),
        startDate: startDraft,
        endDate: endDraft,
      }),
    )
  }

  function onReset() {
    setKeywordDraft("")
    setStartDraft("")
    setEndDraft("")
    setActionError(null)
    setSearchParams({})
    resetFilters()
  }

  /** 枚举筛选点一下即生效，与文本 / 日期字段的「查询」分工一致。 */
  function applyCategory(value: string) {
    setActionError(null)
    applyFilter()
    setSearchParams(filterToParams({ ...query, category: value }))
  }

  function applyStatusFilter(value: string) {
    setActionError(null)
    applyFilter()
    setSearchParams(filterToParams({ ...query, status: value }))
  }

  /* ── 详情 / 回复 / 状态流转 ───────────────────────────── */
  const [detail, setDetail] = useState<AdminFeedback | null>(null)
  const [replyDraft, setReplyDraft] = useState("")
  // 按反馈 id 记住尚未发送的回复草稿：关弹窗、切开列表都不丢，发送成功才清。
  // 只活在当前页面会话里——这不是后端草稿箱，刷新页面不该让它冒充「已保存」。
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [detailStatusConfirm, setDetailStatusConfirm] = useState<string | null>(null)
  const [rowStatusConfirm, setRowStatusConfirm] = useState<{
    row: AdminFeedback
    target: string
  } | null>(null)
  const [modalFault, setModalFault] = useState<Fault | null>(null)
  const [busy, setBusy] = useState(false)
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null)
  const [attachmentBusy, setAttachmentBusy] = useState(false)

  function openDetail(row: AdminFeedback) {
    setActionError(null)
    setModalFault(null)
    setAttachmentUrl(null)
    setDetailStatusConfirm(null)
    setDetail(row)
    // 有本机草稿就恢复它；服务器上已发出的回复只是基线。
    setReplyDraft(replyDrafts[row.id] ?? row.reply ?? "")
  }

  function updateReplyDraft(value: string) {
    if (!detail) return
    setReplyDraft(value)
    setReplyDrafts((prev) => ({ ...prev, [detail.id]: value }))
  }

  function forgetReplyDraft(id: string) {
    setReplyDrafts((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  function closeDetail() {
    if (busy) return
    // 草稿不随弹窗关闭消失；关的时候明说一句，下次打开还能接着写。
    const id = detail?.id
    if (id != null) {
      const retained = replyDrafts[id]
      if (retained !== undefined && retained !== (detail?.reply ?? "")) {
        push(infoFault("回复草稿已保留，下次打开这条反馈可以继续写。"))
      }
    }
    setDetail(null)
    setModalFault(null)
    setDetailStatusConfirm(null)
  }

  async function openAttachment() {
    if (!detail || attachmentBusy) return
    setAttachmentBusy(true)
    setModalFault(null)
    try {
      setAttachmentUrl(await adminUserFeedbackAttachmentUrl(detail.id))
    } catch (cause) {
      setModalFault(faultFromError(cause, { intent: "load" }))
    } finally {
      setAttachmentBusy(false)
    }
  }

  async function sendReply() {
    if (!detail || busy) return
    const reply = replyDraft.trim()
    if (!reply) {
      setModalFault(validationFault("回复不能是空的——用户要读到一句人话。"))
      return
    }
    setBusy(true)
    setModalFault(null)
    try {
      const next = await replyUserFeedback(detail.id, reply)
      setDetail(next)
      setReplyDraft(next.reply ?? "")
      forgetReplyDraft(next.id)
      // 成功回执走浮条：页内提示会被详情弹窗盖住。
      push(infoFault("回复已发送，用户会在「我的反馈」里读到。"))
      await refreshFeedback()
    } catch (cause) {
      setModalFault(faultFromError(cause, { intent: "generic" }))
    } finally {
      setBusy(false)
    }
  }

  async function applyStatus(target: string) {
    if (!detail || busy) return
    const reply = replyDraft.trim()
    if (target === "RESOLVED" && !reply && !detail.reply) {
      setModalFault(validationFault("标记已解决前，先写一句回复给用户。"))
      return
    }
    setBusy(true)
    setModalFault(null)
    setDetailStatusConfirm(null)
    try {
      // 只有「标记已解决」把回复一起写入；其余迁移不顺手覆盖已发出去的回复。
      const next = await changeUserFeedbackStatus(
        detail.id,
        target,
        target === "RESOLVED" ? reply || undefined : undefined,
      )
      setDetail(next)
      if (target === "RESOLVED") {
        setReplyDraft(next.reply ?? "")
        forgetReplyDraft(next.id)
      }
      // 未发送的回复草稿在非「已解决」迁移后仍留在输入框里，输入内容不被状态切换冲掉。
      push(infoFault(`已标记为「${feedbackStatusLabel(target)}」，状态与处理时间已更新。`))
      await refreshFeedback()
    } catch (cause) {
      setModalFault(faultFromError(cause, { intent: "generic" }))
    } finally {
      setBusy(false)
    }
  }

  /** 「已忽略」是静默结案：不弹确认就等于一次误点把反馈关了，用户还收不到任何回复。 */
  function requestDetailStatus(target: string) {
    if (target === "IGNORED") {
      setDetailStatusConfirm(target)
      return
    }
    void applyStatus(target)
  }

  /** 行内快速迁移：只做不需要回复的动作（「标记已解决」留在详情里）。 */
  function requestQuickChange(row: AdminFeedback, target: string) {
    if (target === "IGNORED") {
      setRowStatusConfirm({ row, target })
      return
    }
    void quickChange(row, target)
  }

  async function quickChange(row: AdminFeedback, target: string) {
    if (busyId) return
    setBusyId(row.id)
    setActionError(null)
    try {
      await changeUserFeedbackStatus(row.id, target)
      push(infoFault(`已把用户「${row.userName || "未知用户"}」的反馈标记为「${feedbackStatusLabel(target)}」。`))
      await refreshFeedback()
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setBusyId(null)
    }
  }

  function closeRowStatusConfirm() {
    if (busyId) return
    setRowStatusConfirm(null)
  }

  async function confirmRowStatusChange() {
    const target = rowStatusConfirm
    if (!target || busyId) return
    setRowStatusConfirm(null)
    await quickChange(target.row, target.target)
  }

  /* ── 表格 ─────────────────────────────────────────────── */
  const columns: Column<AdminFeedback>[] = [
    {
      key: "category",
      title: "分类",
      width: "132px",
      render: (row) => (
        <span className="admin-feedback__category">
          <span className="admin-feedback__category-name">{feedbackCategoryLabel(row.category)}</span>
          <span className="admin-feedback__category-sub" title={row.targetId ?? undefined}>
            {feedbackTargetLabel(row.targetType, row.targetId)}
          </span>
        </span>
      ),
    },
    {
      key: "content",
      title: "内容",
      width: "260px",
      render: (row) => (
        <span className="admin-feedback__content" title={row.content ?? undefined}>
          {truncate(row.content ?? "", CONTENT_LIMIT)}
        </span>
      ),
    },
    {
      key: "userName",
      title: "提交人",
      width: "112px",
      render: (row) => (
        <span className="admin-feedback__user" title={row.userName ?? undefined}>
          {row.userName || "未知用户"}
        </span>
      ),
    },
    {
      key: "status",
      title: "状态",
      width: "104px",
      sortable: true,
      render: (row) => (
        <RiskTag risk={feedbackStatusRisk(row.status)}>{feedbackStatusLabel(row.status)}</RiskTag>
      ),
    },
    {
      key: "createTime",
      title: "提交时间",
      width: "156px",
      mono: true,
      sortable: true,
      render: (row) => formatTimestamp(row.createTime),
    },
    {
      key: "action",
      title: "操作",
      width: "132px",
      render: (row) => (
        <div className="admin-dt__row-actions">
          <button
            type="button"
            className="admin-btn admin-btn--primary admin-feedback__rowaction"
            onClick={() => openDetail(row)}
          >
            <FileText size={14} strokeWidth={2} aria-hidden="true" />
            详情
          </button>
          {/* 状态未知（旧数据 / 响应漂移）时不给菜单：空菜单比「点了没反应」更诚实。 */}
          {feedbackNextStatuses(row.status).some((status) => status !== "RESOLVED") ? (
            <RowMenu
              label={`更多反馈操作：${truncate(row.content ?? "", 16) || feedbackCategoryLabel(row.category)}`}
              items={feedbackNextStatuses(row.status)
                .filter((status) => status !== "RESOLVED")
                .map((status) => ({
                  label: `标记为${feedbackStatusLabel(status)}`,
                  icon:
                    status === "PENDING" ? (
                      <RotateCcw size={14} strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <MessageSquareText size={14} strokeWidth={2} aria-hidden="true" />
                    ),
                  disabled: busyId === row.id,
                  onSelect: () => requestQuickChange(row, status),
                }))}
            />
          ) : null}
        </div>
      ),
    },
  ]

  const rows = listQuery.data?.records
  const total = listQuery.data?.total ?? 0
  const activeFilters =
    (query.category ? 1 : 0) +
    (query.status ? 1 : 0) +
    (query.keyword ? 1 : 0) +
    (query.startDate ? 1 : 0) +
    (query.endDate ? 1 : 0)

  // 草稿里有几项还没按「查询」提交：状态 / 分类 chip 即时生效，关键词与日期不即时。
  // 打完字看到列表没变，必须当场说清「还没生效」。
  const pendingFilterCount = [
    keywordDraft.trim() !== query.keyword,
    startDraft !== query.startDate,
    endDraft !== query.endDate,
  ].filter(Boolean).length

  // 本机草稿与服务器上已发出的回复不同：提示用户它不是「已保存」，发送成功才清。
  const retainedReplyDraft = detail != null
    && replyDrafts[detail.id] !== undefined
    && replyDrafts[detail.id] !== (detail.reply ?? "")

  // 新代码只用 390 / 768 / 900（web/DESIGN.md），这里与筛选区 CSS 同档。
  const compact = useMediaQuery("(max-width: 768px)")
  const [filtersOpen, setFiltersOpen] = useState(false)
  const showFields = !compact || filtersOpen

  return (
    <div className="admin-feedback">
      <AdminPageHead
        code="07"
        title="意见反馈"
        eyebrow="ADMIN · FEEDBACK"
        description="用户提交的产品意见与处理闭环。反馈不是医疗记录：它不进入判读统计、复核队列与数据分析口径。"
        meta={
          <>
            <span className="admin-filter__note num">
              {pendingQuery.data !== undefined
                ? `待处理 ${formatStatNumber(pendingQuery.data)} 条`
                : "待处理数读取中"}
            </span>
            <span className="admin-filter__note num">
              {listQuery.data ? `共 ${formatStatNumber(total)} 条` : "总数读取中"}
            </span>
          </>
        }
      />

      <section className="admin-filter" aria-label="反馈筛选">
        <form className="admin-feedback__form" onSubmit={onSearch}>
          <div className="admin-filter__head">
            <h2 className="admin-filter__title">筛选</h2>
            {activeFilters > 0 ? (
              <span className="admin-filter__count num">已应用 {activeFilters} 项</span>
            ) : null}
            <FilterActions
              compact={compact}
              filtersOpen={filtersOpen}
              activeFilters={activeFilters}
              pendingCount={pendingFilterCount}
              onToggle={() => setFiltersOpen((open) => !open)}
              onReset={onReset}
            />
          </div>

          <div className="admin-ledger__group">
            <span className="admin-ledger__grouplabel" id="admin-feedback-status-label">
              状态 · STATUS
            </span>
            <div
              className="admin-ledger__chips"
              role="group"
              aria-labelledby="admin-feedback-status-label"
            >
              {STATUS_FILTERS.map((option) => (
                <button
                  key={option.value || "all"}
                  type="button"
                  className="admin-ledger__chip"
                  aria-pressed={query.status === option.value}
                  onClick={() => applyStatusFilter(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="admin-ledger__group">
            <span className="admin-ledger__grouplabel" id="admin-feedback-category-label">
              分类 · CATEGORY
            </span>
            <div
              className="admin-ledger__chips"
              role="group"
              aria-labelledby="admin-feedback-category-label"
            >
              {CATEGORY_FILTERS.map((option) => (
                <button
                  key={option.value || "all"}
                  type="button"
                  className="admin-ledger__chip"
                  aria-pressed={query.category === option.value}
                  onClick={() => applyCategory(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {showFields ? (
            <div className="admin-filter__fields">
              <label className="admin-feedback__field">
                <span className="admin-feedback__label">关键词 · KEYWORD</span>
                <input
                  className="admin-feedback__input"
                  type="text"
                  value={keywordDraft}
                  onChange={(event) => setKeywordDraft(event.target.value)}
                  placeholder="按反馈正文模糊检索…"
                  aria-label="反馈正文关键词"
                />
              </label>
              <div className="admin-ledger__daterange">
                <label className="admin-feedback__field admin-feedback__field--narrow">
                  <span className="admin-feedback__label">提交自 · FROM</span>
                  <input
                    className="admin-feedback__input"
                    type="date"
                    value={startDraft}
                    onChange={(event) => setStartDraft(event.target.value)}
                    aria-label="提交时间起"
                  />
                </label>
                <label className="admin-feedback__field admin-feedback__field--narrow">
                  <span className="admin-feedback__label">提交至 · TO</span>
                  <input
                    className="admin-feedback__input"
                    type="date"
                    value={endDraft}
                    onChange={(event) => setEndDraft(event.target.value)}
                    aria-label="提交时间止"
                  />
                </label>
              </div>
            </div>
          ) : null}
        </form>
      </section>

      {actionError ? (
        <FaultNote
          className="admin-feedback__fault"
          fault={fault({
            severity: "attention",
            kind: "client",
            title: actionError.text,
            code: actionError.code,
          })}
        />
      ) : null}

      <section className="admin-feedback__table" aria-label="反馈台账">
        <DataTable<AdminFeedback>
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          loading={listQuery.isPending}
          error={listFault?.text ?? null}
          emptyText="还没有反馈"
          emptyContent={
            <AdminEmpty
              icon={MessageSquareText}
              title={activeFilters > 0 ? "没有符合筛选条件的反馈" : "还没有反馈"}
              description={
                activeFilters > 0
                  ? "当前筛选条件下没有反馈。放宽状态、分类或时间范围后再看。"
                  : "用户在「意见反馈」页提交后，反馈会出现在这里等待处理。"
              }
              action={
                activeFilters > 0 ? (
                  <button type="button" className="admin-btn admin-btn--ghost" onClick={onReset}>
                    清空筛选
                  </button>
                ) : undefined
              }
            />
          }
          page={{ current: page.current, pageSize: page.pageSize, total }}
          onPageChange={(next) => {
            setActionError(null)
            changePage(next)
          }}
          sort={sort}
          onSortChange={(next) => {
            setActionError(null)
            changeSort(next)
          }}
        />
      </section>

      <p className="admin-feedback__footer num">
        列出的是全站用户反馈（管理员视角）· 反馈不参与判读统计与复核口径
      </p>

      <Modal
        open={detail != null}
        title="反馈详情"
        onClose={closeDetail}
        footer={
          <button type="button" className="admin-btn admin-btn--ghost" onClick={closeDetail} disabled={busy}>
            关闭
          </button>
        }
      >
        {detail ? (
          <div className="admin-feedback__detail">
            <div className="admin-feedback__detail-head">
              <RiskTag risk={feedbackStatusRisk(detail.status)}>
                {feedbackStatusLabel(detail.status)}
              </RiskTag>
              <span className="admin-feedback__detail-cat">{feedbackCategoryLabel(detail.category)}</span>
            </div>

            <dl className="admin-feedback__facts">
              <Fact label="提交人" value={detail.userName || "未知用户"} />
              <Fact label="提交时间" value={formatTimestamp(detail.createTime)} mono />
              <Fact label="关联对象" value={feedbackTargetLabel(detail.targetType, detail.targetId)} />
              <Fact
                label="最近处理"
                value={detail.handledAt ? formatTimestamp(detail.handledAt) : "—"}
                mono
              />
            </dl>

            <section className="admin-feedback__section">
              <h3 className="admin-feedback__section-title">正文 · MESSAGE</h3>
              <p className="admin-feedback__body">{detail.content || "—"}</p>
            </section>

            {detail.hasAttachment ? (
              <section className="admin-feedback__section">
                <h3 className="admin-feedback__section-title">截图 · SCREENSHOT</h3>
                {attachmentUrl ? (
                  <a
                    className="admin-btn admin-btn--ghost"
                    href={attachmentUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    在新窗口打开截图
                  </a>
                ) : (
                  <button
                    type="button"
                    className="admin-btn admin-btn--ghost"
                    onClick={() => void openAttachment()}
                    disabled={attachmentBusy}
                  >
                    {attachmentBusy ? "生成链接中…" : "查看截图"}
                  </button>
                )}
                <p className="admin-feedback__hint">
                  链接 5 分钟内有效；过期后重新点一次即可。
                </p>
              </section>
            ) : null}

            {detail.reply ? (
              <section className="admin-feedback__section admin-feedback__reply-block">
                <h3 className="admin-feedback__section-title">已回复用户 · REPLY</h3>
                <p className="admin-feedback__body">{detail.reply}</p>
                {detail.repliedAt ? (
                  <p className="admin-feedback__hint num">{formatTimestamp(detail.repliedAt)}</p>
                ) : null}
              </section>
            ) : null}

            <label className="admin-feedback__field">
              <span className="admin-feedback__label">回复用户 · REPLY</span>
              <textarea
                className="admin-feedback__input admin-feedback__input--area"
                rows={4}
                maxLength={FEEDBACK_TEXT_LIMIT}
                value={replyDraft}
                disabled={busy || feedbackIsClosed(detail.status)}
                onChange={(event) => updateReplyDraft(event.target.value)}
                placeholder="说清处理结果或下一步，用户会在「我的反馈」里读到。"
              />
              <span className="admin-feedback__hint">
                {feedbackIsClosed(detail.status)
                  ? reopenHint(detail.status)
                  : retainedReplyDraft
                    ? "本机保留着一份未发送的回复草稿，发送成功后自动清除。"
                    : "标记「已解决」前必须有一句回复。"}
              </span>
            </label>

            {modalFault ? (
              <IrisFormAlert
                severity={modalFault.severity}
                title={modalFault.title}
                detail={modalFault.detail}
              />
            ) : null}

            {detailStatusConfirm === "IGNORED" ? (
              <div className="admin-feedback__confirm" role="group" aria-label="确认忽略反馈">
                <p className="admin-feedback__confirm-text">
                  标记为「已忽略」会直接结案，不会给用户发送任何回复。确认忽略这条反馈？
                </p>
                <div className="admin-feedback__confirm-actions">
                  <button
                    type="button"
                    className="admin-btn admin-btn--ghost"
                    onClick={() => setDetailStatusConfirm(null)}
                    disabled={busy}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="admin-btn admin-btn--primary"
                    onClick={() => void applyStatus("IGNORED")}
                    disabled={busy}
                  >
                    确认标记为已忽略
                  </button>
                </div>
              </div>
            ) : null}

            <div className="admin-feedback__actions">
              <button
                type="button"
                className="admin-btn admin-btn--primary"
                onClick={() => void sendReply()}
                disabled={busy || feedbackIsClosed(detail.status)}
              >
                回复用户
              </button>
              {feedbackNextStatuses(detail.status).map((next) => (
                <button
                  key={next}
                  type="button"
                  className="admin-btn admin-btn--ghost"
                  onClick={() => requestDetailStatus(next)}
                  disabled={busy}
                >
                  标记为{feedbackStatusLabel(next)}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* 行内「标记为已忽略」的确认：一次误点就把反馈静默结案，代价是一整条用户意见被关掉。 */}
      <Modal
        open={rowStatusConfirm != null}
        title="标记为已忽略"
        onClose={closeRowStatusConfirm}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={closeRowStatusConfirm}
              disabled={busyId != null}
            >
              取消
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--primary"
              onClick={() => void confirmRowStatusChange()}
              disabled={busyId != null}
            >
              确认标记为已忽略
            </button>
          </>
        }
      >
        {rowStatusConfirm ? (
          <div className="admin-feedback__confirm">
            <p className="admin-feedback__confirm-text">
              会把用户「{rowStatusConfirm.row.userName || "未知用户"}」的这条反馈标记为「已忽略」并结案，
              用户不会收到回复。之后仍可在详情里「标记为待处理」重新打开。
            </p>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}

export default AdminFeedbackPage
