import "@/styles/records.css"

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import {
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock3,
  CircleHelp,
  FileText,
  LayoutGrid,
  List,
  Maximize2,
  RotateCcw,
  Search,
  UserRoundCheck,
  X,
} from "lucide-react"
import { Link, useSearchParams } from "react-router-dom"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Button, Glass, SearchField, Select } from "glisse"

import {
  describeError,
  listMyDiagnoses,
  requestReexamine,
  type DiagnosisManage,
  type MyDiagnosisQuery,
} from "@/lib/api"
import {
  loadServerStats,
  reexamineLabel,
  reexamineView,
  resolveScopedStats,
} from "@/lib/records"
import { queryKeys } from "@/lib/queryKeys"
import { useSession } from "@/lib/session"
import {
  abstainReasonLabel,
  canonicalClassName,
  classCode,
  classSearchHint,
  classSearchLabel,
  confidencePercent,
  formatTimestamp,
  normalizeConfidence,
  recordNo,
  severityLabel,
  severityRisk,
  summaryProbabilityReading,
} from "@/lib/domain"
import { faultFromError } from "@/lib/faults"
import { scrollBehavior } from "@/lib/motion"
import { useFault } from "@/components/fault"
import { FaultPanel } from "@/components/FaultPanel"
import { EmptyFrame } from "@/components/EmptyFrame"
import { DisclaimerBar } from "@/components/DisclaimerBar"
import { RiskTag } from "@/components/RiskTag"
import { SegmentedKeyboard } from "@/components/ui/segmented"
import { Dialog } from "@/components/ui/dialog"

type RecordStatus = "all" | "review" | "rejected"
type RecordSort = "DESC" | "ASC"
type RecordView = "list" | "cards"

const PAGE_SIZE = 10
const PAGE_SIZES = [10, 20, 50]

function displayName(item: DiagnosisManage): string {
  if (item.aiRejected) return "未给出结论"
  return (
    canonicalClassName(item.result ?? undefined) ??
    item.result ??
    "未给出判读结果"
  )
}

function calibrationLabel(item: DiagnosisManage): string | null {
  if (item.aiRejected) return null
  return item.calibrationStatus === "CALIBRATED" ? "已校准" : "未标定"
}

function pageSlots(page: number, pages: number): Array<number | "gap"> {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1)
  const numbers = new Set([1, pages, page - 1, page, page + 1])
  const sorted = [...numbers]
    .filter((value) => value >= 1 && value <= pages)
    .sort((a, b) => a - b)
  const slots: Array<number | "gap"> = []
  sorted.forEach((value, index) => {
    const previous = sorted[index - 1]
    if (previous !== undefined && value - previous > 1) slots.push("gap")
    slots.push(value)
  })
  return slots
}

/** URL 里的筛选状态：刷新、返回、分享链接都不丢。 */
function parsePage(value: string | null): number {
  const parsed = Number(value ?? "1")
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1
}

export function RecordsPage() {
  const [urlParams, setUrlParams] = useSearchParams()
  const page = parsePage(urlParams.get("page"))
  const sizeParam = Number(urlParams.get("size") ?? PAGE_SIZE)
  const pageSize = PAGE_SIZES.includes(sizeParam) ? sizeParam : PAGE_SIZE
  const query = (urlParams.get("q") ?? "").trim()
  const status: RecordStatus =
    urlParams.get("status") === "review"
      ? "review"
      : urlParams.get("status") === "rejected"
        ? "rejected"
        : "all"
  const startDate = urlParams.get("from") ?? ""
  const endDate = urlParams.get("to") ?? ""
  const sortOrder: RecordSort = urlParams.get("sort") === "asc" ? "ASC" : "DESC"
  const view: RecordView = urlParams.get("view") === "cards" ? "cards" : "list"
  // 输入框是即时编辑的，提交（或停顿）后才写进 URL；URL 变化时反向同步输入框（返回键）。
  const [keyword, setKeyword] = useState(query)
  const [reexaminedId, setReexaminedId] = useState<string | null>(null)
  const [submittingId, setSubmittingId] = useState<string | null>(null)
  const [preview, setPreview] = useState<DiagnosisManage | null>(null)

  const listRef = useRef<HTMLElement>(null)
  const pagerScroll = useRef(false)
  const { push } = useFault()
  const queryClient = useQueryClient()
  const { status: sessionStatus, scope } = useSession()
  const authed = sessionStatus === "authed"

  // 用户看到的类别名与库内短名不是一套（「年龄相关性黄斑变性」库里是「AMD」）：
  // 检索前先换成库内原值，照抄界面上的病名才查得到。
  const storedQuery = classSearchLabel(query) ?? query

  const params = useMemo<MyDiagnosisQuery>(
    () => ({
      current: page,
      pageSize,
      ...(storedQuery ? { result: storedQuery } : {}),
      ...(status === "review" ? { requiresReview: true } : {}),
      ...(status === "rejected" ? { aiRejected: true } : {}),
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
      sortField: "createTime",
      sortOrder,
    }),
    [endDate, page, pageSize, sortOrder, startDate, status, storedQuery]
  )

  const listKey = queryKeys.records.mine(scope, params)
  const listQuery = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => listMyDiagnoses(params, signal),
    enabled: authed,
  })

  const data = listQuery.data
  const records = useMemo(() => data?.records ?? [], [data])
  const loading =
    listQuery.isPending || (listQuery.isFetching && data === undefined)
  const fault =
    !loading && data === undefined && listQuery.error
      ? describeError(listQuery.error)
      : null

  // 背景刷新失败时列表不会消失（数据还在），但也别装作没事：丢一条可重试的提示。
  const lastRefreshError = useRef<unknown>(null)
  useEffect(() => {
    if (!listQuery.isError || data === undefined) return
    if (listQuery.error === lastRefreshError.current) return
    lastRefreshError.current = listQuery.error
    push(
      faultFromError(listQuery.error, {
        intent: "generic",
        action: { label: "重试", run: () => void listQuery.refetch() },
      }),
    )
  }, [data, listQuery, push])

  const statsQuery = useQuery({
    queryKey: queryKeys.records.stats(scope),
    queryFn: ({ signal }) => loadServerStats(signal),
    enabled: authed,
  })
  const scoped = resolveScopedStats(
    statsQuery.data ?? null,
    records,
    data?.total ?? 0
  )
  const stats = scoped.stats
  const pages = Math.max(1, data?.pages ?? 1)
  const total = data?.total ?? 0
  const hasFilters = Boolean(query || status !== "all" || startDate || endDate)
  const emptyArchive =
    !loading && !fault && records.length === 0 && !hasFilters && total === 0

  useEffect(() => {
    if (!pagerScroll.current) return
    pagerScroll.current = false
    listRef.current?.scrollIntoView({
      behavior: scrollBehavior(),
      block: "start",
    })
  }, [page])

  async function submitReexamine(id: string) {
    setSubmittingId(id)
    try {
      await requestReexamine(id)
      setReexaminedId(id)
      void queryClient.invalidateQueries({ queryKey: listKey, exact: true })
    } catch (cause) {
      push(
        faultFromError(cause, {
          intent: "generic",
          action: { label: "重试", run: () => void submitReexamine(id) },
        })
      )
    } finally {
      setSubmittingId(null)
    }
  }

  /** 改写筛选参数；默认回到第 1 页（改筛选却停在旧页码 = 空列表）。 */
  const applyParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(urlParams)
      // 还在防抖里的搜索词要跟着这次点击一起生效：否则改筛选 / 翻页会用
      // URL 里的旧 q 覆盖输入框，把用户刚打的字悄悄抹掉。
      const pendingQuery = keyword.trim()
      if (!("q" in patch) && pendingQuery !== query) {
        if (pendingQuery) next.set("q", pendingQuery)
        else next.delete("q")
      }
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === "") next.delete(key)
        else next.set(key, value)
      }
      if (resetPage && !("page" in patch)) next.delete("page")
      setUrlParams(next, { replace: true })
    },
    [setUrlParams, urlParams, keyword, query],
  )

  function applySearch(value: string) {
    const trimmed = value.trim()
    if (trimmed === query) return
    setKeyword(trimmed)
    applyParams({ q: trimmed || null })
  }

  function search(event: FormEvent) {
    event.preventDefault()
    applySearch(keyword)
  }

  function clearSearch() {
    setKeyword("")
    applySearch("")
  }

  function clearFilters() {
    setKeyword("")
    applyParams({ q: null, status: null, from: null, to: null })
  }

  function changeStatus(next: RecordStatus) {
    if (next === status) return
    applyParams({ status: next === "all" ? null : next })
  }

  function changeSort(next: RecordSort) {
    if (next === sortOrder) return
    applyParams({ sort: next === "ASC" ? "asc" : null })
  }

  function changeView(next: RecordView) {
    if (next === view) return
    applyParams({ view: next === "cards" ? "cards" : null }, false)
  }

  function changePageSize(value: string) {
    const next = Number(value)
    if (!PAGE_SIZES.includes(next) || next === pageSize) return
    applyParams({ size: next === PAGE_SIZE ? null : String(next), page: null })
  }

  function goPage(next: number) {
    if (next === page) return
    pagerScroll.current = true
    applyParams({ page: next === 1 ? null : String(next) }, false)
  }

  // 输入框与 URL 双向同步：浏览器返回键改了 q，输入框要跟着回去。
  // 用 ref 记住上次同步的 query：只有真的变了才 setState，挂载时不做无谓更新。
  const syncedQuery = useRef(query)
  useEffect(() => {
    if (syncedQuery.current === query) return
    syncedQuery.current = query
    setKeyword(query)
  }, [query])

  // 检索即停即查（防抖 400ms）。以前「回车才查、清空却立即生效」是两套规矩。
  useEffect(() => {
    const trimmed = keyword.trim()
    if (trimmed === query) return
    const timer = window.setTimeout(() => applySearch(trimmed), 400)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyword, query])

  if (sessionStatus === "anon") {
    return (
      <div className="is-field is-brand-page">
        <main id="main-content" tabIndex={-1} className="wrap records">
          <RecordsHead />
          <div className="records-empty">
            <EmptyFrame label="未登录" />
            <p className="records-empty__title">登录后才能查看判读记录</p>
            <p className="records-empty__body">
              记录、统计与复核状态都跟着账号走。
            </p>
            <Link className="btn" to="/login?redirect=%2Frecords">
              去登录{" "}
              <ArrowUpRight size={13} strokeWidth={2} aria-hidden="true" />
            </Link>
          </div>
        </main>
        <DisclaimerBar />
      </div>
    )
  }

  return (
    <div className="is-field is-brand-page">
      <main
        id="main-content"
        tabIndex={-1}
        className="wrap records"
        ref={listRef}
      >
        <RecordsHead stats={emptyArchive ? null : stats} scope={scoped.scope} />

        <RecordsTools
          keyword={keyword}
          onKeywordChange={(value) => {
            setKeyword(value)
            if (!value && query) clearSearch()
          }}
          onSearch={search}
          loading={listQuery.isFetching}
          searchHint={classSearchHint(query)}
          status={status}
          onStatusChange={changeStatus}
          startDate={startDate}
          endDate={endDate}
          onStartDateChange={(value) => applyParams({ from: value || null })}
          onEndDateChange={(value) => applyParams({ to: value || null })}
          hasFilters={hasFilters}
          onClearFilters={clearFilters}
        />

        {fault ? (
          <FaultPanel
            code={fault.code}
            title="判读记录没有读出来"
            body={fault.text}
            endpoint="POST /diagnosis/list/page/my"
            onRetry={() => void listQuery.refetch()}
          />
        ) : null}

        {!fault && loading ? (
          <div className="records-skeleton" role="status" aria-live="polite">
            <span className="records-skeleton__label">正在读取判读记录</span>
            {Array.from({ length: 5 }, (_, index) => (
              <span
                className="records-skeleton__row"
                key={index}
                aria-hidden="true"
              />
            ))}
          </div>
        ) : null}

        {!fault && !loading && records.length === 0 ? (
          <div className="records-empty">
            <EmptyFrame label={hasFilters ? "无匹配" : "暂无判读"} />
            <p className="records-empty__title">
              {hasFilters ? "没有匹配的记录" : "还没有属于你的判读"}
            </p>
            <p className="records-empty__body">
              {hasFilters
                ? "没有符合当前筛选条件的记录，清空筛选后再看。"
                : "上传一张眼底影像开始第一次判读，记录会按时间倒序排在这里。"}
            </p>
            {hasFilters ? (
              <Button
                type="button"
                variant="glass"
                size="lg"
                onClick={clearFilters}
              >
                清空筛选
              </Button>
            ) : (
              <Link className="btn" to="/diagnosis">
                去判读{" "}
                <ArrowUpRight size={13} strokeWidth={2} aria-hidden="true" />
              </Link>
            )}
          </div>
        ) : null}

        {!fault && !loading && records.length > 0 ? (
          <>
            <RecordsListBar
              total={total}
              page={page}
              pages={pages}
              scope={scoped.scope}
              view={view}
              onViewChange={changeView}
              sort={sortOrder}
              refreshing={listQuery.isFetching && !loading}
              onSortChange={changeSort}
            />

            <RecordsLedger
              records={records}
              view={view}
              page={page}
              pageSize={pageSize}
              reexaminedId={reexaminedId}
              submittingId={submittingId}
              onReexamine={(id) => void submitReexamine(id)}
              onPreview={setPreview}
            />

            <RecordsPager
              page={page}
              pages={pages}
              total={total}
              pageSize={pageSize}
              onPageChange={goPage}
              onPageSizeChange={changePageSize}
            />
          </>
        ) : null}

        <Dialog
          open={preview !== null}
          title="影像预览"
          onClose={() => setPreview(null)}
          className="records-preview"
        >
          {preview ? (
            <>
              <div className="records-preview__head">
                <div>
                  <p className="records-preview__title">
                    {displayName(preview)}
                  </p>
                  <p className="records-preview__meta num">
                    {recordNo(preview.id)} ·{" "}
                    {formatTimestamp(preview.createTime)}
                  </p>
                </div>
                <button
                  type="button"
                  className="records-preview__close"
                  aria-label="关闭影像预览"
                  onClick={() => setPreview(null)}
                >
                  <X size={18} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
              <div className="records-preview__stage">
                <img
                  src={preview.url}
                  alt={`${displayName(preview)}的眼底影像`}
                />
              </div>
              <p className="records-preview__note">
                这里是判读当时的原始影像；判读结论与读数以报告页为准。
              </p>
            </>
          ) : null}
        </Dialog>
      </main>
      <DisclaimerBar />
    </div>
  )
}

function RecordsHead({
  stats,
  scope = "all",
}: {
  stats?: {
    total: number
    assessed: number
    highRisk: number
    awaitingReview: number
    lastReadAt: string | null
  } | null
  scope?: "all" | "page"
}) {
  return (
    <header className="records-head">
      <div className="records-head__id">
        <span className="records-head__icon" aria-hidden="true">
          <FileText size={24} strokeWidth={1.65} />
        </span>
        <div>
          <p className="records-head__eyebrow">Reading history · 判读记录</p>
          <h1 className="records-head__title">判读记录</h1>
          <p className="records-head__sub">
            集中查看眼底影像的判读结果、复核状态与报告入口，每条记录都保留当时的模型证据。
          </p>
        </div>
      </div>

      {stats ? (
        <div className="records-head__stats">
          <Glass
            className="records-head__glass"
            variant="regular"
            aria-hidden="true"
          />
          <div className="records-head__stats-grid">
            <div className="records-head__stat">
              <span className="records-head__stat-icon" aria-hidden="true">
                <ClipboardList size={18} strokeWidth={1.8} />
              </span>
              <div className="records-head__stat-copy">
                <span>全部记录</span>
                <strong className="num">{stats.total}</strong>
                <small>
                  {scope === "all" ? "名下全部判读" : "当前筛选结果"}
                </small>
              </div>
            </div>
            <div className="records-head__stat">
              <span
                className="records-head__stat-icon"
                data-tone="attention"
                aria-hidden="true"
              >
                <UserRoundCheck size={18} strokeWidth={1.8} />
              </span>
              <div className="records-head__stat-copy">
                <span>待人工复核</span>
                <strong className="num">{stats.awaitingReview}</strong>
                <small>来自真实复核队列</small>
              </div>
            </div>
            <div className="records-head__stat">
              <span
                className="records-head__stat-icon"
                data-tone="cyan"
                aria-hidden="true"
              >
                <Clock3 size={18} strokeWidth={1.8} />
              </span>
              <div className="records-head__stat-copy">
                <span>最近判读</span>
                <strong className="records-head__stat-date num">
                  {stats.lastReadAt ? formatTimestamp(stats.lastReadAt) : "—"}
                </strong>
                <small>
                  {stats.assessed > 0
                    ? `已分级 ${stats.assessed} 条 · 高风险 ${stats.highRisk} 条`
                    : "暂无分级数据"}
                </small>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </header>
  )
}

function RecordsTools({
  keyword,
  onKeywordChange,
  onSearch,
  loading,
  searchHint,
  status,
  onStatusChange,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  hasFilters,
  onClearFilters,
}: {
  keyword: string
  onKeywordChange: (value: string) => void
  onSearch: (event: FormEvent) => void
  loading: boolean
  /** 检索口径提示（病名换算、多类命中），没有就不显示。 */
  searchHint: string | null
  status: RecordStatus
  onStatusChange: (value: RecordStatus) => void
  startDate: string
  endDate: string
  onStartDateChange: (value: string) => void
  onEndDateChange: (value: string) => void
  hasFilters: boolean
  onClearFilters: () => void
}) {
  return (
    <div className="records-tools">
      <form className="records-tools__search" onSubmit={onSearch} role="search">
        <SearchField
          value={keyword}
          onValueChange={onKeywordChange}
          placeholder="搜索病名、判读结果或记录编号"
          aria-label="搜索病名、判读结果或记录编号"
          size="lg"
          clearable
        />
        <Button type="submit" variant="filled" size="lg" loading={loading}>
          <Search size={16} strokeWidth={2} aria-hidden="true" />
          检索
        </Button>
        {searchHint ? <p className="records-tools__hint">{searchHint}</p> : null}
      </form>

      <div
        className="records-tools__dates"
        role="group"
        aria-label="判读日期区间"
      >
        <CalendarDays
          className="records-tools__date-icon"
          size={17}
          strokeWidth={1.7}
          aria-hidden="true"
        />
        <RecordsDate
          label="从"
          ariaLabel="判读开始日期"
          value={startDate}
          max={endDate || undefined}
          onChange={onStartDateChange}
        />
        <span className="records-tools__dash" aria-hidden="true">
          —
        </span>
        <RecordsDate
          label="至"
          ariaLabel="判读结束日期"
          value={endDate}
          min={startDate || undefined}
          onChange={onEndDateChange}
        />
      </div>

      <div
        className="records-tools__status"
        role="group"
        aria-label="按复核状态筛选"
      >
        <Button
          type="button"
          variant={status === "all" ? "filled" : "glass"}
          size="md"
          className="records-filter__chip"
          aria-pressed={status === "all"}
          onClick={() => onStatusChange("all")}
        >
          全部
        </Button>
        <Button
          type="button"
          variant={status === "review" ? "filled" : "glass"}
          size="md"
          className="records-filter__chip"
          icon={
            <UserRoundCheck size={15} strokeWidth={1.8} aria-hidden="true" />
          }
          aria-pressed={status === "review"}
          onClick={() => onStatusChange("review")}
        >
          待人工复核
        </Button>
        <Button
          type="button"
          variant={status === "rejected" ? "filled" : "glass"}
          size="md"
          className="records-filter__chip"
          icon={<CircleHelp size={15} strokeWidth={1.8} aria-hidden="true" />}
          aria-pressed={status === "rejected"}
          onClick={() => onStatusChange("rejected")}
        >
          模型未给出结论
        </Button>
      </div>

      <Button
        type="button"
        variant="glass"
        size="md"
        className="records-tools__clear"
        icon={<RotateCcw size={16} strokeWidth={1.8} aria-hidden="true" />}
        disabled={!hasFilters}
        onClick={onClearFilters}
      >
        清空筛选
      </Button>
    </div>
  )
}

/**
 * 日期筛选。
 *
 * <p>原生日期输入自带的选择器图标被样式隐藏了（深色玻璃条上那一枚蓝灰
 * 小图标和控件风格冲突），隐藏之后输入框只剩手输——用户点哪里都不弹日历。
 * 这里把整块 label 变成打开入口：点击先聚焦，再在用户手势内调用
 * `showPicker()`；不支持该 API 的浏览器退回原生行为（聚焦后可用键盘输入）。
 */
function RecordsDate({
  label,
  ariaLabel,
  value,
  min,
  max,
  onChange,
}: {
  label: string
  ariaLabel: string
  value: string
  min?: string
  max?: string
  onChange: (value: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)

  function openPicker() {
    const input = inputRef.current
    if (!input) return
    input.focus({ preventScroll: true })
    try {
      input.showPicker?.()
    } catch {
      // 非用户手势或浏览器不支持时忽略；输入框仍可键盘编辑。
    }
  }

  return (
    <label
      className="records-tools__date"
      onClick={openPicker}
      data-filled={value ? "true" : undefined}
    >
      <span className="sr-only">{label}</span>
      <input
        ref={inputRef}
        type="date"
        value={value}
        min={min}
        max={max}
        onChange={(event) => onChange(event.target.value)}
        aria-label={ariaLabel}
      />
    </label>
  )
}

function RecordsListBar({
  total,
  page,
  pages,
  scope,
  view,
  onViewChange,
  sort,
  onSortChange,
  refreshing,
}: {
  total: number
  page: number
  pages: number
  scope: "all" | "page"
  view: RecordView
  onViewChange: (value: RecordView) => void
  sort: RecordSort
  onSortChange: (value: RecordSort) => void
  refreshing: boolean
}) {
  return (
    <>
      <div className="records-listbar">
        <div className="records-listbar__view">
          <div
            className="records-viewswitch"
            role="group"
            aria-label="切换记录视图"
          >
            <Button
              type="button"
              variant={view === "list" ? "filled" : "glass"}
              size="md"
              icon={<List size={15} strokeWidth={1.9} aria-hidden="true" />}
              aria-pressed={view === "list"}
              onClick={() => onViewChange("list")}
            >
              列表视图
            </Button>
            <Button
              type="button"
              variant={view === "cards" ? "filled" : "glass"}
              size="md"
              icon={
                <LayoutGrid size={15} strokeWidth={1.9} aria-hidden="true" />
              }
              aria-pressed={view === "cards"}
              onClick={() => onViewChange("cards")}
            >
              卡片视图
            </Button>
          </div>
        </div>

        <p className="records-meta num">
          <span>共 {total} 条记录</span>
          {refreshing ? (
            <span className="records-meta__refreshing" role="status">
              正在刷新…
            </span>
          ) : null}
          <span aria-hidden="true">·</span>
          <span>
            第 {String(page).padStart(2, "0")} /{" "}
            {String(pages).padStart(2, "0")} 页
          </span>
          {scope === "page" ? (
            <>
              <span aria-hidden="true">·</span>
              <span>统计为本页口径</span>
            </>
          ) : null}
        </p>

        <div className="records-listbar__sort">
          <span className="records-tools__label">按时间</span>
          <SegmentedKeyboard
            items={[
              { value: "DESC", label: "最新" },
              { value: "ASC", label: "最早" },
            ]}
            value={sort}
            onValueChange={(value) => onSortChange(value as RecordSort)}
            size="md"
            aria-label="按判读时间排序"
          />
        </div>
      </div>
      <p className="records-legend">
        <span>「人工复核」由医生给出复核结论</span>
        <span aria-hidden="true">·</span>
        <span>「复诊」是你发起的复诊申请，两者独立</span>
      </p>
    </>
  )
}

function RecordsLedger({
  records,
  view,
  page,
  pageSize,
  reexaminedId,
  submittingId,
  onReexamine,
  onPreview,
}: {
  records: DiagnosisManage[]
  view: RecordView
  page: number
  pageSize: number
  reexaminedId: string | null
  submittingId: string | null
  onReexamine: (id: string) => void
  onPreview: (item: DiagnosisManage) => void
}) {
  return (
    <>
      <div className="records-ledger" data-hidden={view !== "list"}>
        <table className="records-table">
          <thead>
            <tr>
              <th scope="col">眼底影像</th>
              <th scope="col">判读结果</th>
              <th scope="col">读数</th>
              <th scope="col">人工复核 · 复诊</th>
              <th scope="col">记录编号</th>
              <th scope="col">判读时间</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            {records.map((item) => (
              <tr className="records-table__row" key={item.id}>
                <td>
                  <div className="records-thumb">
                    <Link
                      className="records-table__thumb"
                      to={`/records/${item.id}`}
                      aria-label={`查看${displayName(item)}报告`}
                    >
                      {item.url ? (
                        <img src={item.url} alt="" loading="lazy" />
                      ) : (
                        <span className="num">无影像</span>
                      )}
                    </Link>
                    {item.url ? (
                      <button
                        type="button"
                        className="records-thumb__zoom"
                        aria-label={`放大查看${displayName(item)}影像`}
                        title="放大查看影像"
                        onClick={() => onPreview(item)}
                      >
                        <Maximize2
                          size={13}
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                      </button>
                    ) : null}
                  </div>
                </td>
                <td>
                  <Link
                    className="records-table__result"
                    to={`/records/${item.id}`}
                  >
                    <span>{displayName(item)}</span>
                    {!item.aiRejected && classCode(item.result ?? undefined) ? (
                      <span className="records-table__code num">
                        {classCode(item.result ?? undefined)}
                      </span>
                    ) : null}
                    {item.aiRejected && item.abstainReason ? (
                      <small>{item.abstainReason}</small>
                    ) : null}
                  </Link>
                </td>
                <td>
                  <RecordReading item={item} />
                </td>
                <td>
                  <RecordStatusCell item={item} reexaminedId={reexaminedId} />
                </td>
                <td className="records-table__record num" title={item.id}>
                  {recordNo(item.id)}
                </td>
                <td className="records-table__time num">
                  {formatTimestamp(item.createTime)}
                </td>
                <td>
                  <RecordActions
                    item={item}
                    reexaminedId={reexaminedId}
                    submittingId={submittingId}
                    onReexamine={onReexamine}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="records-cards" data-hidden={view !== "cards"}>
        {records.map((item, index) => (
          <article className="records-card" key={item.id}>
            <Link className="records-card__main" to={`/records/${item.id}`}>
              <span className="records-card__index num">
                {String((page - 1) * pageSize + index + 1).padStart(2, "0")}
              </span>
              <span className="records-card__thumb" aria-hidden="true">
                {item.url ? (
                  <img src={item.url} alt="" loading="lazy" />
                ) : (
                  <span className="num">无影像</span>
                )}
              </span>
              <span className="records-card__copy">
                <span className="records-card__name">
                  {displayName(item)}
                  {!item.aiRejected && classCode(item.result ?? undefined) ? (
                    <span className="records-table__code num">
                      {classCode(item.result ?? undefined)}
                    </span>
                  ) : null}
                </span>
                <span className="records-card__time num">
                  {recordNo(item.id)} · {formatTimestamp(item.createTime)}
                </span>
              </span>
            </Link>
            <div className="records-card__body">
              <RecordReading item={item} />
              <RecordStatusCell item={item} reexaminedId={reexaminedId} />
            </div>
            <div className="records-card__foot">
              {item.url ? (
                <button
                  type="button"
                  className="records-report-link records-report-link--button"
                  onClick={() => onPreview(item)}
                >
                  <Maximize2 size={13} strokeWidth={1.9} aria-hidden="true" />
                  查看影像
                </button>
              ) : null}
              <Link className="records-report-link" to={`/records/${item.id}`}>
                <FileText size={13} strokeWidth={1.9} aria-hidden="true" />
                查看报告{" "}
                <ArrowUpRight size={13} strokeWidth={2} aria-hidden="true" />
              </Link>
              <RecordActions
                item={item}
                withReportLink={false}
                reexaminedId={reexaminedId}
                submittingId={submittingId}
                onReexamine={onReexamine}
              />
            </div>
          </article>
        ))}
      </div>
    </>
  )
}

function RecordReading({ item }: { item: DiagnosisManage }) {
  const reading = summaryProbabilityReading(item)
  const percent =
    reading.value === null
      ? 0
      : Math.round(normalizeConfidence(reading.value) * 100)
  const calibration = calibrationLabel(item)

  if (item.aiRejected) {
    return (
      <div className="records-reading records-reading--empty">
        <RiskTag risk="attention">未给出结论</RiskTag>
        <span>{abstainReasonLabel(item.abstainReason) ?? "模型未给出结论"}</span>
      </div>
    )
  }

  if (reading.value === null) {
    return (
      <div className="records-reading records-reading--empty">
        <RiskTag risk="attention">无读数</RiskTag>
        <span>该记录缺少概率字段</span>
      </div>
    )
  }

  return (
    <div className="records-reading">
      <span className="records-reading__label">
        {reading.label}
        {calibration ? (
          <span className="records-reading__calibration">{calibration}</span>
        ) : null}
      </span>
      <span className="records-reading__value num">
        {confidencePercent(reading.value)}
      </span>
      <span className="records-reading__track" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </span>
      <RiskTag risk={severityRisk(item.severity ?? undefined)}>
        {severityLabel(item.severity ?? undefined)}
      </RiskTag>
    </div>
  )
}

function RecordStatusCell({
  item,
  reexaminedId,
}: {
  item: DiagnosisManage
  reexaminedId: string | null
}) {
  const view = reexamineView(item, reexaminedId === item.id)
  return (
    <div className="records-status">
      <span className="records-status__line">
        <span className="records-status__cap">复核</span>
        {item.requiresReview ? (
          <RiskTag risk="attention">待人工复核</RiskTag>
        ) : (
          <span className="records-status__quiet">无需复核</span>
        )}
      </span>
      <span className="records-status__line">
        <span className="records-status__cap">复诊</span>
        {view === "receipt" ? (
          <RiskTag risk="attention">已申请</RiskTag>
        ) : (
          <span className="records-status__flow">
            {reexamineLabel(item.reexamineStatus)}
          </span>
        )}
      </span>
    </div>
  )
}

function RecordActions({
  item,
  withReportLink = true,
  reexaminedId,
  submittingId,
  onReexamine,
}: {
  item: DiagnosisManage
  /** 卡片页脚已有报告入口，这里不再重复第二个「查看报告」。 */
  withReportLink?: boolean
  reexaminedId: string | null
  submittingId: string | null
  onReexamine: (id: string) => void
}) {
  const view = reexamineView(item, reexaminedId === item.id)
  const canReexamine = view === "request" || view === "reviewed"
  const pending = submittingId === item.id

  return (
    <div className="records-row-actions">
      {withReportLink ? (
        <Link className="records-report-link" to={`/records/${item.id}`}>
          <FileText size={13} strokeWidth={1.9} aria-hidden="true" />
          查看报告
        </Link>
      ) : null}
      {/* 申请复诊是这一行唯一会改状态的操作：放在明面上，不藏进只有一个条目的「更多」菜单。 */}
      {canReexamine ? (
        <Button
          type="button"
          variant="glass"
          size="sm"
          disabled={pending}
          onClick={() => onReexamine(item.id)}
        >
          {pending ? "正在提交…" : view === "reviewed" ? "再次申请复诊" : "申请复诊"}
        </Button>
      ) : null}
    </div>
  )
}

function RecordsPager({
  page,
  pages,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  page: number
  pages: number
  total: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange: (value: string) => void
}) {
  return (
    <nav className="records-pager" aria-label="判读记录分页">
      <div className="records-pager__size">
        <span>每页</span>
        <Select
          items={PAGE_SIZES.map((size) => ({
            value: String(size),
            label: String(size),
          }))}
          value={String(pageSize)}
          onValueChange={onPageSizeChange}
          size="md"
          aria-label="每页记录数"
        />
        <span className="records-pager__total">共 {total} 条</span>
      </div>

      <div className="records-pager__pages">
        <button
          type="button"
          className="records-pager__step"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label="上一页"
        >
          <ChevronLeft size={15} strokeWidth={2} aria-hidden="true" />
        </button>
        {pageSlots(page, pages).map((slot, index) =>
          slot === "gap" ? (
            <span
              className="records-pager__gap"
              key={`gap-${index}`}
              aria-hidden="true"
            >
              …
            </span>
          ) : (
            <button
              type="button"
              className="records-pager__page"
              data-current={slot === page ? "true" : undefined}
              aria-current={slot === page ? "page" : undefined}
              key={slot}
              onClick={() => onPageChange(slot)}
            >
              {slot}
            </button>
          )
        )}
        <button
          type="button"
          className="records-pager__step"
          disabled={page >= pages}
          onClick={() => onPageChange(page + 1)}
          aria-label="下一页"
        >
          <ChevronRight size={15} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
    </nav>
  )
}
