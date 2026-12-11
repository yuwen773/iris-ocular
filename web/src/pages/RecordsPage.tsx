import "@/styles/records.css"

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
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
  MoreHorizontal,
  RotateCcw,
  Search,
  UserRoundCheck,
  X,
} from "lucide-react"
import { Link } from "react-router-dom"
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
  canonicalClassName,
  classCode,
  confidencePercent,
  formatTimestamp,
  normalizeConfidence,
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
import { Menu, MenuItem } from "@/components/ui/menu"
import { Dialog } from "@/components/ui/dialog"

type RecordStatus = "all" | "review" | "rejected"
type RecordSort = "DESC" | "ASC"
type RecordView = "list" | "cards"

const PAGE_SIZE = 10
const PAGE_SIZES = [10, 20, 50]

function displayName(item: DiagnosisManage): string {
  if (item.aiRejected) return "AI 拒识"
  return (
    canonicalClassName(item.result ?? undefined) ??
    item.result ??
    "未给出判读结果"
  )
}

function recordCode(id: string): string {
  const compact = id.replace(/\D/g, "")
  return `#${(compact || id).slice(-8)}`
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

export function RecordsPage() {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [keyword, setKeyword] = useState("")
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState<RecordStatus>("all")
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")
  const [sortOrder, setSortOrder] = useState<RecordSort>("DESC")
  const [view, setView] = useState<RecordView>("list")
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const [reexaminedId, setReexaminedId] = useState<string | null>(null)
  const [submittingId, setSubmittingId] = useState<string | null>(null)
  const [preview, setPreview] = useState<DiagnosisManage | null>(null)

  const listRef = useRef<HTMLElement>(null)
  const pagerScroll = useRef(false)
  const { push } = useFault()
  const queryClient = useQueryClient()
  const { status: sessionStatus, scope } = useSession()
  const authed = sessionStatus === "authed"

  const params = useMemo<MyDiagnosisQuery>(
    () => ({
      current: page,
      pageSize,
      ...(query ? { result: query } : {}),
      ...(status === "review" ? { requiresReview: true } : {}),
      ...(status === "rejected" ? { aiRejected: true } : {}),
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
      sortField: "createTime",
      sortOrder,
    }),
    [endDate, page, pageSize, query, sortOrder, startDate, status]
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
    setOpenMenuId(null)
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

  function search(event: FormEvent) {
    event.preventDefault()
    setQuery(keyword.trim())
    setPage(1)
  }

  function clearSearch() {
    setKeyword("")
    setQuery("")
    setPage(1)
  }

  function clearFilters() {
    setKeyword("")
    setQuery("")
    setStatus("all")
    setStartDate("")
    setEndDate("")
    setPage(1)
  }

  function changeStatus(next: RecordStatus) {
    if (next === status) return
    setStatus(next)
    setPage(1)
  }

  function changeSort(next: RecordSort) {
    if (next === sortOrder) return
    setSortOrder(next)
    setPage(1)
  }

  function changePageSize(value: string) {
    const next = Number(value)
    if (!PAGE_SIZES.includes(next) || next === pageSize) return
    setPageSize(next)
    setPage(1)
  }

  function goPage(next: number) {
    if (next === page) return
    pagerScroll.current = true
    setPage(next)
  }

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
          loading={loading}
          status={status}
          onStatusChange={changeStatus}
          startDate={startDate}
          endDate={endDate}
          onStartDateChange={(value) => {
            setStartDate(value)
            setPage(1)
          }}
          onEndDateChange={(value) => {
            setEndDate(value)
            setPage(1)
          }}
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
                ? "当前检索条件没有命中记录，清空筛选后再看。"
                : "上传一张眼底影像开始第一次判读，记录会按时间倒序排在这里。"}
            </p>
            {hasFilters ? (
              <Button
                type="button"
                variant="glass"
                size="lg"
                onClick={clearFilters}
              >
                清除筛选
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
              onViewChange={setView}
              sort={sortOrder}
              onSortChange={changeSort}
            />

            <RecordsLedger
              records={records}
              view={view}
              page={page}
              pageSize={pageSize}
              reexaminedId={reexaminedId}
              submittingId={submittingId}
              openMenuId={openMenuId}
              onOpenMenu={setOpenMenuId}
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
                    {recordCode(preview.id)} ·{" "}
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
                这里是判读当时的原始影像；诊断结论与读数以报告页为准。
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
          placeholder="搜索诊断结果或记录"
          aria-label="搜索诊断结果"
          size="lg"
          clearable
        />
        <Button type="submit" variant="filled" size="lg" loading={loading}>
          <Search size={16} strokeWidth={2} aria-hidden="true" />
          检索
        </Button>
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
        清除筛选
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
}: {
  total: number
  page: number
  pages: number
  scope: "all" | "page"
  view: RecordView
  onViewChange: (value: RecordView) => void
  sort: RecordSort
  onSortChange: (value: RecordSort) => void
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
  openMenuId,
  onOpenMenu,
  onReexamine,
  onPreview,
}: {
  records: DiagnosisManage[]
  view: RecordView
  page: number
  pageSize: number
  reexaminedId: string | null
  submittingId: string | null
  openMenuId: string | null
  onOpenMenu: (id: string | null) => void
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
              <th scope="col">诊断结果</th>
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
                  {recordCode(item.id)}
                </td>
                <td className="records-table__time num">
                  {formatTimestamp(item.createTime)}
                </td>
                <td>
                  <RecordActions
                    item={item}
                    menuScope="table"
                    reexaminedId={reexaminedId}
                    submittingId={submittingId}
                    openMenuId={openMenuId}
                    onOpenMenu={onOpenMenu}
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
                  {recordCode(item.id)} · {formatTimestamp(item.createTime)}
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
                menuScope="cards"
                withReportLink={false}
                reexaminedId={reexaminedId}
                submittingId={submittingId}
                openMenuId={openMenuId}
                onOpenMenu={onOpenMenu}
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
        <RiskTag risk="critical">AI 拒识</RiskTag>
        <span>{item.abstainReason || "模型未给出结论"}</span>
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
  menuScope,
  withReportLink = true,
  reexaminedId,
  submittingId,
  openMenuId,
  onOpenMenu,
  onReexamine,
}: {
  item: DiagnosisManage
  /**
   * 列表和卡片两套视图会同时挂载（窄屏固定显示卡片），同一行的两个
   * 触发器必须用不同的菜单键，否则点一个会同时弹出两个 portal 菜单。
   */
  menuScope: "table" | "cards"
  /** 卡片页脚已有报告入口，这里不再重复第二个「查看报告」。 */
  withReportLink?: boolean
  reexaminedId: string | null
  submittingId: string | null
  openMenuId: string | null
  onOpenMenu: (id: string | null) => void
  onReexamine: (id: string) => void
}) {
  const view = reexamineView(item, reexaminedId === item.id)
  const canReexamine = view === "request" || view === "reviewed"
  const menuKey = `${menuScope}:${item.id}`

  return (
    <div className="records-row-actions">
      {withReportLink ? (
        <Link className="records-report-link" to={`/records/${item.id}`}>
          <FileText size={13} strokeWidth={1.9} aria-hidden="true" />
          查看报告
        </Link>
      ) : null}
      {canReexamine ? (
        <Menu
          label={`更多操作：${displayName(item)}`}
          trigger={
            <button
              type="button"
              className="records-iconbtn"
              aria-label={`更多操作：${displayName(item)}`}
              title={`更多操作：${displayName(item)}`}
            >
              <MoreHorizontal size={16} strokeWidth={1.9} aria-hidden="true" />
            </button>
          }
          popupClassName="records-menu"
          positionerClassName="records-menu__positioner"
          open={openMenuId === menuKey}
          onOpenChange={(open) => onOpenMenu(open ? menuKey : null)}
        >
          <MenuItem
            className="records-menu__item"
            disabled={submittingId === item.id}
            onSelect={() => onReexamine(item.id)}
          >
            {submittingId === item.id
              ? "提交中…"
              : view === "reviewed"
                ? "再次申请复诊"
                : "申请复诊"}
          </MenuItem>
        </Menu>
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
