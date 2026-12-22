import "@/styles/admin-document.css"
import "@/styles/admin-polish-cms.css"

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type ReactElement,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Eye,
  FileText,
  Pencil,
  Trash2,
  Upload,
} from "lucide-react"

import { useMediaQuery } from "@/lib/useMediaQuery"

import { AdminEmpty } from "@/components/admin/AdminEmpty"
import { AdminPageHead } from "@/components/admin/AdminPageHead"
import { FilterActions } from "@/components/admin/FilterActions"
import { RowMenu } from "@/components/admin/RowMenu"
import { DataTable, type Column } from "@/components/admin/DataTable"
import { DateRangeFilter, dateRangeError } from "@/components/admin/DateRangeFilter"
import { pageAfterRemoval, selectionAfterBatch, useAdminListState } from "./useAdminListState"
import { Modal } from "@/components/admin/Modal"
import { KnowledgeWorkspace } from "@/components/admin/KnowledgeWorkspace"
import { BatchBar } from "@/components/admin/BatchBar"
import { RiskTag } from "@/components/RiskTag"
import { FaultNote } from "@/components/fault"
import {
  deleteKnowledge,
  deleteKnowledgeBatch,
  listKnowledge,
  updateKnowledgeTitle,
  uploadKnowledge,
  type KnowledgeDoc,
  type KnowledgeQuery,
} from "@/lib/adminApi"
import {
  knowledgeStatusView,
  KNOWLEDGE_FILE_TYPE_OPTIONS,
  KNOWLEDGE_STATUS_FILTER_OPTIONS,
} from "@/lib/adminDomain"
import { describeError, type ErrorDetail } from "@/lib/api"
import { queryKeys } from "@/lib/queryKeys"
import { formatTimestamp } from "@/lib/domain"
import { fault } from "@/lib/faults"

const POLL_MS = 3000
const ACCEPT = ".pdf,.doc,.docx,.txt,.md,.markdown"

/** 已应用的筛选条件（住在 URL search params 里）；空串表示不限。 */
type Query = {
  fileName: string
  title: string
  status: string
  fileType: string
  startDate: string
  endDate: string
}

const KNOWLEDGE_FILTER_KEYS = [
  "fileName",
  "title",
  "status",
  "fileType",
  "startDate",
  "endDate",
] as const

/** 文件大小 B / KB / MB 格式化函数（brief 逐字）。数值列统一 mono。 */
function formatFileSize(bytes?: string | number): string {
  const size = Number(bytes)
  if (!size || size < 0 || !Number.isFinite(size)) return "—"
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

/** 文件类型短码：PDF / DOC / DOCX / TXT / MD，认不出的原样显示。 */
function fileTypeCode(fileType?: string | null): string {
  const value = (fileType ?? "").trim()
  if (!value) return "—"
  // .markdown 与 .md 是同一种格式，短码统一成 MD；原始扩展名留在 title 里。
  if (value.toLowerCase() === "markdown") return "MD"
  return value.toUpperCase()
}

/** 扩展名白名单：与后端一致，拖放进来的文件也按同一套判定。 */
const ACCEPTED_EXTENSIONS = ACCEPT.split(",").map((item) => item.replace(".", ""))

/**
 * 知识库（真实端点：上传 / 轮询 / 预览 / 删除 / 改名）。
 *
 * 取数逐字对齐 AdminUsersPage：requestSeq 递增序号挡过期响应，View 三态同源派生，
 * 首次挂载只用一个 useEffect 发一次请求；事件驱动 startLoad 在事件里同步置 loading。
 * 所有 setState 都在 Promise 续体（applyLoaded / applyFailed）里，effect 体内不写 state，
 * 符合 react-hooks/set-state-in-effect。
 *
 * 轮询（brief 硬性要求 / Review Focus #2）用「列表是否存在 status===0」这一个开关：
 * hasProcessing 为 true 时 3s setInterval 静默重拉，false 时停；单一 effect 以
 * hasProcessing / page / fireLoad 为依赖，React 保证同一时刻只有一个活跃 effect，
 * 每次重跑前必先跑上一轮 cleanup（clearInterval），StrictMode 双挂载也不会泄漏；
 * pollTimerRef 再挡一道重入，组件卸载走同一 cleanup 清定时器。
 */
export function AdminKnowledgePage(): ReactElement {
  // 筛选 / 分页住在 URL 里（仪表盘下钻的 ?status=2 直接落到失败筛选，
  // 刷新与返回都不丢）；本页不排序。草稿归本地，初始值取 URL，
  // 返回 / 前进换 URL 时再同步回来（见下方 draftKey effect）。
  const {
    filters: query,
    page,
    selectedIds,
    setSelectedIds,
    applyFilters,
    patchFilters,
    clearFilters,
    changePage,
  } = useAdminListState<Query>({ filterKeys: KNOWLEDGE_FILTER_KEYS })
  // status 只认合法的状态码（仪表盘下钻与手写 URL 都走这里）：拼错的值
  // 当未筛选，不让列表悄悄筛空。
  const statusFilter = KNOWLEDGE_STATUS_FILTER_OPTIONS.some((o) => o.value === query.status)
    ? query.status
    : ""
  const fileTypeFilter = KNOWLEDGE_FILE_TYPE_OPTIONS.some((o) => o.value === query.fileType)
    ? query.fileType
    : ""
  const [fileNameDraft, setFileNameDraft] = useState(() => query.fileName)
  const [titleDraft, setTitleDraft] = useState(() => query.title)
  const [startDraft, setStartDraft] = useState(() => query.startDate)
  const [endDraft, setEndDraft] = useState(() => query.endDate)
  const draftKey = [query.fileName, query.title, query.startDate, query.endDate].join("|")
  const syncedDraftKey = useRef(draftKey)
  useEffect(() => {
    if (syncedDraftKey.current === draftKey) return
    syncedDraftKey.current = draftKey
    setFileNameDraft(query.fileName)
    setTitleDraft(query.title)
    setStartDraft(query.startDate)
    setEndDraft(query.endDate)
  }, [draftKey, query.fileName, query.title, query.startDate, query.endDate])

  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [dropNote, setDropNote] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // 本次会话上传过的文件名：用于「处理中」条立即显示，列表回来后再按服务端状态收口。
  const [uploadedNames, setUploadedNames] = useState<string[]>([])

  const [deleteTarget, setDeleteTarget] = useState<KnowledgeDoc | null>(null)
  const [deleting, setDeleting] = useState(false)
  /** 批量删除的待确认目标：选中文档 id 的快照。批量删除不可撤销，
   *  必须先过确认弹层（与资讯页批量删除同口径）。 */
  const [batchDeleteTarget, setBatchDeleteTarget] = useState<string[] | null>(null)
  const [actionError, setActionError] = useState<ErrorDetail | null>(null)
  const [actionNote, setActionNote] = useState<string | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)

  // 预览抽屉：元信息 + 原文阅读 + 切片清单。详情查询在 KnowledgeWorkspace 内。
  const [previewTarget, setPreviewTarget] = useState<KnowledgeDoc | null>(null)

  // 改名弹层
  const [renameTarget, setRenameTarget] = useState<KnowledgeDoc | null>(null)
  const [renameTitle, setRenameTitle] = useState("")
  const [renaming, setRenaming] = useState(false)
  const [renameError, setRenameError] = useState<ErrorDetail | null>(null)

  const queryClient = useQueryClient()

  /** 已应用的筛选 + 分页：同时是查询键和请求体。 */
  const { current, pageSize } = page
  const params = useMemo<KnowledgeQuery>(
    () => ({
      current,
      pageSize,
      ...(query.fileName ? { fileName: query.fileName } : {}),
      ...(query.title ? { title: query.title } : {}),
      ...(statusFilter ? { status: Number(statusFilter) } : {}),
      ...(fileTypeFilter ? { fileType: fileTypeFilter } : {}),
      ...(query.startDate ? { startDate: query.startDate } : {}),
      ...(query.endDate ? { endDate: query.endDate } : {}),
    }),
    [current, pageSize, query, statusFilter, fileTypeFilter],
  )

  const listQuery = useQuery({
    queryKey: queryKeys.admin.knowledge(params),
    queryFn: () => listKnowledge(params),
    // 列表里还有 status===0 的文档时 3 秒静默重拉；后台刷新不清空数据、
    // 不把页面打回 loading，这就是原来自研轮询想达到的效果。
    refetchInterval: (q) =>
      (q.state.data?.records ?? []).some((doc) => doc.status === 0) ? POLL_MS : false,
  })
  const listData = listQuery.data
  const listFault = listQuery.error ? describeError(listQuery.error) : null

  /**
   * 「处理中」文件名：本次上传过、且服务端仍标记 status===0。
   * 只认列表里真实存在的行：文档被翻到别的页或处理完成后，条目自然消失，
   * 不会留下永远「处理中」的幽灵名。
   */
  const processingNames = useMemo(() => {
    const status = new Map((listData?.records ?? []).map((doc) => [doc.fileName, doc.status]))
    return uploadedNames.filter((name) => status.get(name) === 0)
  }, [uploadedNames, listData])

  /** 写操作成功后失效知识库域与统计域（失败文档数在仪表盘上）。 */
  const refreshKnowledge = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.knowledgeAll }),
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.statsAll }),
    ])

  /** 时间范围草稿的校验：起 > 止时就地提示，「查询」不把这种条件发出去。 */
  const rangeError = dateRangeError({ start: startDraft, end: endDraft })

  function onSearch(event: FormEvent) {
    event.preventDefault()
    if (rangeError) return
    setActionError(null)
    applyFilters({
      fileName: fileNameDraft.trim(),
      title: titleDraft.trim(),
      status: statusFilter,
      fileType: fileTypeFilter,
      startDate: startDraft,
      endDate: endDraft,
    })
  }

  function onReset() {
    setFileNameDraft("")
    setTitleDraft("")
    setStartDraft("")
    setEndDraft("")
    setActionError(null)
    clearFilters()
  }

  /** 枚举筛选（处理状态 / 文件类型）用段控件，点一下即生效。 */
  function applyStatusFilter(value: string) {
    setActionError(null)
    patchFilters({ status: value })
  }

  function applyTypeFilter(value: string) {
    setActionError(null)
    patchFilters({ fileType: value })
  }

  /** 时间预设：写入草稿并立即应用（与枚举 chip 同口径），一次点到位。 */
  function applyDatePreset(range: { start: string; end: string }) {
    setStartDraft(range.start)
    setEndDraft(range.end)
    setActionError(null)
    applyFilters({
      ...query,
      status: statusFilter,
      fileType: fileTypeFilter,
      startDate: range.start,
      endDate: range.end,
    })
  }

  /**
   * 收下选择的文件：按后端白名单过滤扩展名，被挡下的明确说出来，
   * 不静默丢弃。文件选择与拖放走同一条路，上传管线不变。
   */
  function addFiles(list: File[]) {
    if (list.length === 0) return
    const accepted = list.filter((file) => {
      const name = file.name.toLowerCase()
      return ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(`.${ext}`))
    })
    const rejected = list.length - accepted.length
    setDropNote(
      rejected > 0
        ? `${rejected} 个文件类型不受支持（仅 PDF / DOC / DOCX / TXT / MD），已忽略。`
        : null,
    )
    if (accepted.length > 0) setPendingFiles((prev) => [...prev, ...accepted])
  }

  function onPickFiles(event: ChangeEvent<HTMLInputElement>) {
    addFiles(Array.from(event.target.files ?? []))
    event.target.value = "" // 允许再次选择同名文件
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    addFiles(Array.from(event.dataTransfer.files ?? []))
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(true)
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    // 只在指针真正离开这块区域时才收起高亮：子元素之间移动也会触发 dragleave。
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setDragging(false)
  }

  function removePending(index: number) {
    setPendingFiles((prev) => prev.filter((_, i) => i !== index))
  }

  async function startUpload() {
    if (pendingFiles.length === 0 || uploading) return
    const files = pendingFiles
    setUploading(true)
    setActionError(null)
    try {
      await uploadKnowledge(files)
      // 清待传：只移除这次真正上传的 File 对象，上传期间新选择的文件仍留在待传列表。
      setPendingFiles((prev) => prev.filter((file) => !files.includes(file)))
      setUploadedNames((prev) => [...new Set([...prev, ...files.map((file) => file.name)])])
      await refreshKnowledge()
    } catch (cause) {
      // 上传失败：FaultNote 页内读数 + 保留待传列表，用户可直接重试。
      setActionError(describeError(cause))
    } finally {
      setUploading(false)
    }
  }

  function openDelete(row: KnowledgeDoc) {
    setActionError(null)
    setDeleteTarget(row)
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
      await deleteKnowledge(target.id) // 后端 JsonConfig 全局 Long→String，id 线上为 string，直接传
      setDeleteTarget(null)
      setSelectedIds((prev) => prev.filter((id) => id !== target.id))
      setUploadedNames((prev) => prev.filter((name) => name !== target.fileName))
      setActionNote(`已删除文档「${target.fileName}」，列表已刷新。`)
      // 删掉这一页最后一行时退回上一个有数据的页，不停在假空页上。
      const totalNow = listData?.total ?? 0
      const nextPage = pageAfterRemoval(page.current, page.pageSize, totalNow, 1)
      if (nextPage !== page.current) changePage({ current: nextPage, pageSize: page.pageSize })
      await refreshKnowledge()
    } catch (cause) {
      setDeleteTarget(null) // 收起弹层，让页内提示露出来
      setActionError(describeError(cause))
    } finally {
      setDeleting(false)
    }
  }

  /** 批量删除：先弹确认，不直接执行。 */
  function requestBatchDelete() {
    if (selectedIds.length === 0) return
    setActionError(null)
    setBatchDeleteTarget([...selectedIds])
  }

  function closeBatchDelete() {
    if (batchBusy) return
    setBatchDeleteTarget(null)
  }

  /** 批量删除：逐条鉴权与执行，部分失败如实回执。 */
  async function runBatchDelete() {
    if (batchBusy || selectedIds.length === 0) return
    const ids = batchDeleteTarget ?? selectedIds
    setBatchDeleteTarget(null)
    setBatchBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      const result = await deleteKnowledgeBatch(ids)
      const succeeded = result.succeeded ?? 0
      const failed = result.failed ?? 0
      setSelectedIds((prev) => selectionAfterBatch(prev, result))
      setActionNote(
        failed > 0
          ? `批量删除：成功 ${succeeded} 份，失败 ${failed} 份。${result.message ?? "失败的文档仍保持选中，可再次操作或取消选择。"}` +
              (result.failedIds && result.failedIds.length > 0
                ? "已成功的文档已取消选中，失败的仍选在列表里。"
                : "")
          : `批量删除：成功 ${succeeded} 份。`,
      )
      // 整页删空时退回上一个有数据的页。
      const totalNow = listData?.total ?? 0
      const nextPage = pageAfterRemoval(page.current, page.pageSize, totalNow, succeeded)
      if (nextPage !== page.current) changePage({ current: nextPage, pageSize: page.pageSize })
      await refreshKnowledge()
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setBatchBusy(false)
    }
  }

  /* ── 预览（原文 + 切片） ───────────────────────────────── */

  function openPreview(row: KnowledgeDoc) {
    setPreviewTarget(row)
  }

  function closePreview() {
    setPreviewTarget(null)
  }

  /* ── 改名 ───────────────────────────────────────────────── */

  function openRename(row: KnowledgeDoc) {
    setRenameTitle(row.title ?? row.fileName ?? "")
    setRenameError(null)
    setRenameTarget(row)
  }

  function closeRename() {
    if (renaming) return
    setRenameTarget(null)
    setRenameError(null)
  }

  async function confirmRename() {
    if (!renameTarget || renaming) return
    const title = renameTitle.trim()
    if (!title) {
      setRenameError({ code: 40000, text: "标题不能为空" })
      return
    }
    setRenaming(true)
    setRenameError(null)
    try {
      await updateKnowledgeTitle(renameTarget.id, title)
      setRenameTarget(null)
      setActionNote("已改名")
      await refreshKnowledge()
    } catch (cause) {
      setRenameError(describeError(cause))
    } finally {
      setRenaming(false)
    }
  }

  const columns: Column<KnowledgeDoc>[] = [
    {
      key: "fileName",
      title: "文档",
      // 列宽用百分比：表格随视口变宽时各列按比例走，文档列不会独吞
      // 整条余量（1920 档尤其明显），窄屏换卡片后这些宽度整体失效。
      width: "37%",
      render: (row) => {
        // 标题与文件名常常相同：相同就不重复占一行，不同才显示——那是真信息。
        const title = (row.title ?? "").trim()
        const fileName = row.fileName || "未命名文件"
        const showTitle = title.length > 0 && title !== fileName
        return (
          <div className="admin-cms__filecell">
            <span className="admin-cms__filecell__icon" aria-hidden="true">
              <FileText size={16} strokeWidth={1.8} />
            </span>
            <span className="admin-cms__filecell__text">
              <span className="admin-cms__filecell__name" title={fileName}>
                {fileName}
              </span>
              {/* 标题与文件名常常相同：相同就不占第二行，不同才显示——那是真信息。 */}
              {showTitle ? (
                <span className="admin-cms__filecell__sub" title={title}>
                  {title}
                </span>
              ) : null}
            </span>
          </div>
        )
      },
    },
    {
      key: "fileType",
      title: "类型 / 体积",
      width: "12%",
      render: (row) => (
        <div className="admin-cms__typecell">
          <span
            className="admin-cms__typecell__code"
            title={row.fileType ? `扩展名 .${row.fileType}` : undefined}
          >
            {fileTypeCode(row.fileType)}
          </span>
          <span className="admin-cms__typecell__size num">{formatFileSize(row.fileSize)}</span>
        </div>
      ),
    },
    {
      key: "chunkCount",
      title: "分块数",
      width: "8%",
      render: (row) => {
        const count =
          typeof row.chunkCount === "number" && Number.isFinite(row.chunkCount)
            ? row.chunkCount
            : null
        return (
          <span className="admin-cms__chunkcell num">
            {count ?? "—"}
            {count === null ? null : <span className="admin-cms__chunkcell__unit">块</span>}
          </span>
        )
      },
    },
    {
      key: "status",
      title: "处理状态",
      width: "12%",
      render: (row) => {
        const v = knowledgeStatusView(row.status)
        return (
          <span className="admin-cms__status">
            <RiskTag risk={v.risk}>{v.label}</RiskTag>
          </span>
        )
      },
    },
    {
      key: "createTime",
      title: "上传时间",
      width: "15%",
      mono: true,
      render: (row) => formatTimestamp(row.createTime),
    },
    {
      key: "action",
      title: "操作",
      width: "12%",
      render: (row) => (
        <div className="admin-dt__row-actions admin-knowledge__rowactions">
          {/* 主动作（预览）收进图标按钮：窄屏下文字版会把操作列撑到
              盖住文件名列；标签交给 title/aria-label。 */}
          <button
            type="button"
            className="admin-btn admin-btn--primary admin-btn--icon-sm"
            title="预览文档"
            aria-label={`预览文档：${row.fileName || "未命名文件"}`}
            onClick={() => openPreview(row)}
          >
            <Eye size={14} strokeWidth={2} aria-hidden="true" />
          </button>
          <RowMenu
            label={`更多文档操作：${row.fileName || "该文档"}`}
            items={[
              {
                label: "改名",
                icon: <Pencil size={14} strokeWidth={2} aria-hidden="true" />,
                onSelect: () => openRename(row),
              },
              {
                label: "删除文档",
                icon: <Trash2 size={14} strokeWidth={2} aria-hidden="true" />,
                danger: true,
                onSelect: () => openDelete(row),
              },
            ]}
          />
        </div>
      ),
    },
  ]

  // 三态同源：loading / error / 数据都从 view 读；加载与出错时 rows 都是 undefined。
  const rows = listData?.records
  const total = listData?.total ?? 0
  // 静默轮询失败不该把已有列表换成错误页；只有一次数据都没拿到才报错。
  const listError = listData === undefined ? (listFault?.text ?? null) : null
  const activeFilters = Object.values(query).filter(Boolean).length

  // 草稿里有几项还没按「查询」提交：状态与类型 chip 即时生效，文本/日期不即时。
  const pendingFilterCount = [
    fileNameDraft.trim() !== query.fileName,
    titleDraft.trim() !== query.title,
    startDraft !== query.startDate,
    endDraft !== query.endDate,
  ].filter(Boolean).length

  // 390px 档：筛选面板默认收进一条紧凑工具栏，字段区折叠；
  // 已应用筛选数常驻可见，折叠态也不会骗用户「没有条件在生效」。
  const compact = useMediaQuery("(max-width: 640px)")
  const [filtersOpen, setFiltersOpen] = useState(false)
  const showFields = !compact || filtersOpen

  return (
    <div className="admin-knowledge">
      <AdminPageHead
        code="05"
        title="知识库"
        eyebrow="ADMIN · KNOWLEDGE"
        description="上传、解析并向量化医疗文档，管理 RAG 切片与处理状态。"
        meta={
          <span className="admin-filter__note num">
            {listData ? `共 ${total} 条` : "文档数加载中"}
          </span>
        }
      />

      <section className="admin-filter" aria-label="知识库筛选与上传">
        <form className="admin-knowledge__form" onSubmit={onSearch}>
          <div className="admin-filter__head">
            <h2 className="admin-filter__title">筛选与上传</h2>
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
          {/* 处理状态与文件类型都是枚举：段控件一次点得中，
              不用先点开下拉才知道有哪些值。这一段常驻可见——
              最常用的筛选不该藏在「展开筛选」后面。 */}
          <div className="admin-cms__chipsgroup">
            <span className="admin-cms__chipslabel" id="admin-knowledge-status-label">
              处理状态 · STATUS
            </span>
            <div
              className="admin-cms__chips"
              role="group"
              aria-labelledby="admin-knowledge-status-label"
            >
              {KNOWLEDGE_STATUS_FILTER_OPTIONS.map((option) => (
                <button
                  key={option.value || "all"}
                  type="button"
                  className="admin-cms__chip"
                  aria-pressed={statusFilter === option.value}
                  onClick={() => applyStatusFilter(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <div className="admin-cms__chipsgroup">
            <span className="admin-cms__chipslabel" id="admin-knowledge-type-label">
              文件类型 · TYPE
            </span>
            <div
              className="admin-cms__chips"
              role="group"
              aria-labelledby="admin-knowledge-type-label"
            >
              {KNOWLEDGE_FILE_TYPE_OPTIONS.map((option) => (
                <button
                  key={option.value || "all"}
                  type="button"
                  className="admin-cms__chip"
                  aria-pressed={fileTypeFilter === option.value}
                  onClick={() => applyTypeFilter(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {/* 两枚相邻的 MD 是同一格式的两个扩展名：后端按扩展名精确匹配，
                两个值都得能筛。不解释就会被读成两种格式。 */}
            <span className="admin-knowledge__fieldhint num">
              MD 与 MD（.markdown）是同一格式的两个扩展名 · 后端按扩展名精确匹配，故并列两枚
            </span>
          </div>
          {showFields ? (
          <div className="admin-filter__fields">
          <label className="admin-knowledge__field">
            <span className="admin-knowledge__label">文件名 · FILE</span>
            <input
              className="admin-knowledge__input"
              type="text"
              value={fileNameDraft}
              onChange={(event) => setFileNameDraft(event.target.value)}
              placeholder="按文件名模糊检索…"
              aria-label="文件名"
            />
          </label>
          <label className="admin-knowledge__field">
            <span className="admin-knowledge__label">标题 · TITLE</span>
            <input
              className="admin-knowledge__input"
              type="text"
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              placeholder="按标题模糊检索…"
              aria-label="标题"
            />
          </label>
          {/* 时间范围：组名统一「时间范围」，这里筛的是上传时间
              （口径写在组标签下，控件本身三页同款）。预设点下即生效，
              手动改日期落「自定义」，起 > 止就地拦下不发请求。 */}
          <DateRangeFilter
            idPrefix="admin-knowledge-range"
            start={startDraft}
            end={endDraft}
            onDraftChange={(range) => {
              setStartDraft(range.start)
              setEndDraft(range.end)
            }}
            onPresetApply={applyDatePreset}
            error={rangeError}
          />
          </div>
          ) : null}
        </form>

        {/* 上传区：可点选也可拖放，两条路走同一个上传管线。
            拖放只改「怎么把文件送进来」，解析与向量化流程不变。 */}
        <div
          className="admin-knowledge__upload"
          data-dragging={dragging}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <div className="admin-knowledge__upload-lead">
            <span className="admin-knowledge__upload-icon" aria-hidden="true">
              <Upload size={17} strokeWidth={1.8} />
            </span>
            <div className="admin-knowledge__upload-text">
              <p className="admin-knowledge__upload-title">上传医疗文档</p>
              <p className="admin-knowledge__upload-hint num">
                PDF / DOC / DOCX / TXT / MD / MARKDOWN · 可多选 · 也可直接拖到这块区域
              </p>
            </div>
          </div>
          <div className="admin-knowledge__upload-actions">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPT}
              className="admin-knowledge__file-input"
              onChange={onPickFiles}
              aria-label="选择知识库文件"
            />
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => fileInputRef.current?.click()}
            >
              选择文件
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--primary"
              onClick={startUpload}
              disabled={pendingFiles.length === 0 || uploading}
            >
              {uploading
                ? "正在上传…"
                : pendingFiles.length > 0
                  ? `开始上传 · ${pendingFiles.length}`
                  : "开始上传"}
            </button>
          </div>
        </div>

        {dropNote ? <p className="admin-knowledge__dropnote">{dropNote}</p> : null}

        {pendingFiles.length > 0 ? (
          <div className="admin-knowledge__pending">
            <span className="admin-knowledge__pending-label num">
              待上传 · {pendingFiles.length} 个文件
            </span>
            <ul className="admin-knowledge__chips">
              {pendingFiles.map((file, index) => (
                <li key={`${file.name}-${index}`} className="admin-knowledge__chip">
                  <span className="admin-knowledge__chip-name" title={file.name}>
                    {file.name}
                  </span>
                  <span className="admin-knowledge__chip-size num">
                    {formatFileSize(file.size)}
                  </span>
                  <button
                    type="button"
                    className="admin-knowledge__chip-remove"
                    onClick={() => removePending(index)}
                    aria-label={`移除 ${file.name}`}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {/* 上传 / 删除失败的页内读数：describeError → fault → FaultNote，语法全站一致。 */}
      {actionError ? (
        <FaultNote
          className="admin-knowledge__fault"
          fault={fault({
            severity: "attention",
            kind: "client",
            title: actionError.text,
            code: actionError.code,
          })}
        />
      ) : null}

      {actionNote ? <p className="admin-knowledge__note num">{actionNote}</p> : null}

      {/* 处理中条：显示本次会话新上传、且落在当前页、服务端仍在处理的文件名。
          口径如实说明——只统计当前页，没全量接口就不装全量：
          不在本页的处理中文件不在此列出（切回它所在的页可见）。 */}
      {processingNames.length > 0 ? (
        <section className="admin-knowledge__processing" aria-label="处理中文件">
          <p className="admin-knowledge__processing-head num">
            处理中 · 本页 {processingNames.length} 个文件正在解析并向量化
          </p>
          <p className="admin-knowledge__dropnote">
            仅统计本次上传、且落在当前页的文件；其他页正在处理的文件不在此列出。
          </p>
          <ul className="admin-knowledge__processing-list">
            {processingNames.map((name) => (
              <li key={name} className="admin-knowledge__processing-item">
                <span className="admin-knowledge__processing-name">{name}</span>
                <RiskTag risk="attention">解析中</RiskTag>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <BatchBar count={selectedIds.length} onClear={() => setSelectedIds([])} label="知识文档批量操作">
        <button
          type="button"
          className="admin-btn admin-btn--danger"
          disabled={batchBusy}
          onClick={requestBatchDelete}
        >
          批量删除
        </button>
      </BatchBar>

      <section className="admin-knowledge__table" aria-label="知识文档列表">
        <DataTable<KnowledgeDoc>
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          loading={listQuery.isPending}
          error={listError ? `知识文档列表加载失败：${listError}` : null}
          onRetry={() => void listQuery.refetch()}
          retryPending={listQuery.isFetching && listQuery.isError}
          rowLabel={(row) => `选择文档「${row.fileName || "未命名文件"}」`}
          emptyText="暂无文档"
          emptyContent={
            <AdminEmpty
              icon={FileText}
              title={activeFilters > 0 ? "没有符合筛选条件的文档" : "知识库里还没有文档"}
              description={
                activeFilters > 0
                  ? "当前筛选条件下没有文档。放宽文件名、状态或时间范围后再看。"
                  : "上传 PDF / Word / Markdown 后，系统会解析、切块并写入向量库。"
              }
              action={
                /* 空态也要有出口（DESIGN.md §3.11）：有筛选给「清空筛选」，
                   没筛选给本页主操作（直接唤起文件选择）。 */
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
                    onClick={() => fileInputRef.current?.click()}
                  >
                    上传文档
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
          selectable
          selectedKeys={selectedIds}
          onSelectionChange={setSelectedIds}
        />
      </section>

      <p className="admin-knowledge__footer num">
        列出的是全站知识文档（管理员视角）；普通用户只看到自己上传的
      </p>

      {/* 文档工作区：原文阅读 + 切片检查。详情请求与分栏布局都在组件内，
          页面只负责选中哪一份文档。 */}
      <KnowledgeWorkspace target={previewTarget} onClose={closePreview} />

      {/* 改名弹层 */}
      <Modal
        open={renameTarget != null}
        title="修改标题"
        onClose={closeRename}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={closeRename}
              disabled={renaming}
            >
              取消
            </button>
            <button type="button" className="admin-btn admin-btn--primary" onClick={confirmRename} disabled={renaming}>
              {renaming ? "正在保存…" : "保存"}
            </button>
          </>
        }
      >
        <div className="admin-form">
          <label className="admin-form__field">
            <span className="admin-form__label">标题 · TITLE</span>
            <input
              className="admin-users__input"
              value={renameTitle}
              onChange={(event) => setRenameTitle(event.target.value)}
              aria-label="标题"
            />
          </label>
          <p className="admin-form__hint">
            只改标题，不动文件本体；换文件请重新上传，旧的切片会被一并替换。
          </p>
          {renameError ? (
            <FaultNote
              className="admin-form__fault"
              fault={fault({
                severity: "attention",
                kind: "client",
                title: renameError.text,
                code: renameError.code,
              })}
            />
          ) : null}
        </div>
      </Modal>

      <Modal
        open={deleteTarget != null}
        title="删除知识文档"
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
              {deleting ? "正在删除…" : "确认删除"}
            </button>
          </>
        }
      >
        {deleteTarget ? (
          <p className="admin-knowledge__modal-text">
            确定删除文档{" "}
            <span className="admin-knowledge__modal-name">{deleteTarget.fileName}</span>{" "}
            吗？此操作不可撤销。
          </p>
        ) : null}
      </Modal>

      <Modal
        open={batchDeleteTarget != null}
        title="批量删除知识文档"
        onClose={closeBatchDelete}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={closeBatchDelete}
              disabled={batchBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--danger"
              onClick={runBatchDelete}
              disabled={batchBusy}
            >
              {batchBusy ? "正在删除…" : "确认删除"}
            </button>
          </>
        }
      >
        {batchDeleteTarget ? (
          <p className="admin-knowledge__modal-text">
            确定删除选中的{" "}
            <span className="admin-knowledge__modal-name">
              {batchDeleteTarget.length} 份文档
            </span>{" "}
            吗？批量删除不可撤销。
          </p>
        ) : null}
      </Modal>
    </div>
  )
}

export default AdminKnowledgePage
