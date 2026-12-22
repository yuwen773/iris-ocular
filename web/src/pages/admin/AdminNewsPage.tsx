import "@/styles/admin-polish-cms.css"

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate, useSearchParams } from "react-router-dom"
import {
  CheckCircle2,
  EyeOff,
  FileClock,
  Layers,
  Newspaper,
  Pencil,
  Send,
  Trash2,
} from "lucide-react"

import { useMediaQuery } from "@/lib/useMediaQuery"

import { AdminEmpty } from "@/components/admin/AdminEmpty"
import { AdminPageHead } from "@/components/admin/AdminPageHead"
import { FilterActions } from "@/components/admin/FilterActions"
import { RowMenu } from "@/components/admin/RowMenu"
import { DataTable, type Column } from "@/components/admin/DataTable"
import { useListWorkspace } from "@/hooks/useListWorkspace"
import { Modal } from "@/components/admin/Modal"
import { BatchBar } from "@/components/admin/BatchBar"
import { RiskTag } from "@/components/RiskTag"
import { FaultNote } from "@/components/fault"
import {
  changeNewsStatusBatch,
  deleteNews,
  deleteNewsBatch,
  listAdminNews,
  type AdminNews,
  type BatchResult,
  type NewsQuery,
} from "@/lib/adminApi"
import {
  newsStatusOptionsForRow,
  newsStatusView,
  NEWS_STATUS_OPTIONS,
} from "@/lib/adminDomain"
import { newsExcerpt } from "@/lib/news"
import { formatTimestamp } from "@/lib/domain"
import { describeError, type ErrorDetail } from "@/lib/api"
import { queryKeys } from "@/lib/queryKeys"
import { fault } from "@/lib/faults"

const SUMMARY_LIMIT = 96
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** 已应用的筛选条件。URL 是它的真源（刷新 / 前进后退都不丢）。 */
type Query = { title: string; status: string; startDate: string; endDate: string }
type Params = NewsQuery
/** 批量迁移里被跳过的一行：标题与原因直接进回执，不另写一句含糊的「部分失败」。 */
type BatchSkip = { id: string; title: string; reason: string }

/** URL → 已应用筛选。非法值（状态不在枚举里、日期不是 YYYY-MM-DD）按未设置处理。 */
function readFilterQuery(searchParams: URLSearchParams): Query {
  const status = searchParams.get("status") ?? ""
  const startDate = searchParams.get("startDate") ?? ""
  const endDate = searchParams.get("endDate") ?? ""
  return {
    title: (searchParams.get("title") ?? "").trim(),
    status: NEWS_STATUS_OPTIONS.some((option) => String(option.value) === status) ? status : "",
    startDate: DATE_ONLY.test(startDate) ? startDate : "",
    endDate: DATE_ONLY.test(endDate) ? endDate : "",
  }
}

/** 已应用筛选 → URL 参数（空值不占位）。 */
function filterToParams(query: Query): Record<string, string> {
  return {
    ...(query.title ? { title: query.title } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.startDate ? { startDate: query.startDate } : {}),
    ...(query.endDate ? { endDate: query.endDate } : {}),
  }
}

/** 摘要截 96 字，超出补「…」；没有摘要时从正文开头取一段。 */
function truncateSummary(value?: string): string {
  if (!value) return "—"
  return value.length > SUMMARY_LIMIT ? `${value.slice(0, SUMMARY_LIMIT)}…` : value
}

/** 需要二次确认的下线类迁移目标状态（草稿 / 下架）。 */
const NEWS_STATUS_DRAFT = 0
const NEWS_STATUS_OFFLINE = 2
/** 发布：增量动作，但精选资讯必须当场留下人工审核意见（见 requiresReviewNote）。 */
const NEWS_STATUS_PUBLISHED = 1

/**
 * 发布这条资讯是否必须填写审核意见。
 *
 * <p>WP-04 的后端门禁对 {@code CURATED_NEEDS_REVIEW} 候选强制要求「经待审核流转且 note 非空」，
 * 否则发布请求会被逐条拒绝。绑定精选候选的资讯一律按「要写审核意见」处理：
 * 精选候选无论自动通过还是待复核，发布都该留下人写的复核意见——而 note 对后端只是可选项，
 * 多写一句不会被拒。列表页的「发布资讯」若照旧直接发请求，这条路径对精选资讯永远是死路。
 */
function requiresReviewNote(status: number, candidateId: string | null | undefined): boolean {
  return status === NEWS_STATUS_PUBLISHED && candidateId != null
}

/**
 * 状态动作的措辞与图标。
 *
 * 只覆盖后端状态机里真实存在的四个值（0 草稿 / 3 待审核 / 1 已发布 / 2 下架）；
 * 可选的目标状态一律由 newsStatusOptionsForRow 给出，这里只管怎么写、画什么。
 */
const NEWS_STATUS_ACTION: Record<
  number,
  { verb: string; menu: string; icon: ReactElement }
> = {
  0: {
    verb: "转为草稿",
    menu: "转为草稿",
    icon: <FileClock size={14} strokeWidth={2} aria-hidden="true" />,
  },
  1: {
    verb: "发布",
    menu: "发布资讯",
    icon: <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />,
  },
  2: {
    verb: "下架",
    menu: "下架资讯",
    icon: <EyeOff size={14} strokeWidth={2} aria-hidden="true" />,
  },
  3: {
    verb: "提交审核",
    menu: "提交审核",
    icon: <Send size={14} strokeWidth={2} aria-hidden="true" />,
  },
}

/** 发布状态标签：语义色 + 文字，颜色只是第三重信息。 */
function NewsStatusTag({ status }: { status?: number | null }) {
  const view = newsStatusView(status)
  return (
    <span className="admin-cms__status">
      <RiskTag risk={view.risk}>{view.label}</RiskTag>
    </span>
  )
}

/**
 * 资讯管理（真实端点）。
 *
 * 结构逐字对齐用户管理页：取数事件驱动、唯一 load 由查询 / 重置 / 翻页 /
 * 删除成功后刷新调用，首次挂载只用一个 useEffect 加载一次；三态从 view 派生，
 * 用 requestSeq 递增序号挡住过期响应；删除走确认 Modal + deleting 锁；
 * 删除失败收起弹层、改用 FaultNote 页内读数。
 * 雪花 id 全程 string：列表 / 删除请求路径 / 跳编辑页都不做 Number(id) 转换。
 *
 * 筛选以 URL search params 为真源：下钻（`?status=3`）、刷新、前进后退都还原同一份条件。
 */
export function AdminNewsPage(): ReactElement {
  const navigate = useNavigate()
  // 下钻入口：仪表盘的「资讯待审核」带 ?status=3 进来，直接落到待审核筛选上。
  const [searchParams, setSearchParams] = useSearchParams()
  const query = useMemo(() => readFilterQuery(searchParams), [searchParams])

  // 输入草稿与「已应用的查询」分开：打字不触发请求，回车 / 查询按钮才提交。
  const [titleDraft, setTitleDraft] = useState(query.title)
  const [statusDraft, setStatusDraft] = useState(query.status)
  const [startDraft, setStartDraft] = useState(query.startDate)
  const [endDraft, setEndDraft] = useState(query.endDate)
  // 分页 / 排序 / 勾选连同「回第一页、清勾选」的不变式都在 hook 里。
  // 服务端排序：字段必须落在后端白名单里。
  const {
    page,
    sort,
    selectedIds,
    setSelectedIds,
    applyFilter,
    resetFilters,
    changePage,
    changeSort,
  } = useListWorkspace()

  // URL 是筛选的真源：查询、清空、浏览器前进 / 后退都从这里回填表单与分页。
  // 只在筛选键真的变化时同步（并回第一页）；挂载时页面本来就是第 1 页，不重复 setState。
  const filterKey = [query.title, query.status, query.startDate, query.endDate].join("|")
  const syncedFilterKey = useRef<string | null>(null)
  useEffect(() => {
    if (syncedFilterKey.current === filterKey) return
    const shouldReset = syncedFilterKey.current !== null
    syncedFilterKey.current = filterKey
    setTitleDraft(query.title)
    setStatusDraft(query.status)
    setStartDraft(query.startDate)
    setEndDraft(query.endDate)
    if (shouldReset) applyFilter()
  }, [filterKey, query.title, query.status, query.startDate, query.endDate, applyFilter])

  // 删除的确认目标：单行或批量（批量删除不可恢复，同样要拦一道确认）。
  const [deleteTarget, setDeleteTarget] = useState<
    { kind: "row"; row: AdminNews } | { kind: "batch"; ids: string[] } | null
  >(null)
  const [deleting, setDeleting] = useState(false)
  // 状态迁移的确认目标：把「下线类」迁移（下架 / 转为草稿）拦一道确认。
  // 单行与批量走同一套确认——批量下架的不可逆代价和单行一样。
  const [statusTarget, setStatusTarget] = useState<
    | { kind: "row"; row: AdminNews; status: number }
    | {
        kind: "batch"
        ids: string[]
        status: number
        reviewedRevisions?: Record<string, number>
        skipped: BatchSkip[]
      }
    | null
  >(null)
  // 下架原因：后端只在 note 非空时写 offlineReason，留空就等于没记原因。
  const [statusNote, setStatusNote] = useState("")
  const [actionError, setActionError] = useState<ErrorDetail | null>(null)
  const [actionNote, setActionNote] = useState<string | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)
  // 单行状态迁移中的行 id：那一行的菜单项置灰，避免连点重复提交。
  const [statusBusy, setStatusBusy] = useState<string | null>(null)

  const queryClient = useQueryClient()

  /** 已应用的筛选 + 分页：同时是查询键和请求体。 */
  const { current, pageSize } = page
  const params = useMemo<Params>(
    () => ({
      current,
      pageSize,
      ...(query.title ? { title: query.title } : {}),
      ...(query.status ? { status: Number(query.status) } : {}),
      ...(query.startDate ? { startDate: query.startDate } : {}),
      ...(query.endDate ? { endDate: query.endDate } : {}),
      ...(sort ? { sortField: sort.field, sortOrder: sort.order } : {}),
    }),
    [current, pageSize, query, sort],
  )

  const listQuery = useQuery({
    queryKey: queryKeys.admin.news(params),
    queryFn: () => listAdminNews(params),
  })
  const listFault = listQuery.error ? describeError(listQuery.error) : null

  /** 写操作成功后失效资讯域与统计域（待审核数在仪表盘上）。 */
  const refreshNews = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.newsAll }),
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.statsAll }),
    ])

  function onSearch(event: FormEvent) {
    event.preventDefault()
    setActionError(null)
    applyFilter()
    setSearchParams(
      filterToParams({
        title: titleDraft.trim(),
        status: statusDraft,
        startDate: startDraft,
        endDate: endDraft,
      }),
    )
  }

  function onReset() {
    setActionError(null)
    setTitleDraft("")
    setStatusDraft("")
    setStartDraft("")
    setEndDraft("")
    setSearchParams({})
    resetFilters()
  }

  /**
   * 状态段控件：点一下即生效，不用再按「查询」。
   * 只改状态这一项，其余已应用的筛选保持不变。
   */
  function applyStatusFilter(value: string) {
    setActionError(null)
    setStatusDraft(value)
    applyFilter()
    setSearchParams(filterToParams({ ...query, status: value }))
  }

  /**
   * 单行状态迁移：合法目标状态由 newsStatusOptionsForRow 给出，后端再校验一次。
   */
  async function changeStatus(row: AdminNews, status: number, note?: string) {
    const id = row.id
    if (!id || statusBusy) return
    setStatusBusy(id)
    setActionError(null)
    setActionNote(null)
    try {
      const result = status === NEWS_STATUS_PUBLISHED && row.currentRevisionNo != null
        ? await changeNewsStatusBatch([id], status, note, { [id]: row.currentRevisionNo })
        : await changeNewsStatusBatch([id], status, note)
      const failed = result.failed ?? 0
      if (failed > 0) {
        // 非法迁移由后端逐条裁决：这里如实回执，不假装成功。
        setActionNote(`状态未变更：${result.message ?? "该状态不允许此迁移"}`)
      } else {
        setActionNote(`${newsStatusView(status).label}：1 篇已更新。`)
        await refreshNews()
      }
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setStatusBusy(null)
    }
  }

  /**
   * 行菜单里的状态迁移入口。
   *
   * <p>下线类迁移（下架 / 转为草稿）会把内容从公开站点撤下来，误触的代价
   * 比「发布」「提交审核」大得多，所以先弹一次确认；发布与提交审核是增量动作，直接执行。
   * 例外是精选资讯的发布：后端要求当场留下人工审核意见，没有输入框这条路径永远发不出去，
   * 所以它也走同一道确认弹层（弹层里带审核意见输入框）。
   */
  function requestStatusChange(row: AdminNews, status: number) {
    if (status === NEWS_STATUS_DRAFT || status === NEWS_STATUS_OFFLINE
        || requiresReviewNote(status, row.curationCandidateId)) {
      setStatusTarget({ kind: "row", row, status })
      setStatusNote("")
      return
    }
    void changeStatus(row, status)
  }

  /**
   * 批量发布是否需要审核意见：选中的行里只要有一条绑定了精选候选就要；
   * 不在当前页的行无从判断，同样按「要写」处理（多写一句后端不会拒）。
   */
  function batchPublishNeedsNote(ids: string[]): boolean {
    const pageRows = listQuery.data?.records ?? []
    return ids.some((id) => {
      const row = pageRows.find((candidate) => candidate.id === id)
      return !row || requiresReviewNote(NEWS_STATUS_PUBLISHED, row.curationCandidateId)
    })
  }

  /** 跳过原因：说清是哪一条规则挡住了，不写一句笼统的「不满足条件」。 */
  function skipReason(row: AdminNews, target: number): string {
    const to = newsStatusView(target).label
    if (row.status === NEWS_STATUS_DRAFT && target === NEWS_STATUS_PUBLISHED) {
      return `精选候选草稿需先「提交审核」，不能直接「${to}」`
    }
    return `「${newsStatusView(row.status).label}」不能直接转为「${to}」`
  }

  /**
   * 批量迁移前按后端迁移表分区：注定被拒的行不送进请求，连跳过原因一起写进回执。
   * 不在当前页的行（理论上勾选会随翻页清空，仍可能因刷新脱页）无从判断，
   * 保留给后端逐条裁决——多处理一条比悄悄丢掉一条安全。
   */
  function partitionBatch(ids: string[], status: number): {
    eligibleIds: string[]
    skipped: BatchSkip[]
  } {
    const pageRows = listQuery.data?.records ?? []
    const eligibleIds: string[] = []
    const skipped: BatchSkip[] = []
    for (const id of ids) {
      const row = pageRows.find((candidate) => candidate.id === id)
      if (!row) {
        eligibleIds.push(id)
        continue
      }
      const allowed = newsStatusOptionsForRow(row.status, row.curationCandidateId).some(
        (option) => option.value === status,
      )
      if (allowed) {
        eligibleIds.push(id)
      } else {
        skipped.push({ id, title: row.title || "未命名资讯", reason: skipReason(row, status) })
      }
    }
    return { eligibleIds, skipped }
  }

  /** 跳过清单的一句话回执；没有跳过的返回空串。 */
  function describeSkipped(skipped: BatchSkip[]): string {
    if (skipped.length === 0) return ""
    return `跳过 ${skipped.length} 篇：${skipped
      .map((item) => `${item.title}（${item.reason}）`)
      .join("；")}。`
  }

  /**
   * 批量状态迁移的入口。
   *
   * <p>先排除不满足迁移条件的行：它们送上去必然被后端逐条拒绝，
   * 留在请求里只会让回执把「跳过的」说成「失败的」。
   * 批量下架与单行下架的不可逆代价一样，同样走确认弹层；
   * 批量发布是增量动作，直接执行——除非其中有精选资讯，需要先写审核意见。
   */
  function requestBatchStatus(status: number) {
    if (selectedIds.length === 0) return
    const { eligibleIds, skipped } = partitionBatch(selectedIds, status)
    if (eligibleIds.length === 0) {
      setActionError(null)
      setActionNote(
        `批量${NEWS_STATUS_ACTION[status].verb}：选中的 ${selectedIds.length} 篇都不满足条件，未发送请求。${describeSkipped(skipped)}`,
      )
      return
    }
    if (status === NEWS_STATUS_DRAFT || status === NEWS_STATUS_OFFLINE
        || (status === NEWS_STATUS_PUBLISHED && batchPublishNeedsNote(eligibleIds))) {
      const reviewedRevisions = status === NEWS_STATUS_PUBLISHED
        ? Object.fromEntries((listQuery.data?.records ?? []).flatMap(({ id, currentRevisionNo }) =>
          id != null && eligibleIds.includes(id) && currentRevisionNo != null
            ? [[id, currentRevisionNo]]
            : [],
        ))
        : undefined
      setStatusTarget({ kind: "batch", ids: eligibleIds, status, reviewedRevisions, skipped })
      setStatusNote("")
      return
    }
    void runBatch(
      `批量${NEWS_STATUS_ACTION[status].verb}`,
      () => changeNewsStatusBatch(eligibleIds, status),
      skipped,
    )
  }

  function closeStatusConfirm() {
    if (statusBusy) return
    setStatusTarget(null)
    setStatusNote("")
  }

  /**
   * 当前弹层的迁移是否必须写审核意见。
   *
   * <p>只有精选资讯的发布会走到这里：后端对 {@code CURATED_NEEDS_REVIEW} 候选强制 note 非空，
   * 空着提交必然被逐条拒绝，所以按钮直接禁用、提交函数再守一道。
   */
  const statusNoteRequired = statusTarget != null
    && statusTarget.status === NEWS_STATUS_PUBLISHED
    && (statusTarget.kind === "batch"
      || requiresReviewNote(statusTarget.status, statusTarget.row.curationCandidateId))

  async function confirmStatusChange() {
    if (!statusTarget || statusBusy) return
    const target = statusTarget
    const note = statusNote.trim() ? statusNote.trim() : undefined
    if (statusNoteRequired && !note) return
    setStatusTarget(null)
    setStatusNote("")
    if (target.kind === "row") {
      await changeStatus(target.row, target.status, note)
      return
    }
    await runBatch(
      `批量${NEWS_STATUS_ACTION[target.status].verb}`,
      () => target.reviewedRevisions
        ? changeNewsStatusBatch(target.ids, target.status, note, target.reviewedRevisions)
        : changeNewsStatusBatch(target.ids, target.status, note),
      target.skipped,
    )
  }

  function openDelete(row: AdminNews) {
    setActionError(null)
    setDeleteTarget({ kind: "row", row })
  }

  function requestBatchDelete() {
    if (selectedIds.length === 0) return
    setActionError(null)
    setDeleteTarget({ kind: "batch", ids: [...selectedIds] })
  }

  function closeDelete() {
    if (deleting) return
    setDeleteTarget(null)
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return
    const target = deleteTarget
    setDeleting(true)
    setActionError(null)
    try {
      if (target.kind === "row") {
        const id = target.row.id
        if (!id) {
          // 缺 id 的空白行不该发出带空路径的请求：收起弹层，让页内提示露出来。
          setDeleteTarget(null)
          return
        }
        await deleteNews(id) // 雪花 id 全程保持 string，绝不转成数字
        setDeleteTarget(null)
        setSelectedIds((prev) => prev.filter((item) => item !== id))
        // 删除是不可撤销的动作，回执写清删掉了什么，别让列表消失成为唯一证据。
        setActionNote(`已删除资讯「${target.row.title}」。`)
        await refreshNews()
        return
      }
      // 批量删除：逐条执行，部分失败如实回执。
      const result = await deleteNewsBatch(target.ids)
      const succeeded = result.succeeded ?? 0
      const failed = result.failed ?? 0
      setDeleteTarget(null)
      setActionNote(
        failed > 0
          ? `批量删除：成功 ${succeeded} 篇，失败 ${failed} 篇。${result.message ?? ""}`
          : `批量删除：成功 ${succeeded} 篇。`,
      )
      if (failed === 0) {
        setSelectedIds([])
      } else if (result.failedIds && result.failedIds.length > 0) {
        // 部分失败时把勾选收窄到失败的那几条：下一步就是重试它们。
        // 让已经成功的行继续留在勾选里，只会诱导管理员把同一批再提交一遍。
        setSelectedIds(result.failedIds)
      }
      await refreshNews()
    } catch (cause) {
      const detail = describeError(cause)
      setDeleteTarget(null) // 收起弹层，让页内提示露出来
      setActionError(detail)
    } finally {
      setDeleting(false)
    }
  }

  /**
   * 批量动作：逐条执行，部分失败如实回执。
   * 被排除的行（§requestBatchStatus 的 skipped）单独说成「跳过」并带上原因，
   * 不与后端的「失败」混在一个数里。
   */
  async function runBatch(
    label: string,
    action: () => Promise<BatchResult>,
    skipped: BatchSkip[] = [],
  ) {
    if (batchBusy || selectedIds.length === 0) return
    setBatchBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      const result = await action()
      const succeeded = result.succeeded ?? 0
      const failed = result.failed ?? 0
      const counts = [`成功 ${succeeded} 篇`]
      if (failed > 0) counts.push(`失败 ${failed} 篇`)
      if (skipped.length > 0) counts.push(`跳过 ${skipped.length} 篇`)
      const detail = [result.message?.trim(), describeSkipped(skipped)].filter(Boolean).join(" ")
      setActionNote(`${label}：${counts.join("，")}。${detail ? ` ${detail}` : ""}`)
      if (failed === 0) {
        setSelectedIds([])
      } else if (result.failedIds && result.failedIds.length > 0) {
        // 部分失败时把勾选收窄到失败的那几条：下一步就是重试它们。
        // 让已经成功的行继续留在勾选里，只会诱导管理员把同一批再提交一遍。
        setSelectedIds(result.failedIds)
      }
      await refreshNews()
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setBatchBusy(false)
    }
  }

  const columns: Column<AdminNews>[] = [
    {
      key: "title",
      title: "标题 / 摘要",
      sortable: true,
      // 列宽用百分比：固定表格布局里百分比列是定值，像素列会把余量独吞。
      // 标题列不给宽度时，它会吃掉整条余量（1920 档约 860px），而摘要只有
      // 一行短文，中间空出一大片。四列按内容分量分配合计 100%（勾选列 4%，
      // 见 admin-polish-cms.css），空腔摊到几列之间，不再堆在首列。
      // 窄屏换卡片后这些宽度整体失效。
      width: "34%",
      render: (row) => {
        // 摘要在后端就有（正文前 30 字）；没有摘要的老数据从正文开头取一段，
        // 口径与公开页一致，不另编一段话。
        const excerpt = newsExcerpt(row.content, row.summary, SUMMARY_LIMIT)
        return (
          <div className="admin-cms__titlecell">
            {/* 封面内联在标题格：单开一列的话，没有封面的资讯会排出一整列灰占位。
                没有封面时留同尺寸空槽，保证标题左边缘逐行对齐。 */}
            {row.coverImage ? (
              <img
                className="admin-cms__titlethumb"
                src={row.coverImage}
                alt=""
                width={40}
                height={40}
                loading="lazy"
              />
            ) : (
              <span
                className="admin-cms__titlethumb admin-cms__titlethumb--empty"
                aria-hidden="true"
              />
            )}
            <span className="admin-cms__titlecell__main">{row.title || "未命名资讯"}</span>
            <span className="admin-cms__titlecell__sub" title={excerpt || undefined}>
              {truncateSummary(excerpt)}
            </span>
          </div>
        )
      },
    },
    {
      key: "status",
      title: "发布状态",
      width: "18%",
      sortable: true,
      // status 由后端 NewsVO 暴露（0 草稿 / 3 待审核 / 1 已发布 / 2 下架）；缺省读「未知」。
      render: (row) => (
        <div className="admin-cms__statuscell">
          <NewsStatusTag status={row.status} />
          {/* 下架原因：审核留痕，挂在状态下面，不另开一列。 */}
          {row.status === 2 && row.offlineReason ? (
            <span className="admin-cms__statusreason" title={row.offlineReason}>
              {row.offlineReason}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: "publishTime",
      title: "作者 / 发布时间",
      width: "22%",
      sortable: true,
      render: (row) => (
        <div className="admin-cms__metacell">
          <span className="admin-cms__metacell__name">{row.author || "未署名"}</span>
          {/* 与诊断台账、仪表盘同一条读数格式；原始 ISO 留在 title 里供核对。 */}
          <span className="admin-cms__metacell__time num" title={row.publishTime || undefined}>
            {formatTimestamp(row.publishTime)}
          </span>
        </div>
      ),
    },
    {
      key: "action",
      title: "操作",
      width: "22%",
      render: (row) => {
        // 可选目标状态只来自后端状态机（newsStatusOptionsForRow）：先按迁移表收窄，再摘掉
        // 精选候选草稿的「发布」——那条路后端必然拒绝（见 newsStatusOptionsForRow）。
        const targets = newsStatusOptionsForRow(row.status, row.curationCandidateId).filter(
          (option) => option.value !== row.status,
        )
        return (
          <div className="admin-dt__row-actions admin-news__rowactions" data-news-id={row.id}>
            {/* 主动作（编辑）收进图标按钮：窄屏下文字版会把操作列撑到
                盖住标题列；标签交给 title/aria-label。 */}
            <button
              type="button"
              className="admin-btn admin-btn--primary admin-btn--icon-sm"
              title="编辑资讯"
              aria-label={`编辑资讯：${row.title || "未命名资讯"}`}
              onClick={() => navigate(`/admin/news/${row.id}/edit`)}
            >
              <Pencil size={14} strokeWidth={2} aria-hidden="true" />
            </button>
            <RowMenu
              label={`更多资讯操作：${row.title || row.id}`}
              items={[
                ...targets.map((option) => ({
                  label: NEWS_STATUS_ACTION[option.value].menu,
                  icon: NEWS_STATUS_ACTION[option.value].icon,
                  disabled: !row.id || statusBusy === row.id,
                  onSelect: () => requestStatusChange(row, option.value),
                })),
                "separator" as const,
                {
                  label: "删除资讯",
                  icon: <Trash2 size={14} strokeWidth={2} aria-hidden="true" />,
                  danger: true,
                  disabled: !row.id,
                  onSelect: () => openDelete(row),
                },
              ]}
            />
          </div>
        )
      },
    },
  ]

  // 三态同源：loading / error / 数据都从同一个查询读；加载与出错时 rows 都是 undefined。
  const rows = listQuery.data?.records
  const total = listQuery.data?.total ?? 0
  const activeFilters =
    (query.title ? 1 : 0) +
    (query.status ? 1 : 0) +
    (query.startDate ? 1 : 0) +
    (query.endDate ? 1 : 0)

  // 草稿里有几项还没按「查询」提交：状态 chip 即时生效，标题与日期不即时。
  const pendingFilterCount = [
    titleDraft.trim() !== query.title,
    statusDraft !== query.status,
    startDraft !== query.startDate,
    endDraft !== query.endDate,
  ].filter(Boolean).length

  // 390px 档：筛选面板默认收进一条紧凑工具栏，字段区折叠；
  // 已应用筛选数常驻可见，折叠态也不会骗用户「没有条件在生效」。
  const compact = useMediaQuery("(max-width: 640px)")
  const [filtersOpen, setFiltersOpen] = useState(false)
  const showFields = !compact || filtersOpen

  return (
    <div className="admin-news">
      <AdminPageHead
        code="03"
        title="资讯管理"
        eyebrow="ADMIN · NEWS"
        description="管理资讯的草稿、审核与发布生命周期。编辑正文在独立的内容工作台完成。"
        meta={
          <span className="admin-filter__note num">
            {listQuery.data ? `共 ${total} 篇资讯` : "资讯数读取中"}
          </span>
        }
        actions={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => navigate("/admin/news-workbench")}
            >
              <Layers size={15} strokeWidth={2} aria-hidden="true" />
              资讯引擎工作台
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--primary admin-news__new"
              onClick={() => navigate("/admin/news/new/edit")}
            >
              <Pencil size={15} strokeWidth={2} aria-hidden="true" />
              新建资讯
            </button>
          </>
        }
      />

      <section className="admin-filter" aria-label="资讯筛选">
        <form className="admin-news__form" onSubmit={onSearch}>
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
          {/* 发布状态是枚举：段控件一次点得中，不用先点开下拉才知道有哪些值。
              这一段常驻可见——最常用的筛选不该藏在「展开筛选」后面。 */}
          <div className="admin-cms__chipsgroup">
            <span className="admin-cms__chipslabel" id="admin-news-status-label">
              发布状态 · STATUS
            </span>
            <div
              className="admin-cms__chips"
              role="group"
              aria-labelledby="admin-news-status-label"
            >
              <button
                type="button"
                className="admin-cms__chip"
                aria-pressed={query.status === ""}
                onClick={() => applyStatusFilter("")}
              >
                全部状态
              </button>
              {NEWS_STATUS_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="admin-cms__chip"
                  aria-pressed={query.status === String(option.value)}
                  onClick={() => applyStatusFilter(String(option.value))}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          {showFields ? (
          <div className="admin-filter__fields admin-news__fields">
          <label className="admin-news__field">
            <span className="admin-news__label">标题 · TITLE</span>
            <input
              className="admin-news__input"
              type="text"
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              placeholder="按标题模糊检索…"
              aria-label="标题"
            />
          </label>
          <label className="admin-news__field admin-news__field--narrow">
            <span className="admin-news__label">发布自 · FROM</span>
            <input
              className="admin-news__input"
              type="date"
              value={startDraft}
              onChange={(event) => setStartDraft(event.target.value)}
              aria-label="发布时间起"
            />
          </label>
          <label className="admin-news__field admin-news__field--narrow">
            <span className="admin-news__label">发布至 · TO</span>
            <input
              className="admin-news__input"
              type="date"
              value={endDraft}
              onChange={(event) => setEndDraft(event.target.value)}
              aria-label="发布时间止"
            />
          </label>
          </div>
          ) : null}
        </form>
      </section>

      {actionError ? (
        <FaultNote
          className="admin-news__fault"
          fault={fault({
            severity: "attention",
            kind: "client",
            title: actionError.text,
            code: actionError.code,
          })}
        />
      ) : null}

      {actionNote ? <p className="admin-news__note num">{actionNote}</p> : null}

      <BatchBar count={selectedIds.length} onClear={() => setSelectedIds([])} label="资讯批量操作">
        <button
          type="button"
          className="admin-btn admin-btn--primary"
          disabled={batchBusy}
          onClick={() => requestBatchStatus(1)}
        >
          批量发布
        </button>
        {/* 下架与删除都不可逆（内容撤下 / 记录消失），与单行走同一道确认。 */}
        <button
          type="button"
          className="admin-btn admin-btn--ghost"
          disabled={batchBusy}
          onClick={() => requestBatchStatus(2)}
        >
          批量下架
        </button>
        <button
          type="button"
          className="admin-btn admin-btn--danger"
          disabled={batchBusy}
          onClick={requestBatchDelete}
        >
          批量删除
        </button>
      </BatchBar>

      <section className="admin-news__table" aria-label="资讯列表">
        <DataTable<AdminNews>
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id ?? ""}
          loading={listQuery.isPending}
          error={listFault?.text ?? null}
          emptyText="还没有资讯"
          emptyContent={
            <AdminEmpty
              icon={Newspaper}
              title={activeFilters > 0 ? "没有符合筛选条件的资讯" : "还没有资讯"}
              description={
                activeFilters > 0
                  ? "当前筛选条件下没有资讯。放宽标题、状态或发布时间后再看。"
                  : "还没有任何资讯。新建一篇后，它会先以草稿出现在这里。"
              }
              action={
                /* 空态也要有出口（DESIGN.md §3.11：一句说明 + 一个 CTA）：
                   有筛选就给「清空筛选」，没筛选就给本页的主操作。 */
                activeFilters > 0 ? (
                  <button
                    type="button"
                    className="admin-btn admin-btn--ghost"
                    onClick={onReset}
                  >
                    清空筛选
                  </button>
                ) : (
                  <button
                    type="button"
                    className="admin-btn admin-btn--primary"
                    onClick={() => navigate("/admin/news/new/edit")}
                  >
                    新建资讯
                  </button>
                )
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
          selectable
          selectedKeys={selectedIds}
          onSelectionChange={setSelectedIds}
          isRowSelectable={(row) => !!row.id}
        />
      </section>

      <p className="admin-news__footer num">
        列出的是全站资讯（管理员视角）；发布状态由后端状态机裁决，非法迁移会被逐条拒绝
      </p>

      <Modal
        open={statusTarget != null}
        title={statusTarget ? NEWS_STATUS_ACTION[statusTarget.status].verb : "状态变更"}
        onClose={closeStatusConfirm}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={closeStatusConfirm}
              disabled={statusBusy != null}
            >
              取消
            </button>
            <button
              type="button"
              className={`admin-btn ${
                statusTarget?.status === NEWS_STATUS_PUBLISHED
                  ? "admin-btn--primary"
                  : "admin-btn--danger"
              }`}
              onClick={confirmStatusChange}
              disabled={statusBusy != null || (statusNoteRequired && !statusNote.trim())}
            >
              {statusTarget ? `确认${NEWS_STATUS_ACTION[statusTarget.status].verb}` : "确认"}
            </button>
          </>
        }
      >
        {statusTarget ? (
          <>
            <p className="admin-news__modal-text">
              确认把
              {statusTarget.kind === "batch" ? (
                <span className="admin-news__modal-title">选中的 {statusTarget.ids.length} 篇资讯</span>
              ) : (
                <>
                  资讯{" "}
                  <span className="admin-news__modal-title">{statusTarget.row.title}</span>{" "}
                </>
              )}
              {statusTarget.status === NEWS_STATUS_OFFLINE
                ? "下架？下架后公开站点不再显示，可再次发布回来。"
                : statusTarget.status === NEWS_STATUS_PUBLISHED
                  ? "发布？发布后公开站点立即可见，需要撤下时走「下架」。"
                  : "转为草稿？转为草稿后公开站点不再显示，可再次发布回来。"}
            </p>
            {/* 批量确认前列出会被跳过的行：确认框说「选中的 N 篇」，
                N 是实际会处理的篇数；被规则排除的行与原因也要当场看见，
                别让管理员以为它们一起处理了。 */}
            {statusTarget.kind === "batch" && statusTarget.skipped.length > 0 ? (
              <div className="admin-news__skipnote">
                <p className="admin-news__modal-text">
                  以下 {statusTarget.skipped.length} 篇不满足条件，本次会跳过：
                </p>
                <ul className="admin-news__skiplist">
                  {statusTarget.skipped.map((item) => (
                    <li key={item.id}>
                      <span className="admin-news__skipname">{item.title}</span>
                      <span className="admin-news__skipreason">{item.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {/* 下架原因：后端只在 note 非空时写 offlineReason。
                不给输入框，这张表里的「下架原因」就永远是空的。
                精选资讯的发布同理：后端要求 note 非空，没有输入框就永远发不出去。 */}
            {statusTarget.status === NEWS_STATUS_OFFLINE ? (
              <label className="admin-news__notefield">
                <span className="admin-news__notelabel">下架原因（会写进审核留痕）</span>
                <textarea
                  className="admin-news__noteinput"
                  rows={3}
                  value={statusNote}
                  onChange={(event) => setStatusNote(event.target.value)}
                  placeholder="例：内容涉及未授权的第三方材料，待复核后重新发布。"
                />
              </label>
            ) : statusTarget.status === NEWS_STATUS_PUBLISHED ? (
              <div className="admin-news__notefield">
                <label className="admin-news__notelabel" htmlFor="news-publish-note">
                  审核意见（会写进审核留痕，必填）
                </label>
                <textarea
                  id="news-publish-note"
                  className="admin-news__noteinput"
                  rows={3}
                  value={statusNote}
                  aria-required="true"
                  onChange={(event) => setStatusNote(event.target.value)}
                  placeholder="例：已核对来源、许可与适用范围，结论与证据快照一致，予以发布。"
                />
                <p className="admin-news__notehint">
                  精选资讯发布必须留下人工复核意见：来源、许可、适用范围和结论各核对过什么。
                </p>
              </div>
            ) : null}
          </>
        ) : null}
      </Modal>

      <Modal
        open={deleteTarget != null}
        title="删除资讯"
        onClose={closeDelete}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={closeDelete}
              disabled={deleting}
            >
              取消
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--danger"
              onClick={confirmDelete}
              disabled={deleting}
            >
              {deleting ? "删除中…" : "确认删除"}
            </button>
          </>
        }
      >
        {deleteTarget ? (
          <p className="admin-news__modal-text">
            {deleteTarget.kind === "batch" ? (
              <>
                确定删除选中的{" "}
                <span className="admin-news__modal-title">{deleteTarget.ids.length} 篇资讯</span>{" "}
                吗？删除后不可恢复。
              </>
            ) : (
              <>
                确定删除资讯{" "}
                <span className="admin-news__modal-title">{deleteTarget.row.title}</span>{" "}
                吗？删除后不可恢复。
              </>
            )}
          </p>
        ) : null}
      </Modal>
    </div>
  )
}

export default AdminNewsPage
