import "@/styles/admin-news-workbench.css"

import { useState, type FormEvent, type ReactElement } from "react"
import { Tabs } from "@base-ui/react/tabs"
import { Link, useSearchParams } from "react-router-dom"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Layers, Plus, RefreshCw, SearchX, ShieldCheck, Sparkles } from "lucide-react"

import { AdminEmpty } from "@/components/admin/AdminEmpty"
import { AdminPageHead } from "@/components/admin/AdminPageHead"
import { DataTable, type Column } from "@/components/admin/DataTable"
import { Drawer } from "@/components/admin/Drawer"
import { Modal } from "@/components/admin/Modal"
import { StatTile } from "@/components/admin/StatTile"
import { useManualTabStops } from "@/components/ui/useManualTabStops"
import { RiskTag } from "@/components/RiskTag"
import { FaultNote, useFault } from "@/components/fault"
import { createNewsFromCandidate } from "@/lib/adminApi"
import { newsStatusView, userRoleView } from "@/lib/adminDomain"
import { describeError, type ErrorDetail } from "@/lib/api"
import { formatTimestamp } from "@/lib/domain"
import { fault, infoFault } from "@/lib/faults"
import {
  candidateStatusView,
  configureWorkbenchBudget,
  curationGateReasonLabel,
  enqueueWorkbenchTask,
  evidenceAttributeLabel,
  evidenceTierLabel,
  formatBpsPercent,
  formatMicrosUsd,
  getWorkbenchCandidateDetail,
  getWorkbenchOverview,
  listCurationMaterials,
  listEvidenceVerifications,
  listMaterialReceipts,
  listTaskEvents,
  listTaskLeases,
  listWorkbenchBenchRuns,
  listWorkbenchBudgets,
  listWorkbenchCandidates,
  listWorkbenchReceipts,
  listWorkbenchSources,
  listWorkbenchTasks,
  materializeCurationCandidate,
  materialRouteView,
  receiptStateView,
  reclaimStaleWorkbenchCalls,
  reconcileWorkbenchReceipt,
  registerWorkbenchSourceConfig,
  resetWorkbenchCircuitBreaker,
  retryWorkbenchTask,
  revokeEvidenceVerification,
  runCuration,
  submitEvidenceVerification,
  taskStatusView,
  toggleWorkbenchSource,
  type BenchRunSummary,
  type BudgetSummary,
  type CallReceipt,
  type CandidateSummary,
  type CollectionTask,
  type CurationMaterial,
  type CurationRun,
  type EvidenceVerification,
  type SourceDetail,
} from "@/lib/newsWorkbenchApi"
import { queryKeys } from "@/lib/queryKeys"
import { AdminNewsIssuePreview } from "./AdminNewsIssuePreview"
import { AdminNewsCollectionSchedule } from "./AdminNewsCollectionSchedule"
import { AdminNewsDailyCuration } from "./AdminNewsDailyCuration"
import {
  benchModeLabel,
  budgetScopeLabel,
  claimFieldLabel,
  evidenceMethodLabel,
  evidenceValueLabel,
  newsSourceLabel,
  taskEventActionLabel,
  violationCodeLabel,
} from "./adminNewsLabels"

type WorkbenchTab = "candidates" | "curation" | "tasks" | "sources" | "budgets" | "bench" | "issue"

const TABS: ReadonlyArray<{ key: WorkbenchTab; label: string }> = [
  { key: "candidates", label: "精选候选" },
  { key: "curation", label: "AI 精选" },
  { key: "tasks", label: "采集任务" },
  { key: "sources", label: "信源与游标" },
  { key: "budgets", label: "预算与调用回执" },
  { key: "bench", label: "NewsBench 评测" },
  { key: "issue", label: "刊物预览" },
]

const SOURCES = ["pubmed", "europe-pmc", "clinicaltrials-gov"] as const

// 与服务端 NewsEvidenceLedger 的 VALUES / METHODS 对齐：属性决定可选取值与可接受的核验方式，
// 前端先收窄，避免提交一个必然被服务端拒绝的组合。
const EVIDENCE_ATTRIBUTES: ReadonlyArray<{
  value: string
  label: string
  values: string[]
  methods: string[]
}> = [
  {
    value: "PEER_REVIEW",
    label: "同行评审",
    values: ["VERIFIED", "NOT_PEER_REVIEWED"],
    methods: ["PEER_REVIEW_STATEMENT", "PUBMED_RECORD", "EUROPEPMC_RECORD"],
  },
  {
    value: "INTEGRITY",
    label: "完整性",
    values: ["VERIFIED", "CONCERN", "RETRACTED"],
    methods: ["RETRACTION_NOTICE", "PUBMED_RECORD", "EUROPEPMC_RECORD"],
  },
  {
    value: "STUDY_DESIGN",
    label: "研究设计",
    values: ["INTERVENTIONAL", "OBSERVATIONAL", "EXPANDED_ACCESS", "OTHER_VERIFIED"],
    methods: ["PUBMED_RECORD", "EUROPEPMC_RECORD", "CLINICALTRIALS_RECORD"],
  },
  {
    value: "CONTENT_SCOPE",
    label: "授权全文范围",
    values: ["LICENSED_RESULTS"],
    methods: ["LICENSE_STATEMENT", "DOI_LANDING_PAGE", "PUBMED_RECORD", "EUROPEPMC_RECORD"],
  },
  {
    value: "LICENSE",
    label: "许可确认",
    values: ["CC0", "CC_BY"],
    methods: ["LICENSE_STATEMENT", "DOI_LANDING_PAGE"],
  },
]

function readTab(value: string | null): WorkbenchTab {
  return TABS.some((tab) => tab.key === value) ? (value as WorkbenchTab) : "candidates"
}

/** 本地日期 → YYYY-MM-DD。用本地时区而不是 toISOString，避免东八区凌晨被读成前一天。 */
function localIsoDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * 手动入队的默认采集窗口：昨天 → 今天（本地日期）。
 *
 * <p>窗口止是开区间，所以「昨天到今天」正好覆盖一整天。默认值随当前时间走，
 * 不再写死一个已经过去的日子——写死的窗口只会让人照着提交一个空窗口。
 */
function defaultEnqueueWindow(): { start: string; end: string } {
  const end = new Date()
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1)
  return { start: localIsoDate(start), end: localIsoDate(end) }
}

/** 美元输入 → 服务端微美元。非数字返回 NaN，由提交前守卫拦下。 */
function usdToMicros(value: string): number {
  const usd = Number(value)
  return Number.isFinite(usd) ? Math.round(usd * 1_000_000) : Number.NaN
}

export function AdminNewsWorkbenchPage(): ReactElement {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = readTab(searchParams.get("tab"))
  const { listFocusProps, tabStopProps } = useManualTabStops(activeTab)
  const queryClient = useQueryClient()
  const { push } = useFault()

  const [actionError, setActionError] = useState<ErrorDetail | null>(null)
  const [actionNote, setActionNote] = useState<string | null>(null)

  const [candStatus, setCandStatus] = useState("")
  const [candSource, setCandSource] = useState("")
  const [candPage, setCandPage] = useState({ current: 1, pageSize: 10 })
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null)
  const [draftingBusy, setDraftingBusy] = useState(false)
  const [createdNewsId, setCreatedNewsId] = useState<string | null>(null)

  const [taskStatus, setTaskStatus] = useState("")
  const [taskSource, setTaskSource] = useState("")
  const [taskPage, setTaskPage] = useState({ current: 1, pageSize: 10 })
  const [selectedLeaseTaskId, setSelectedLeaseTaskId] = useState<string | null>(null)
  const [enqueueOpen, setEnqueueOpen] = useState(false)
  const [enqueueBusy, setEnqueueBusy] = useState(false)
  const [retryTarget, setRetryTarget] = useState<CollectionTask | null>(null)
  const [retryBusy, setRetryBusy] = useState(false)
  const [retryForm, setRetryForm] = useState({ maxAttempts: "3", note: "" })
  const [enqueueForm, setEnqueueForm] = useState(() => {
    const window = defaultEnqueueWindow()
    return {
      taskId: "",
      source: "pubmed",
      sourceConfigVersion: "1",
      query: "ophthalmology OR myopia",
      windowStartOn: window.start,
      windowEndBefore: window.end,
      maxAttempts: "3",
    }
  })

  const [toggleTarget, setToggleTarget] = useState<SourceDetail | null>(null)
  const [toggleBusy, setToggleBusy] = useState(false)
  const [configTarget, setConfigTarget] = useState<string | null>(null)
  const [configBusy, setConfigBusy] = useState(false)
  const [configForm, setConfigForm] = useState({
    sourceConfigVersion: "1",
    query: "ophthalmology",
    initialCursor: "",
  })

  const [receiptState, setReceiptState] = useState("")
  const [receiptPage, setReceiptPage] = useState({ current: 1, pageSize: 10 })
  const [budgetOpen, setBudgetOpen] = useState(false)
  const [budgetBusy, setBudgetBusy] = useState(false)
  const [budgetForm, setBudgetForm] = useState({
    budgetDate: new Date().toISOString().slice(0, 10),
    scope: "GLOBAL",
    maxCalls: "50",
    maxTokens: "200000",
    // 管理员按美元填写；提交时换算成服务端微美元，不再让人心算 10^-6。
    maxCostUsd: "2",
  })
  const [resetCircuitTarget, setResetCircuitTarget] = useState<BudgetSummary | null>(null)
  const [resetCircuitBusy, setResetCircuitBusy] = useState(false)
  const [reclaimBusy, setReclaimBusy] = useState(false)
  const [refreshBusy, setRefreshBusy] = useState(false)

  const [reconcileTarget, setReconcileTarget] = useState<CallReceipt | null>(null)
  const [reconcileBusy, setReconcileBusy] = useState(false)
  const [reconcileForm, setReconcileForm] = useState<{
    resolution: "CONFIRMED_NOT_CHARGED" | "CONFIRMED_CHARGED_NO_OUTPUT" | "CONFIRMED_CHARGED_WITH_OUTPUT"
    note: string
    recoveredRawJson: string
    promptTokens: string
    completionTokens: string
    actualCostUsd: string
    providerRequestId: string
  }>({
    resolution: "CONFIRMED_NOT_CHARGED",
    note: "",
    recoveredRawJson: "",
    promptTokens: "",
    completionTokens: "",
    actualCostUsd: "",
    providerRequestId: "",
  })

  // AI 精选（N1）：资料就绪列表、证据核验抽屉、运行结果
  const [curSource, setCurSource] = useState("")
  const [curPage, setCurPage] = useState({ current: 1, pageSize: 10 })
  const [evidenceMaterial, setEvidenceMaterial] = useState<CurationMaterial | null>(null)
  const [runBusyId, setRunBusyId] = useState<string | null>(null)
  const [lastRun, setLastRun] = useState<{ material: CurationMaterial; run: CurationRun } | null>(null)
  const [materializeBusy, setMaterializeBusy] = useState(false)
  const [evidenceBusy, setEvidenceBusy] = useState(false)
  // 撤回是证据的「撤销」：一次点击就让准入门禁失效，必须确认并留下原因。
  const [revokeTarget, setRevokeTarget] = useState<EvidenceVerification | null>(null)
  const [revokeNote, setRevokeNote] = useState("")
  const [evidenceForm, setEvidenceForm] = useState({
    attribute: "PEER_REVIEW",
    value: "VERIFIED",
    method: "PUBMED_RECORD",
    evidenceUrl: "",
    // 不预填任何「来源版本」：上一份资料的值跟着换到下一份，就是把 A 的版本记到 B 头上。
    sourceVersion: "",
    evidenceNote: "",
  })

  /** 打开另一份资料的核验抽屉：清掉上一份资料留下的链接、版本与备注。 */
  function openEvidenceDrawer(material: CurationMaterial) {
    setActionError(null)
    setActionNote(null)
    setRevokeTarget(null)
    setRevokeNote("")
    setEvidenceForm((f) => ({ ...f, evidenceUrl: "", sourceVersion: "", evidenceNote: "" }))
    setEvidenceMaterial(material)
  }

  const overviewQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.overview,
    queryFn: getWorkbenchOverview,
  })
  const overview = overviewQuery.data
  const overviewFault = overviewQuery.error ? describeError(overviewQuery.error) : null

  const candidateParams = {
    current: candPage.current,
    pageSize: candPage.pageSize,
    ...(candStatus ? { status: candStatus } : {}),
    ...(candSource ? { source: candSource } : {}),
  }
  const candidatesQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.candidates(candidateParams),
    queryFn: () => listWorkbenchCandidates(candidateParams),
    enabled: activeTab === "candidates",
  })

  const candidateDetailQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.candidateDetail(selectedCandidateId ?? ""),
    queryFn: () => getWorkbenchCandidateDetail(selectedCandidateId!),
    enabled: Boolean(selectedCandidateId),
  })

  const taskParams = {
    current: taskPage.current,
    pageSize: taskPage.pageSize,
    ...(taskStatus ? { status: taskStatus } : {}),
    ...(taskSource ? { source: taskSource } : {}),
  }
  const tasksQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.tasks(taskParams),
    queryFn: () => listWorkbenchTasks(taskParams),
    enabled: activeTab === "tasks",
    // 采集队列是 Worker 在后台推进的：停在任务页时每 30 秒静默刷新一次，
    // 切到别的页签就停，不在后台持续打接口。
    refetchInterval: activeTab === "tasks" ? 30_000 : false,
  })

  const leaseQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.taskLeases(selectedLeaseTaskId ?? ""),
    queryFn: () => listTaskLeases(selectedLeaseTaskId!),
    enabled: Boolean(selectedLeaseTaskId),
  })

  const taskEventsQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.taskEvents(selectedLeaseTaskId ?? ""),
    queryFn: () => listTaskEvents(selectedLeaseTaskId!),
    enabled: Boolean(selectedLeaseTaskId),
  })

  const sourcesQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.sources,
    queryFn: listWorkbenchSources,
    enabled: activeTab === "sources",
  })

  const budgetsQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.budgets(),
    queryFn: () => listWorkbenchBudgets(),
    enabled: activeTab === "budgets",
  })

  const receiptParams = {
    current: receiptPage.current,
    pageSize: receiptPage.pageSize,
    ...(receiptState ? { state: receiptState } : {}),
  }
  const receiptsQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.receipts(receiptParams),
    queryFn: () => listWorkbenchReceipts(receiptParams),
    enabled: activeTab === "budgets",
  })

  const benchQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.benchRuns,
    queryFn: () => listWorkbenchBenchRuns(20),
    enabled: activeTab === "bench",
  })

  const curationParams = {
    current: curPage.current,
    pageSize: curPage.pageSize,
    ...(curSource ? { source: curSource } : {}),
  }
  const curationQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.curationMaterials(curationParams),
    queryFn: () => listCurationMaterials(curationParams),
    enabled: activeTab === "curation",
  })

  // 抽屉里显示的是列表的最新一行（登记/撤回证据后会重新取数），避免长期停在打开时的旧门禁状态。
  const evidenceRow = evidenceMaterial
    ? (curationQuery.data?.records ?? []).find(
        (row) => row.materialRevisionId === evidenceMaterial.materialRevisionId,
      ) ?? evidenceMaterial
    : null

  const evidenceQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.materialEvidence(evidenceMaterial?.materialRevisionId ?? ""),
    queryFn: () => listEvidenceVerifications(evidenceMaterial?.materialRevisionId ?? ""),
    enabled: Boolean(evidenceMaterial),
  })

  const materialReceiptsQuery = useQuery({
    queryKey: queryKeys.admin.newsWorkbench.materialReceipts(lastRun?.material.materialRevisionId ?? ""),
    queryFn: () => listMaterialReceipts(lastRun?.material.materialRevisionId ?? ""),
    enabled: Boolean(lastRun),
  })

  async function handleRunCuration(material: CurationMaterial) {
    if (runBusyId) return
    setRunBusyId(material.materialRevisionId)
    setActionError(null)
    setActionNote(null)
    try {
      const run = await runCuration(material.materialRevisionId)
      setLastRun({ material, run })
      setActionNote(
        run.replayed
          ? `精选运行复用既有回执（${receiptStateView(run.state).label}），未发起新的模型调用。`
          : run.state === "SUCCEEDED"
            ? "精选运行完成：已成功。"
            : run.state === "OUTCOME_UNKNOWN"
              ? "精选运行结束：结果未知，系统不会自动重发，请先人工对账。"
              : run.state === "FAILED_CHARGED"
                ? "精选运行结束：已扣费但输出未通过契约，未生成候选。"
                : `精选运行结束：确定性失败（${receiptStateView(run.state).label}），未生成候选。`,
      )
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.newsWorkbench.all })
    } catch (err) {
      setActionError(describeError(err))
    } finally {
      setRunBusyId(null)
    }
  }

  async function handleMaterializeRun() {
    if (!lastRun || materializeBusy) return
    setMaterializeBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      const created = await materializeCurationCandidate(lastRun.run.callId)
      setActionNote(
        created.created
          ? `已生成待审候选 #${created.candidateId}（${candidateStatusView(created.status).label}）。`
          : `该回执已转换过，候选 #${created.candidateId} 未重复创建。`,
      )
      setLastRun(null)
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.newsWorkbench.all })
    } catch (err) {
      setActionError(describeError(err))
    } finally {
      setMaterializeBusy(false)
    }
  }

  async function handleSubmitEvidence(event: FormEvent) {
    event.preventDefault()
    if (!evidenceMaterial || evidenceBusy) return
    setEvidenceBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      await submitEvidenceVerification(evidenceMaterial.materialRevisionId, {
        attribute: evidenceForm.attribute,
        value: evidenceForm.value,
        method: evidenceForm.method,
        evidenceUrl: evidenceForm.evidenceUrl,
        ...(evidenceForm.sourceVersion ? { sourceVersion: evidenceForm.sourceVersion } : {}),
        ...(evidenceForm.evidenceNote ? { evidenceNote: evidenceForm.evidenceNote } : {}),
      })
      // 回执走浮条：抽屉盖住了页面体上的页内提示。
      push(infoFault("已登记证据核验，准入门禁会按新的核验集合重算。"))
      setEvidenceForm((f) => ({ ...f, evidenceUrl: "", evidenceNote: "" }))
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.newsWorkbench.all })
    } catch (err) {
      setActionError(describeError(err))
    } finally {
      setEvidenceBusy(false)
    }
  }

  async function handleRevokeEvidence(verification: EvidenceVerification, note?: string) {
    if (evidenceBusy) return
    setEvidenceBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      await revokeEvidenceVerification(verification.id, note?.trim() ? { note: note.trim() } : {})
      setRevokeTarget(null)
      setRevokeNote("")
      push(infoFault("已撤回这条证据核验；依赖它的候选需重新核验才能建稿。"))
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.newsWorkbench.all })
    } catch (err) {
      setActionError(describeError(err))
    } finally {
      setEvidenceBusy(false)
    }
  }

  function switchTab(next: WorkbenchTab) {
    setActionError(null)
    setActionNote(null)
    setSearchParams({ tab: next }, { replace: true })
  }

  async function refreshAll() {
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.newsWorkbench.all })
  }

  /** 手动刷新：按钮进入忙碌态，完成后留一句回执——按下去不能没有回应。 */
  async function handleRefresh() {
    if (refreshBusy) return
    setRefreshBusy(true)
    setActionError(null)
    try {
      await refreshAll()
      setActionNote("数据已刷新。")
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setRefreshBusy(false)
    }
  }

  async function handleCreateDraft(candidateId: string, submitForReview: boolean) {
    if (draftingBusy) return
    setDraftingBusy(true)
    setActionError(null)
    setActionNote(null)
    setCreatedNewsId(null)
    try {
      const newsId = await createNewsFromCandidate(candidateId, submitForReview)
      setCreatedNewsId(newsId)
      push(
        infoFault(
          submitForReview
            ? `已从候选 #${candidateId} 建稿并提交审核，资讯编号 #${newsId}。`
            : `已从候选 #${candidateId} 保存草稿，资讯编号 #${newsId}。`,
        ),
      )
      await Promise.all([
        refreshAll(),
        queryClient.invalidateQueries({ queryKey: queryKeys.admin.newsAll }),
      ])
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setDraftingBusy(false)
    }
  }

  async function handleEnqueueTask(event: FormEvent) {
    event.preventDefault()
    if (enqueueBusy) return
    setEnqueueBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      const created = await enqueueWorkbenchTask({
        ...(enqueueForm.taskId.trim() ? { taskId: enqueueForm.taskId.trim() } : {}),
        source: enqueueForm.source,
        sourceConfigVersion: Number(enqueueForm.sourceConfigVersion),
        query: enqueueForm.query.trim(),
        windowStartOn: enqueueForm.windowStartOn.trim(),
        windowEndBefore: enqueueForm.windowEndBefore.trim(),
        maxAttempts: Number(enqueueForm.maxAttempts) || 3,
      })
      setEnqueueOpen(false)
      push(infoFault(`已入队采集任务 ${created.taskId}（${newsSourceLabel(created.source)}）。`))
      await refreshAll()
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setEnqueueBusy(false)
    }
  }

  async function handleRetryTask(event: FormEvent) {
    event.preventDefault()
    if (!retryTarget || retryBusy) return
    setRetryBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      const reopened = await retryWorkbenchTask(retryTarget.taskId, {
        maxAttempts: Number(retryForm.maxAttempts) || 3,
        ...(retryForm.note.trim() ? { note: retryForm.note.trim() } : {}),
      })
      setRetryTarget(null)
      push(
        infoFault(
          `已重新打开失败窗口 ${reopened.taskId}，当前状态：${taskStatusView(reopened.status).label}。`,
        ),
      )
      await refreshAll()
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setRetryBusy(false)
    }
  }

  async function handleToggleSource() {
    if (!toggleTarget || toggleBusy) return
    setToggleBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      const updated = await toggleWorkbenchSource(toggleTarget.source, !toggleTarget.enabled)
      setToggleTarget(null)
      push(
        infoFault(`信源 ${newsSourceLabel(updated.source)} 已${updated.enabled ? "启用" : "停用"}。`),
      )
      await refreshAll()
    } catch (cause) {
      setToggleTarget(null)
      setActionError(describeError(cause))
    } finally {
      setToggleBusy(false)
    }
  }

  async function handleRegisterConfig(event: FormEvent) {
    event.preventDefault()
    if (!configTarget || configBusy) return
    setConfigBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      await registerWorkbenchSourceConfig(configTarget, {
        sourceConfigVersion: Number(configForm.sourceConfigVersion),
        query: configForm.query.trim(),
        ...(configForm.initialCursor.trim()
          ? { initialCursor: configForm.initialCursor.trim() }
          : {}),
      })
      const targetName = configTarget
      setConfigTarget(null)
      push(
        infoFault(
          `已登记信源 ${newsSourceLabel(targetName)} 配置版本 v${configForm.sourceConfigVersion}。`,
        ),
      )
      await refreshAll()
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setConfigBusy(false)
    }
  }

  async function handleConfigureBudget(event: FormEvent) {
    event.preventDefault()
    if (budgetBusy) return
    setBudgetBusy(true)
    setActionError(null)
    setActionNote(null)
    const maxCostMicros = usdToMicros(budgetForm.maxCostUsd)
    if (!Number.isFinite(maxCostMicros)) {
      setBudgetBusy(false)
      setActionError({ code: null, text: "最大费用要填美元金额，例如 2 或 0.5。" })
      return
    }
    try {
      const saved = await configureWorkbenchBudget({
        budgetDate: budgetForm.budgetDate.trim(),
        scope: budgetForm.scope.trim() || "GLOBAL",
        maxCalls: Number(budgetForm.maxCalls),
        maxTokens: Number(budgetForm.maxTokens),
        maxCostMicros,
      })
      setBudgetOpen(false)
      push(
        infoFault(`已更新 ${saved.budgetDate}（${budgetScopeLabel(saved.scope)}）的日额度上限。`),
      )
      await refreshAll()
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setBudgetBusy(false)
    }
  }

  async function handleResetCircuit() {
    if (!resetCircuitTarget || resetCircuitBusy) return
    setResetCircuitBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      const saved = await resetWorkbenchCircuitBreaker({
        budgetDate: resetCircuitTarget.budgetDate,
        scope: resetCircuitTarget.scope,
      })
      setResetCircuitTarget(null)
      push(
        infoFault(
          `已解除 ${saved.budgetDate}（${budgetScopeLabel(saved.scope)}）的鉴权熔断。`,
        ),
      )
      await refreshAll()
    } catch (cause) {
      setResetCircuitTarget(null)
      setActionError(describeError(cause))
    } finally {
      setResetCircuitBusy(false)
    }
  }

  async function handleReclaimStale() {
    if (reclaimBusy) return
    setReclaimBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      const result = await reclaimStaleWorkbenchCalls()
      setActionNote(
        `超时回执回收完成：未出站释放 ${result.abortedPreIoCount} 条，转入「结果未知」${result.markedUnknownCount} 条。`,
      )
      await refreshAll()
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setReclaimBusy(false)
    }
  }

  async function handleReconcile(event: FormEvent) {
    event.preventDefault()
    if (!reconcileTarget || reconcileBusy) return
    setReconcileBusy(true)
    setActionError(null)
    setActionNote(null)
    try {
      const needsUsage = reconcileForm.resolution !== "CONFIRMED_NOT_CHARGED"
      const actualCostMicros = usdToMicros(reconcileForm.actualCostUsd)
      if (needsUsage && !Number.isFinite(actualCostMicros)) {
        setActionError({ code: null, text: "实际费用要填美元金额，例如 0.05。" })
        return
      }
      const updated = await reconcileWorkbenchReceipt(reconcileTarget.callId, {
        resolution: reconcileForm.resolution,
        ...(reconcileForm.note.trim() ? { note: reconcileForm.note.trim() } : {}),
        ...(reconcileForm.resolution === "CONFIRMED_CHARGED_WITH_OUTPUT"
          ? { recoveredRawJson: reconcileForm.recoveredRawJson }
          : {}),
        ...(needsUsage
          ? {
              promptTokens: Number(reconcileForm.promptTokens),
              completionTokens: Number(reconcileForm.completionTokens),
              actualCostMicros,
            }
          : {}),
        ...(reconcileForm.providerRequestId.trim()
          ? { providerRequestId: reconcileForm.providerRequestId.trim() }
          : {}),
      })
      setReconcileTarget(null)
      push(
        infoFault(`回执 ${updated.callId} 已对账为「${receiptStateView(updated.state).label}」。`),
      )
      await refreshAll()
    } catch (cause) {
      setActionError(describeError(cause))
    } finally {
      setReconcileBusy(false)
    }
  }

  const candidateColumns: Column<CandidateSummary>[] = [
    {
      key: "suggestedTitle",
      title: "候选标题 / 资料标识",
      width: "34%",
      render: (row) => (
        <div>
          <strong>{row.suggestedTitle || "（未生成建议标题）"}</strong>
          <div className="admin-workbench__mono">
            {newsSourceLabel(row.source)} · {row.sourceRecordId}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      title: "精选状态 / 证据等级",
      width: "20%",
      render: (row) => {
        const view = candidateStatusView(row.status)
        return (
          <div>
            <RiskTag risk={view.risk}>{view.label}</RiskTag>
            <div className="admin-workbench__mono">{evidenceTierLabel(row.evidenceTier)}</div>
          </div>
        )
      },
    },
    {
      key: "claimsCount",
      title: "声明 / 违规",
      width: "14%",
      mono: true,
      render: (row) => `${row.claimsCount} / ${row.violationsCount}`,
    },
    {
      key: "linkedNewsId",
      title: "关联资讯",
      width: "18%",
      render: (row) =>
        row.linkedNewsId ? (
          <div>
            <Link to={`/admin/news/${row.linkedNewsId}/edit`} className="admin-workbench__mono">
              #{row.linkedNewsId}
            </Link>{" "}
            <RiskTag risk={newsStatusView(row.linkedNewsStatus).risk}>
              {newsStatusView(row.linkedNewsStatus).label}
            </RiskTag>
          </div>
        ) : (
          "未建稿"
        ),
    },
    {
      key: "action",
      title: "操作",
      width: "14%",
      render: (row) => (
        <button
          type="button"
          className="admin-btn admin-btn--ghost admin-btn--sm"
          onClick={() => {
            setCreatedNewsId(null)
            setActionError(null)
            setSelectedCandidateId(row.id)
          }}
        >
          查看证据
        </button>
      ),
    },
  ]

  const taskColumns: Column<CollectionTask>[] = [
    {
      key: "taskId",
      title: "任务 ID / 信源",
      width: "22%",
      render: (row) => (
        <div>
          <span className="admin-workbench__mono">{row.taskId}</span>
          <div className="admin-workbench__mono">
            {newsSourceLabel(row.source)} · 配置 v{row.sourceConfigVersion} ·{" "}
            {row.taskType === "AUTO" ? "自动" : "人工"}
          </div>
        </div>
      ),
    },
    {
      key: "windowStartOn",
      title: "采集窗口",
      width: "15%",
      mono: true,
      render: (row) => `${row.windowStartOn} → ${row.windowEndBefore}`,
    },
    {
      key: "status",
      title: "状态 / 租约",
      width: "17%",
      render: (row) => {
        const view = taskStatusView(row.status)
        return (
          <div>
            <RiskTag risk={view.risk}>{view.label}</RiskTag>{" "}
            {row.leaseExpired ? <RiskTag risk="critical">租约已过期</RiskTag> : null}
            {row.lastFailureCode ? (
              <div className="admin-workbench__mono">错误码：{row.lastFailureCode}</div>
            ) : null}
          </div>
        )
      },
    },
    {
      key: "blockingReason",
      title: "阻塞 / 失败原因",
      width: "24%",
      render: (row) =>
        row.blockingReason ? (
          // 原因文本可能很长（含信源与窗口），列宽按百分比分到 24% 会被压窄：
          // 给最小宽度并允许断词，title 让被截断的内容仍可读。
          <span className="admin-workbench__cellnote" title={row.blockingReason}>
            {row.blockingReason}
          </span>
        ) : (
          <span className="admin-workbench__note">—</span>
        ),
    },
    {
      key: "generation",
      title: "世代 / 尝试",
      width: "10%",
      mono: true,
      render: (row) =>
        `第 ${row.generation} 代 · ${row.attemptCount}/${row.maxAttempts}` +
        (row.leaseWorkerId ? ` · 领取方：${row.leaseWorkerId}` : ""),
    },
    {
      key: "action",
      title: "操作",
      width: "12%",
      render: (row) => (
        <div className="admin-dt__row-actions">
          <button
            type="button"
            className="admin-btn admin-btn--ghost admin-btn--sm"
            onClick={() => setSelectedLeaseTaskId(row.taskId)}
          >
            租约历史
          </button>
          {row.retryable ? (
            <button
              type="button"
              className="admin-btn admin-btn--primary admin-btn--sm"
              onClick={() => {
                setRetryTarget(row)
                setRetryForm({ maxAttempts: "3", note: "" })
              }}
            >
              重试
            </button>
          ) : null}
        </div>
      ),
    },
  ]

  const budgetColumns: Column<BudgetSummary>[] = [
    { key: "budgetDate", title: "UTC 日期", width: "14%", mono: true },
    {
      key: "scope",
      title: "作用域",
      width: "12%",
      render: (b) => budgetScopeLabel(b.scope),
    },
    {
      key: "maxCalls",
      title: "调用 (用/预/限)",
      width: "18%",
      mono: true,
      render: (b) => `${b.usedCalls} / ${b.reservedCalls} / ${b.maxCalls}`,
    },
    {
      key: "maxCostMicros",
      title: "费用 (用/预/限)",
      width: "26%",
      mono: true,
      render: (b) =>
        `${formatMicrosUsd(b.usedCostMicros)} / ${formatMicrosUsd(b.reservedCostMicros)} / ${formatMicrosUsd(b.maxCostMicros)}`,
    },
    {
      key: "circuitBroken",
      title: "熔断态",
      width: "16%",
      render: (b) => (
        <div>
          <RiskTag risk={b.circuitBroken ? "critical" : "normal"}>
            {b.circuitBroken ? "已熔断" : "正常"}
          </RiskTag>
          {b.circuitReason ? <div className="admin-workbench__mono">{b.circuitReason}</div> : null}
        </div>
      ),
    },
    {
      key: "action",
      title: "操作",
      width: "14%",
      render: (b) =>
        b.circuitBroken ? (
          <button
            type="button"
            className="admin-btn admin-btn--danger admin-btn--sm"
            onClick={() => setResetCircuitTarget(b)}
          >
            解除熔断
          </button>
        ) : (
          "—"
        ),
    },
  ]

  const receiptColumns: Column<CallReceipt>[] = [
    {
      key: "callId",
      title: "回执 ID / 幂等键",
      width: "26%",
      render: (r) => (
        <div>
          <div className="admin-workbench__mono">{r.callId}</div>
          <div className="admin-workbench__mono">{r.idempotencyKey}</div>
        </div>
      ),
    },
    {
      key: "state",
      title: "状态",
      width: "16%",
      render: (r) => {
        const view = receiptStateView(r.state)
        return (
          <div>
            <RiskTag risk={view.risk}>{view.label}</RiskTag>
            {r.errorCode ? (
              <div className="admin-workbench__mono">错误码：{r.errorCode}</div>
            ) : null}
          </div>
        )
      },
    },
    {
      key: "actualCostMicros",
      title: "实付 / 预扣",
      width: "20%",
      mono: true,
      render: (r) =>
        `${formatMicrosUsd(r.actualCostMicros)} / ${formatMicrosUsd(r.reservedCostMicros)}`,
    },
    {
      key: "reconciledBy",
      title: "对账人 / 时间",
      width: "22%",
      render: (r) =>
        r.reconciledBy ? (
          <div className="admin-workbench__mono">
            {r.reconciledBy} · {formatTimestamp(r.reconciledAt ?? undefined)}
          </div>
        ) : (
          "—"
        ),
    },
    {
      key: "action",
      title: "操作",
      width: "16%",
      render: (r) =>
        r.state === "OUTCOME_UNKNOWN" ? (
          <button
            type="button"
            className="admin-btn admin-btn--primary admin-btn--sm"
            onClick={() => {
              setReconcileForm({
                resolution: "CONFIRMED_NOT_CHARGED",
                note: "",
                recoveredRawJson: "",
                promptTokens: "",
                completionTokens: "",
                actualCostUsd: "",
                providerRequestId: r.providerRequestId ?? "",
              })
              setReconcileTarget(r)
            }}
          >
            人工对账
          </button>
        ) : (
          "—"
        ),
    },
  ]

  const benchColumns: Column<BenchRunSummary>[] = [
    {
      key: "runId",
      title: "运行 ID / 模式",
      width: "24%",
      render: (r) => (
        <div>
          <div className="admin-workbench__mono">{r.runId}</div>
          <div className="admin-workbench__mono">{benchModeLabel(r.mode)}</div>
        </div>
      ),
    },
    {
      key: "datasetVersion",
      title: "数据集 / 策略",
      width: "20%",
      mono: true,
      render: (r) => `${r.datasetVersion} · ${r.policyVersion}`,
    },
    {
      key: "passedCases",
      title: "通过 / 总数",
      width: "14%",
      mono: true,
      render: (r) => `${r.passedCases} / ${r.totalCases}`,
    },
    {
      key: "precisionBps",
      title: "精准 / 召回 / 证据拦截",
      width: "24%",
      mono: true,
      render: (r) =>
        `${formatBpsPercent(r.precisionBps)} / ${formatBpsPercent(r.recallBps)} / ${formatBpsPercent(r.evidenceCatchBps)}`,
    },
    {
      key: "gatePassed",
      title: "门禁结论",
      width: "18%",
      render: (r) => (
        <RiskTag risk={r.gatePassed ? "normal" : "critical"}>
          {r.gatePassed ? "通过" : "未通过"}
        </RiskTag>
      ),
    },
  ]

  const curationColumns: Column<CurationMaterial>[] = [
    {
      key: "title",
      title: "资料与修订",
      width: "34%",
      render: (r) => (
        <div className="admin-workbench__claimcard">
          <strong>{r.title || "（无标题）"}</strong>
          <span className="admin-workbench__mono">
            {newsSourceLabel(r.source)} · {r.sourceRecordId} · 修订 {r.materialRevisionId}
          </span>
        </div>
      ),
    },
    {
      key: "route",
      title: "证据路由",
      width: "18%",
      render: (r) => {
        const route = materialRouteView(r.eligibleType)
        return (
          <div className="admin-workbench__claimcard">
            <RiskTag risk={route.risk}>{route.label}</RiskTag>
            {!r.evidenceGateOpen ? (
              <span className="admin-workbench__note">{curationGateReasonLabel(r.gateReason)}</span>
            ) : null}
          </div>
        )
      },
    },
    {
      key: "evidence",
      title: "核验 / 候选",
      width: "20%",
      render: (r) => (
        <div className="admin-workbench__claimcard">
          <span className="admin-workbench__mono">
            {r.license ?? "许可未知"} · {r.abstractPresent ? "摘要可引用" : "无摘要"}
          </span>
          {r.candidateId ? (
            <RiskTag risk={candidateStatusView(r.candidateStatus).risk}>
              候选 #{r.candidateId} · {candidateStatusView(r.candidateStatus).label}
            </RiskTag>
          ) : (
            <span className="admin-workbench__note">尚无候选</span>
          )}
        </div>
      ),
    },
    {
      key: "receipt",
      title: "最近回执",
      width: "14%",
      render: (r) => {
        const view = receiptStateView(r.latestReceiptState)
        return (
          <div className="admin-workbench__claimcard">
            {r.latestReceiptState ? <RiskTag risk={view.risk}>{view.label}</RiskTag> : "—"}
            {r.latestErrorCode ? (
              <span className="admin-workbench__mono">错误码：{r.latestErrorCode}</span>
            ) : null}
          </div>
        )
      },
    },
    {
      key: "actions",
      title: "操作",
      width: "20%",
      render: (r) => (
        <div className="admin-workbench__sourceactions">
          <button
            type="button"
            className="admin-btn admin-btn--primary admin-btn--sm"
            disabled={!overview?.curationEnabled || !r.curatable || runBusyId !== null}
            title={
              !overview?.curationEnabled
                ? "在线精选已关闭"
                : !r.curatable
                  ? curationGateReasonLabel(r.gateReason)
                  : undefined
            }
            onClick={() => void handleRunCuration(r)}
          >
            {runBusyId === r.materialRevisionId ? "运行中…" : "运行 AI 精选"}
          </button>
          <button
            type="button"
            className="admin-btn admin-btn--ghost admin-btn--sm"
            onClick={() => openEvidenceDrawer(r)}
          >
            证据核验
          </button>
        </div>
      ),
    },
  ]

  const selectedDetail = candidateDetailQuery.data
  const detailFault = candidateDetailQuery.error ? describeError(candidateDetailQuery.error) : null

  // 写操作失败的同一个节点：没有弹层时画在页面体上，有弹层时画进弹层里。
  // 两边都画会让同一个 role="alert" 出现两份，读屏会播报两遍。
  const actionFault = actionError ? (
    <FaultNote
      fault={fault({
        severity: "attention",
        kind: "client",
        title: actionError.text,
        code: actionError.code,
      })}
    />
  ) : null
  const anyDialogOpen = Boolean(
    evidenceMaterial ||
      selectedCandidateId ||
      selectedLeaseTaskId ||
      retryTarget ||
      enqueueOpen ||
      toggleTarget ||
      configTarget ||
      budgetOpen ||
      resetCircuitTarget ||
      reconcileTarget,
  )

  return (
    <Tabs.Root className="admin-workbench" value={activeTab} onValueChange={switchTab}>
      <AdminPageHead
        code="08"
        title="资讯引擎工作台"
        eyebrow="ADMIN · NEWS ENGINE"
        description="基于已持久化的采集、候选与回执数据，进行任务追踪、信源与预算治理、候选证据审查、未知回执对账与 NewsBench 只读审阅。"
        meta={
          <span className="admin-workbench__statusbadge">
            {overview ? (
              <RiskTag risk={overview.curationEnabled ? "normal" : "attention"}>
                {overview.curationEnabled ? "在线精选已启用" : "在线精选已关闭（仅离线/对账）"}
              </RiskTag>
            ) : (
              "引擎状态读取中…"
            )}
          </span>
        }
        actions={
          <button
            type="button"
            className="admin-btn admin-btn--ghost"
            onClick={() => void handleRefresh()}
            disabled={refreshBusy}
          >
            <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
            {refreshBusy ? "正在刷新…" : "刷新数据"}
          </button>
        }
      />

      {overviewFault ? (
        <FaultNote
          fault={fault({
            severity: "attention",
            kind: "client",
            title: overviewFault.text,
            code: overviewFault.code,
          })}
        />
      ) : null}

      <section className="admin-workbench__tiles" aria-label="引擎总览读数">
        <StatTile
          label="采集任务完成数"
          value={overview ? String(overview.tasks.completedCount) : "—"}
          delta={
            overview
              ? `待领 ${overview.tasks.pendingCount} · 租约中 ${overview.tasks.leasedCount} · 过期 ${overview.tasks.expiredLeaseCount}`
              : undefined
          }
          tone={overview && overview.tasks.expiredLeaseCount > 0 ? "attention" : undefined}
          toneLabel={overview && overview.tasks.expiredLeaseCount > 0 ? "含过期租约" : undefined}
        />
        <StatTile
          label="有效精选候选"
          value={
            overview
              ? String(overview.candidates.acceptedCount + overview.candidates.needsReviewCount)
              : "—"
          }
          delta={
            overview
              ? `通过 ${overview.candidates.acceptedCount} · 待复核 ${overview.candidates.needsReviewCount} · 已建稿 ${overview.candidates.draftedNewsCount}`
              : undefined
          }
        />
        <StatTile
          label="今日全局预算（已用+预扣）"
          value={
            overview?.todayBudget
              ? formatMicrosUsd(
                  overview.todayBudget.usedCostMicros + overview.todayBudget.reservedCostMicros,
                )
              : "—"
          }
          delta={
            overview
              ? overview.todayBudget
                // 「未知回执」是全部回执的累计值（overview.receipts 不带日期过滤），
                // 和后面的「调用 x/y」不是同一个口径；不写「累计」会被读成今天发生的。
                ? `累计未知回执 ${overview.receipts.unknownOutcomeCount} · 今日调用 ${overview.todayBudget.usedCalls}/${overview.todayBudget.maxCalls}`
                : `累计未知回执 ${overview.receipts.unknownOutcomeCount} · 今日尚未配置额度`
              : undefined
          }
          tone={
            overview?.todayBudget?.circuitBroken
              ? "critical"
              : overview && overview.receipts.unknownOutcomeCount > 0
                ? "attention"
                : undefined
          }
          toneLabel={
            overview?.todayBudget?.circuitBroken
              ? "鉴权熔断"
              : overview && overview.receipts.unknownOutcomeCount > 0
                ? "待人工对账"
                : undefined
          }
        />
        <StatTile
          label="最近 NewsBench"
          value={
            overview?.latestBenchRun
              ? `${overview.latestBenchRun.passedCases}/${overview.latestBenchRun.totalCases}`
              : "—"
          }
          delta={
            overview?.latestBenchRun
              ? `精准 ${formatBpsPercent(overview.latestBenchRun.precisionBps)} · 证据拦截 ${formatBpsPercent(overview.latestBenchRun.evidenceCatchBps)}`
              : "暂无落库评测运行"
          }
          tone={
            overview?.latestBenchRun
              ? overview.latestBenchRun.gatePassed
                ? "normal"
                : "critical"
              : undefined
          }
          toneLabel={
            overview?.latestBenchRun
              ? overview.latestBenchRun.gatePassed
                ? "门禁通过"
                : "门禁未通过"
              : undefined
          }
        />
      </section>

      {/* 弹层打开时错误由弹层自己画（见各 Dialog 的 error 槽）：弹层是模态的，
          只画在页面体上的话，失败回执会被遮罩挡在后面。 */}
      {!anyDialogOpen ? actionFault : null}

      {actionNote ? <p className="admin-workbench__note num">{actionNote}</p> : null}

      <div className="admin-workbench__tabsrow">
        <Tabs.List className="admin-workbench__tabs" aria-label="资讯引擎工作台视图" {...listFocusProps}>
          {TABS.map((tab) => (
            <Tabs.Tab
              key={tab.key}
              value={tab.key}
              className="admin-workbench__tab"
              {...tabStopProps(tab.key)}
            >
              {tab.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </div>

      <Tabs.Panel value="candidates" className="admin-workbench__panel">
          <div className="admin-workbench__toolbar">
            <div className="admin-workbench__filters">
              <select
                className="admin-workbench__select"
                aria-label="候选状态筛选"
                value={candStatus}
                onChange={(e) => {
                  setCandStatus(e.target.value)
                  setCandPage((p) => ({ ...p, current: 1 }))
                }}
              >
                <option value="">全部候选状态</option>
                <option value="CURATED_ACCEPTED">已通过</option>
                <option value="CURATED_NEEDS_REVIEW">需复核</option>
                <option value="REJECTED_EVIDENCE_VIOLATION">证据违规</option>
                <option value="CURATED_REJECTED">已淘汰</option>
                <option value="NEEDS_RECONCILIATION">待对账</option>
              </select>
              <select
                className="admin-workbench__select"
                aria-label="候选信源筛选"
                value={candSource}
                onChange={(e) => {
                  setCandSource(e.target.value)
                  setCandPage((p) => ({ ...p, current: 1 }))
                }}
              >
                <option value="">全部信源</option>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {newsSourceLabel(s)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <DataTable<CandidateSummary>
            columns={candidateColumns}
            rows={candidatesQuery.data?.records}
            rowKey={(row) => row.id}
            loading={candidatesQuery.isPending}
            error={candidatesQuery.error ? describeError(candidatesQuery.error).text : null}
            emptyContent={
              // 筛选后的空表不是「系统里没有候选」：说清是哪一种空，并给一条退出筛选的路。
              candStatus || candSource ? (
                <AdminEmpty
                  icon={SearchX}
                  title="没有符合筛选条件的候选"
                  description="当前候选状态与信源组合下没有记录。清空筛选可回到全部候选。"
                  action={
                    <button
                      type="button"
                      className="admin-btn admin-btn--ghost"
                      onClick={() => {
                        setCandStatus("")
                        setCandSource("")
                        setCandPage((p) => ({ ...p, current: 1 }))
                      }}
                    >
                      清空筛选
                    </button>
                  }
                />
              ) : (
                <AdminEmpty
                  icon={Layers}
                  title="还没有精选候选"
                  description="当完成原始资料精选或离线对账核销后，候选证据条目会显示在这里。"
                />
              )
            }
            page={{
              current: candPage.current,
              pageSize: candPage.pageSize,
              total: candidatesQuery.data?.total ?? 0,
            }}
            onPageChange={setCandPage}
          />
      </Tabs.Panel>

      <Tabs.Panel value="curation" className="admin-workbench__panel">
          {overview && !overview.curationEnabled ? (
            <p className="admin-workbench__note">
              在线精选当前关闭（由服务端配置控制）。“运行 AI 精选”按钮不可用；
              采集、编辑与发布功能不受影响。
            </p>
          ) : null}

          {lastRun ? (
            <section className="admin-workbench__section" aria-label="精选运行结果">
              <div className="admin-workbench__sourcehead">
                <h2 className="admin-workbench__paneltitle">本次精选运行结果</h2>
                <RiskTag risk={receiptStateView(lastRun.run.state).risk}>
                  {receiptStateView(lastRun.run.state).label}
                </RiskTag>
              </div>
              <dl className="admin-workbench__facts">
                <div className="admin-workbench__factrow">
                  <dt className="admin-workbench__factkey">回执 ID / 路由</dt>
                  <dd className="admin-workbench__factval admin-workbench__mono">
                    {lastRun.run.callId} · {materialRouteView(lastRun.run.eligibleType).label}
                  </dd>
                </div>
                <div className="admin-workbench__factrow">
                  <dt className="admin-workbench__factkey">模型 / Provider</dt>
                  <dd className="admin-workbench__factval admin-workbench__mono">
                    {lastRun.run.provider} · {lastRun.run.modelName}
                    {lastRun.run.replayed ? "（复用既有回执）" : ""}
                  </dd>
                </div>
                <div className="admin-workbench__factrow">
                  <dt className="admin-workbench__factkey">Token / 标准费率费用</dt>
                  <dd className="admin-workbench__factval num">
                    {/* 回执没落 token 数时（例如连接失败、上游中断）写 0 会被读成「没花 token」，
                        实际是「没有读数」——用它自己的口径：破折号。 */}
                    {lastRun.run.promptTokens == null && lastRun.run.completionTokens == null
                      ? "—"
                      : (lastRun.run.promptTokens ?? 0) + (lastRun.run.completionTokens ?? 0)}{" "}
                    ·{" "}
                    {formatMicrosUsd(lastRun.run.actualCostMicros)}
                  </dd>
                </div>
                {lastRun.run.errorCode ? (
                  <div className="admin-workbench__factrow">
                    <dt className="admin-workbench__factkey">错误码</dt>
                    <dd className="admin-workbench__factval admin-workbench__mono">{lastRun.run.errorCode}</dd>
                  </div>
                ) : null}
              </dl>

              <p className="admin-workbench__note">
                {lastRun.run.state === "OUTCOME_UNKNOWN"
                  ? "结果未知：请求可能已计费。请到「预算与调用回执」人工对账，系统不会自动重发。"
                  : lastRun.run.state === "FAILED_CHARGED"
                    ? "已扣费但输出未通过契约校验，未生成候选；可查看回执核对用量。"
                    : lastRun.run.state === "FAILED_DEFINITIVE"
                      ? lastRun.run.errorCode === "MODEL_FREE_QUOTA_EXHAUSTED"
                        ? "模型免费额度已耗尽（用完即停），本次未产生费用，未触发熔断。"
                        : lastRun.run.errorCode === "MODEL_BALANCE_INSUFFICIENT"
                          ? "模型账户欠费，本次未产生可用结果。"
                          : "模型调用被确定性拒绝，请核查配置后再试。"
                      : "成功回执尚未成为候选；模型结果只能进入待人工审核候选，不会自动发布。"}
              </p>

              <div className="admin-workbench__section">
                <h3 className="admin-workbench__sectiontitle">该修订的生产回执 · RECEIPTS</h3>
                {materialReceiptsQuery.isPending ? (
                  <p className="admin-workbench__note">正在读取回执历史…</p>
                ) : materialReceiptsQuery.error ? (
                  <p className="admin-workbench__note">
                    {describeError(materialReceiptsQuery.error).text}
                  </p>
                ) : (materialReceiptsQuery.data?.length ?? 0) === 0 ? (
                  <p className="admin-workbench__note">还没有生产策略回执</p>
                ) : (
                  <ul className="admin-workbench__claimlist">
                    {materialReceiptsQuery.data!.map((r) => {
                      const view = receiptStateView(r.state)
                      return (
                        <li key={r.callId} className="admin-workbench__claimcard">
                          <RiskTag risk={view.risk}>{view.label}</RiskTag>
                          <span className="admin-workbench__mono">{r.callId}</span>
                          {r.errorCode ? (
                            <span className="admin-workbench__mono">错误码：{r.errorCode}</span>
                          ) : null}
                          <span className="admin-workbench__mono">
                            实付 {formatMicrosUsd(r.actualCostMicros)} · 预扣{" "}
                            {formatMicrosUsd(r.reservedCostMicros)}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>

              <div className="admin-workbench__draweractions">
                {lastRun.run.materializable ? (
                  <button
                    type="button"
                    className="admin-btn admin-btn--primary"
                    disabled={materializeBusy}
                    onClick={() => void handleMaterializeRun()}
                  >
                    {materializeBusy ? "转换中…" : "转为待审候选"}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="admin-btn admin-btn--ghost"
                  onClick={() => setLastRun(null)}
                >
                  关闭
                </button>
              </div>
            </section>
          ) : null}

          <div className="admin-workbench__toolbar">
            <div className="admin-workbench__filters">
              <select
                className="admin-workbench__select"
                aria-label="精选资料信源筛选"
                value={curSource}
                onChange={(e) => {
                  setCurSource(e.target.value)
                  setCurPage((p) => ({ ...p, current: 1 }))
                }}
              >
                <option value="">全部信源</option>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {newsSourceLabel(s)}
                  </option>
                ))}
              </select>
            </div>
            <p className="admin-workbench__note">
              只列出已准入的已提交修订；运行前请确认证据核验。模型 profile 由服务端配置裁决。
            </p>
          </div>

          <DataTable<CurationMaterial>
            columns={curationColumns}
            rows={curationQuery.data?.records}
            rowKey={(row) => row.materialRevisionId}
            loading={curationQuery.isPending}
            error={curationQuery.error ? describeError(curationQuery.error).text : null}
            emptyContent={
              curSource ? (
                <AdminEmpty
                  icon={SearchX}
                  title="没有符合筛选条件的资料"
                  description="当前信源下没有可精选的已提交修订。清空筛选可回到全部信源。"
                  action={
                    <button
                      type="button"
                      className="admin-btn admin-btn--ghost"
                      onClick={() => {
                        setCurSource("")
                        setCurPage((p) => ({ ...p, current: 1 }))
                      }}
                    >
                      清空筛选
                    </button>
                  }
                />
              ) : (
                <AdminEmpty
                  icon={Sparkles}
                  title="还没有可精选的资料"
                  description="当采集端提交并完成资料批次后，已提交修订会出现在这里等待管理员触发精选。"
                />
              )
            }
            page={{
              current: curPage.current,
              pageSize: curPage.pageSize,
              total: curationQuery.data?.total ?? 0,
            }}
            onPageChange={setCurPage}
          />
      </Tabs.Panel>

      <Tabs.Panel value="tasks" className="admin-workbench__panel">
          <p className="admin-workbench__note">
            队列每 30 秒自动刷新；需要立刻取最新状态时按页头的「刷新数据」。
          </p>
          <div className="admin-workbench__toolbar">
            <div className="admin-workbench__filters">
              <select
                className="admin-workbench__select"
                aria-label="任务状态筛选"
                value={taskStatus}
                onChange={(e) => {
                  setTaskStatus(e.target.value)
                  setTaskPage((p) => ({ ...p, current: 1 }))
                }}
              >
                <option value="">全部任务状态</option>
                <option value="PENDING">待领取</option>
                <option value="LEASED">租约中</option>
                <option value="RETRY_SCHEDULED">待重试</option>
                <option value="COMPLETED">已完成</option>
                <option value="FAILED">已失败</option>
              </select>
              <select
                className="admin-workbench__select"
                aria-label="任务信源筛选"
                value={taskSource}
                onChange={(e) => {
                  setTaskSource(e.target.value)
                  setTaskPage((p) => ({ ...p, current: 1 }))
                }}
              >
                <option value="">全部信源</option>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {newsSourceLabel(s)}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="admin-btn admin-btn--primary"
              onClick={() => setEnqueueOpen(true)}
            >
              <Plus size={14} strokeWidth={2} aria-hidden="true" />
              手动入队窗口
            </button>
          </div>

          <DataTable<CollectionTask>
            columns={taskColumns}
            rows={tasksQuery.data?.records}
            rowKey={(row) => row.taskId}
            loading={tasksQuery.isPending}
            error={tasksQuery.error ? describeError(tasksQuery.error).text : null}
            emptyContent={
              taskStatus || taskSource ? (
                <AdminEmpty
                  icon={SearchX}
                  title="没有符合筛选条件的采集任务"
                  description="当前任务状态与信源组合下没有记录。清空筛选可回到全部任务。"
                  action={
                    <button
                      type="button"
                      className="admin-btn admin-btn--ghost"
                      onClick={() => {
                        setTaskStatus("")
                        setTaskSource("")
                        setTaskPage((p) => ({ ...p, current: 1 }))
                      }}
                    >
                      清空筛选
                    </button>
                  }
                />
              ) : (
                <AdminEmpty
                  icon={Layers}
                  title="还没有采集任务"
                  description="可通过「手动入队窗口」添加待调度采集时间窗。"
                />
              )
            }
            page={{
              current: taskPage.current,
              pageSize: taskPage.pageSize,
              total: tasksQuery.data?.total ?? 0,
            }}
            onPageChange={setTaskPage}
          />
      </Tabs.Panel>

      <Tabs.Panel value="sources" className="admin-workbench__panel">
        <AdminNewsCollectionSchedule />
        <AdminNewsDailyCuration />
        <section className="admin-workbench__sources" aria-label="信源开关与游标配置">
          {sourcesQuery.isPending ? (
            <p className="admin-workbench__note">正在加载信源配置…</p>
          ) : sourcesQuery.error ? (
            <FaultNote
              fault={fault({
                severity: "attention",
                kind: "client",
                title: describeError(sourcesQuery.error).text,
                code: describeError(sourcesQuery.error).code,
              })}
            />
          ) : (
            (sourcesQuery.data ?? []).map((src) => (
              <article key={src.source} className="admin-workbench__sourcecard">
                <div className="admin-workbench__sourcehead">
                  <h2 className="admin-workbench__sourcename">{newsSourceLabel(src.source)}</h2>
                  <RiskTag risk={src.enabled ? "normal" : "attention"}>
                    {src.enabled ? "已启用" : "已停用"}
                  </RiskTag>
                </div>

                <dl className="admin-workbench__facts">
                  <div className="admin-workbench__factrow">
                    <dt className="admin-workbench__factkey">可见原始资料</dt>
                    <dd className="admin-workbench__factval num">{src.visibleMaterialCount}</dd>
                  </div>
                  <div className="admin-workbench__factrow">
                    <dt className="admin-workbench__factkey">任务（待领 / 租约 / 失败 / 完成）</dt>
                    <dd className="admin-workbench__factval num">
                      {src.pendingTaskCount} / {src.leasedTaskCount} / {src.failedTaskCount} /{" "}
                      {src.completedTaskCount}
                    </dd>
                  </div>
                </dl>

                <div>
                  <p className="admin-workbench__sectiontitle">配置与提交游标 · CURSORS</p>
                  {src.cursors.length === 0 ? (
                    <p className="admin-workbench__note">尚未登记查询配置</p>
                  ) : (
                    <ul className="admin-workbench__cursorlist">
                      {src.cursors.map((c) => (
                        <li key={c.sourceConfigVersion} className="admin-workbench__cursoritem">
                          <span className="admin-workbench__mono">
                            v{c.sourceConfigVersion} · 游标：{c.committedCursor || "未推进"}
                          </span>
                          <span>{c.queryText}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="admin-workbench__sourceactions">
                  <button
                    type="button"
                    className={
                      src.enabled ? "admin-btn admin-btn--ghost admin-btn--sm" : "admin-btn admin-btn--primary admin-btn--sm"
                    }
                    onClick={() => setToggleTarget(src)}
                  >
                    {src.enabled ? "停用信源" : "启用信源"}
                  </button>
                  <button
                    type="button"
                    className="admin-btn admin-btn--ghost admin-btn--sm"
                    onClick={() => {
                      setConfigForm({
                        sourceConfigVersion: String((Number(src.cursors[0]?.sourceConfigVersion ?? 0) || 0) + 1),
                        query: src.cursors[0]?.queryText ?? "ophthalmology",
                        initialCursor: "",
                      })
                      setConfigTarget(src.source)
                    }}
                  >
                    登记配置版本
                  </button>
                </div>
              </article>
            ))
          )}
        </section>
      </Tabs.Panel>

      <Tabs.Panel value="budgets" className="admin-workbench__panel">
          <div className="admin-workbench__toolbar">
            <div className="admin-workbench__filters">
              <button
                type="button"
                className="admin-btn admin-btn--primary admin-btn--sm"
                onClick={() => setBudgetOpen(true)}
              >
                配置额度
              </button>
              <button
                type="button"
                className="admin-btn admin-btn--ghost admin-btn--sm"
                disabled={reclaimBusy}
                onClick={() => void handleReclaimStale()}
              >
                {reclaimBusy ? "回收中…" : "回收超时调用"}
              </button>
            </div>
            <select
              className="admin-workbench__select"
              aria-label="回执状态筛选"
              value={receiptState}
              onChange={(e) => {
                setReceiptState(e.target.value)
                setReceiptPage((p) => ({ ...p, current: 1 }))
              }}
            >
              <option value="">全部回执状态</option>
              <option value="OUTCOME_UNKNOWN">结果未知</option>
              <option value="SUCCEEDED">已成功</option>
              <option value="RESERVED">已预扣</option>
              <option value="DISPATCHED">在途</option>
              <option value="ABORTED_PRE_IO">未出站终止</option>
              <option value="FAILED_DEFINITIVE">调用失败</option>
              <option value="FAILED_CHARGED">已扣费失败</option>
              <option value="FAILED_UNCHARGED">未扣费失败</option>
            </select>
          </div>

          <section aria-label="日预算与熔断表">
            <h2 className="admin-workbench__paneltitle">日精选预算与鉴权熔断</h2>
            <DataTable<BudgetSummary>
              columns={budgetColumns}
              rows={budgetsQuery.data}
              rowKey={(b) => `${b.budgetDate}:${b.scope}`}
              loading={budgetsQuery.isPending}
              error={budgetsQuery.error ? describeError(budgetsQuery.error).text : null}
              hidePager
              emptyText="还没有预算配置"
              page={{ current: 1, pageSize: 14, total: budgetsQuery.data?.length ?? 0 }}
              onPageChange={() => {}}
            />
          </section>

          <section aria-label="模型调用回执台账">
            <h2 className="admin-workbench__paneltitle">付费模型调用回执与人工对账</h2>
            <DataTable<CallReceipt>
              columns={receiptColumns}
              rows={receiptsQuery.data?.records}
              rowKey={(r) => r.callId}
              loading={receiptsQuery.isPending}
              error={receiptsQuery.error ? describeError(receiptsQuery.error).text : null}
              emptyText="还没有调用回执"
              emptyContent={
                receiptState ? (
                  <AdminEmpty
                    icon={SearchX}
                    title="没有符合筛选条件的调用回执"
                    description="当前回执状态下没有记录。清空筛选可回到全部回执。"
                    action={
                      <button
                        type="button"
                        className="admin-btn admin-btn--ghost"
                        onClick={() => {
                          setReceiptState("")
                          setReceiptPage((p) => ({ ...p, current: 1 }))
                        }}
                      >
                        清空筛选
                      </button>
                    }
                  />
                ) : (
                  <AdminEmpty
                    icon={Layers}
                    title="还没有调用回执"
                    description="付费模型调用发生后，回执与预扣金额会出现在这里。"
                  />
                )
              }
              page={{
                current: receiptPage.current,
                pageSize: receiptPage.pageSize,
                total: receiptsQuery.data?.total ?? 0,
              }}
              onPageChange={setReceiptPage}
            />
          </section>
      </Tabs.Panel>

      <Tabs.Panel value="bench">
        <DataTable<BenchRunSummary>
          columns={benchColumns}
          rows={benchQuery.data}
          rowKey={(r) => r.runId}
          loading={benchQuery.isPending}
          error={benchQuery.error ? describeError(benchQuery.error).text : null}
          hidePager
          emptyContent={
            <AdminEmpty
              icon={ShieldCheck}
              title="还没有评测运行记录"
              description="通过离线测试或受权评测命令运行 NewsBench 后，门禁结果将展示在此处。"
            />
          }
          page={{ current: 1, pageSize: 20, total: benchQuery.data?.length ?? 0 }}
          onPageChange={() => {}}
        />
      </Tabs.Panel>

      <Tabs.Panel value="issue">
        <AdminNewsIssuePreview />
      </Tabs.Panel>

      <p className="admin-workbench__footer">
        边界声明：仅在「AI 精选」页签开放管理员触发的生产模型调用，且受服务端预算、终身额度与熔断器约束；
        模型结果先落回执、再由管理员显式转为待审候选，不自动建稿或发布。工作台没有外部网络抓取入口，
        发布门禁仍由服务端强制执行。
      </p>

      {/* 资料证据核验 Drawer（N1：运行前确认准入门禁） */}
      <Drawer
        open={Boolean(evidenceMaterial)}
        title="资料证据核验"
        size="workspace"
        onClose={() => {
          setEvidenceMaterial(null)
          setRevokeTarget(null)
          setRevokeNote("")
        }}
        error={actionFault}
      >
        {evidenceRow ? (
          <div className="admin-workbench__drawerstack">
            <dl className="admin-workbench__facts">
              <div className="admin-workbench__factrow">
                <dt className="admin-workbench__factkey">资料 / 修订 ID</dt>
                <dd className="admin-workbench__factval">
                  <strong>{evidenceRow.title || "（无标题）"}</strong>
                  <div className="admin-workbench__mono">
                    {newsSourceLabel(evidenceRow.source)} · {evidenceRow.sourceRecordId} · 修订{" "}
                    {evidenceRow.materialRevisionId}
                  </div>
                </dd>
              </div>
              <div className="admin-workbench__factrow">
                <dt className="admin-workbench__factkey">证据路由 / 门禁</dt>
                <dd className="admin-workbench__factval">
                  <RiskTag risk={materialRouteView(evidenceRow.eligibleType).risk}>
                    {materialRouteView(evidenceRow.eligibleType).label}
                  </RiskTag>
                  <div className="admin-workbench__note">
                    {evidenceRow.evidenceGateOpen
                      ? "门禁已开启"
                      : curationGateReasonLabel(evidenceRow.gateReason)}
                  </div>
                </dd>
              </div>
              <div className="admin-workbench__factrow">
                <dt className="admin-workbench__factkey">活跃证据叠加 SHA-256</dt>
                <dd className="admin-workbench__factval admin-workbench__mono">
                  {evidenceRow.activeEvidenceOverlaySha256 || "—"}
                </dd>
              </div>
            </dl>

            <form className="admin-workbench__section" onSubmit={handleSubmitEvidence}>
              <h3 className="admin-workbench__sectiontitle">登记核验 · VERIFY</h3>
              <div className="admin-workbench__formgrid">
                <label className="admin-workbench__field">
                  <span className="admin-workbench__label">属性 · ATTRIBUTE</span>
                  <select
                    className="admin-workbench__select"
                    value={evidenceForm.attribute}
                    onChange={(e) => {
                      const attr = EVIDENCE_ATTRIBUTES.find((a) => a.value === e.target.value)
                      setEvidenceForm((f) => ({
                        ...f,
                        attribute: e.target.value,
                        value: attr ? attr.values[0] : f.value,
                        method: attr ? attr.methods[0] : f.method,
                      }))
                    }}
                  >
                    {EVIDENCE_ATTRIBUTES.map((a) => (
                      <option key={a.value} value={a.value}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="admin-workbench__field">
                  <span className="admin-workbench__label">取值 · VALUE</span>
                  <select
                    className="admin-workbench__select"
                    value={evidenceForm.value}
                    onChange={(e) => setEvidenceForm((f) => ({ ...f, value: e.target.value }))}
                  >
                    {(EVIDENCE_ATTRIBUTES.find((a) => a.value === evidenceForm.attribute)?.values ?? []).map(
                      (v) => (
                        <option key={v} value={v}>
                          {evidenceValueLabel(v)}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <label className="admin-workbench__field">
                  <span className="admin-workbench__label">核验方式 · METHOD</span>
                  <select
                    className="admin-workbench__select"
                    value={evidenceForm.method}
                    onChange={(e) => setEvidenceForm((f) => ({ ...f, method: e.target.value }))}
                  >
                    {(
                      EVIDENCE_ATTRIBUTES.find((a) => a.value === evidenceForm.attribute)?.methods ?? []
                    ).map((m) => (
                      <option key={m} value={m}>
                        {evidenceMethodLabel(m)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="admin-workbench__field">
                  <span className="admin-workbench__label">证据链接 · EVIDENCE URL</span>
                  <input
                    className="admin-workbench__input"
                    type="url"
                    required
                    placeholder="https://pubmed.ncbi.nlm.nih.gov/…"
                    value={evidenceForm.evidenceUrl}
                    onChange={(e) => setEvidenceForm((f) => ({ ...f, evidenceUrl: e.target.value }))}
                  />
                </label>
                <label className="admin-workbench__field">
                  <span className="admin-workbench__label">来源版本 · SOURCE VERSION</span>
                  <input
                    className="admin-workbench__input"
                    value={evidenceForm.sourceVersion}
                    onChange={(e) =>
                      setEvidenceForm((f) => ({ ...f, sourceVersion: e.target.value }))
                    }
                  />
                </label>
                <label className="admin-workbench__field">
                  <span className="admin-workbench__label">核验备注 · NOTE</span>
                  <input
                    className="admin-workbench__input"
                    value={evidenceForm.evidenceNote}
                    onChange={(e) =>
                      setEvidenceForm((f) => ({ ...f, evidenceNote: e.target.value }))
                    }
                  />
                </label>
              </div>
              <div className="admin-workbench__draweractions">
                <button
                  type="submit"
                  className="admin-btn admin-btn--primary"
                  disabled={evidenceBusy || !evidenceForm.evidenceUrl.trim()}
                >
                  {evidenceBusy ? "登记中…" : "登记证据核验"}
                </button>
              </div>
            </form>

            <div className="admin-workbench__section">
              <h3 className="admin-workbench__sectiontitle">核验历史 · HISTORY</h3>
              {evidenceQuery.isPending ? (
                <p className="admin-workbench__note">正在读取核验历史…</p>
              ) : evidenceQuery.error ? (
                <p className="admin-workbench__note">{describeError(evidenceQuery.error).text}</p>
              ) : (evidenceQuery.data?.length ?? 0) === 0 ? (
                <p className="admin-workbench__note">还没有人工核验记录</p>
              ) : (
                <ul className="admin-workbench__claimlist">
                  {evidenceQuery.data!.map((v: EvidenceVerification) => (
                    <li key={v.id} className="admin-workbench__claimcard">
                      <RiskTag risk={v.active ? "normal" : "unknown"}>
                        {v.active ? "生效中" : "已撤回"}
                      </RiskTag>
                      <span className="admin-workbench__mono">
                        {evidenceAttributeLabel(v.attribute)} · {evidenceValueLabel(v.value)} ·{" "}
                        {evidenceMethodLabel(v.method)}
                      </span>
                      <span className="admin-workbench__mono">
                        {v.verifiedBy} · {v.verifiedAt ? formatTimestamp(v.verifiedAt) : "—"}
                      </span>
                      {v.evidenceUrl ? (
                        <a
                          className="admin-workbench__mono"
                          href={v.evidenceUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          {v.evidenceUrl}
                        </a>
                      ) : null}
                      {v.evidenceNote ? <span>{v.evidenceNote}</span> : null}
                      {v.active ? (
                        revokeTarget?.id === v.id ? (
                          <div
                            className="admin-workbench__confirm"
                            role="group"
                            aria-label="确认撤回证据核验"
                          >
                            <p className="admin-workbench__confirm-text">
                              撤回后这条核验立即失效，依赖它的候选需重新核验才能建稿。可留一句撤回原因，会记入核验历史。
                            </p>
                            <input
                              className="admin-workbench__input"
                              type="text"
                              maxLength={512}
                              placeholder="撤回原因（可选）"
                              aria-label="撤回原因"
                              value={revokeNote}
                              disabled={evidenceBusy}
                              onChange={(e) => setRevokeNote(e.target.value)}
                            />
                            <div className="admin-workbench__confirm-actions">
                              <button
                                type="button"
                                className="admin-btn admin-btn--ghost admin-btn--sm"
                                disabled={evidenceBusy}
                                onClick={() => {
                                  setRevokeTarget(null)
                                  setRevokeNote("")
                                }}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn--danger admin-btn--sm"
                                disabled={evidenceBusy}
                                onClick={() => void handleRevokeEvidence(v, revokeNote)}
                              >
                                {evidenceBusy ? "撤回中…" : "确认撤回"}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="admin-btn admin-btn--ghost admin-btn--sm"
                            disabled={evidenceBusy}
                            onClick={() => {
                              setRevokeTarget(v)
                              setRevokeNote("")
                            }}
                          >
                            撤回
                          </button>
                        )
                      ) : v.revokeNote ? (
                        <span className="admin-workbench__note">撤回原因：{v.revokeNote}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </Drawer>

      {/* 候选证据审查 Drawer */}
      <Drawer
        open={Boolean(selectedCandidateId)}
        title="精选候选证据审查"
        size="workspace"
        onClose={() => {
          setSelectedCandidateId(null)
          setCreatedNewsId(null)
        }}
        error={actionFault}
      >
        {candidateDetailQuery.isPending ? (
          <p className="admin-workbench__note">正在读取冻结证据快照…</p>
        ) : detailFault ? (
          <FaultNote
            fault={fault({
              severity: "attention",
              kind: "client",
              title: detailFault.text,
              code: detailFault.code,
            })}
          />
        ) : selectedDetail ? (
          <div className="admin-workbench__drawerstack">
            <dl className="admin-workbench__facts">
              <div className="admin-workbench__factrow">
                <dt className="admin-workbench__factkey">候选 ID / 状态</dt>
                <dd className="admin-workbench__factval">
                  <span className="admin-workbench__mono">#{selectedDetail.id}</span>{" "}
                  <RiskTag risk={candidateStatusView(selectedDetail.status).risk}>
                    {candidateStatusView(selectedDetail.status).label}
                  </RiskTag>
                </dd>
              </div>
              <div className="admin-workbench__factrow">
                <dt className="admin-workbench__factkey">资料来源 / 修订 ID</dt>
                <dd className="admin-workbench__factval admin-workbench__mono">
                  {newsSourceLabel(selectedDetail.source)} · {selectedDetail.sourceRecordId}（修订{" "}
                  {selectedDetail.materialRevisionId}）
                </dd>
              </div>
              <div className="admin-workbench__factrow">
                <dt className="admin-workbench__factkey">证据快照 SHA-256</dt>
                <dd className="admin-workbench__factval admin-workbench__mono">
                  {selectedDetail.evidenceSnapshotSha256}
                </dd>
              </div>
            </dl>

            <div className="admin-workbench__draweractions">
              {selectedDetail.linkedNewsId ? (
                <Link
                  to={`/admin/news/${selectedDetail.linkedNewsId}/edit`}
                  className="admin-btn admin-btn--primary"
                >
                  打开已关联资讯（#{selectedDetail.linkedNewsId}）
                </Link>
              ) : (
                <>
                  <button
                    type="button"
                    className="admin-btn admin-btn--ghost"
                    disabled={draftingBusy}
                    onClick={() => void handleCreateDraft(selectedDetail.id, false)}
                  >
                    保存为草稿
                  </button>
                  <button
                    type="button"
                    className="admin-btn admin-btn--primary"
                    disabled={draftingBusy}
                    onClick={() => void handleCreateDraft(selectedDetail.id, true)}
                  >
                    建稿并提交审核
                  </button>
                </>
              )}
              {createdNewsId ? (
                <Link to={`/admin/news/${createdNewsId}/edit`} className="admin-btn admin-btn--ghost">
                  去编辑草稿 #{createdNewsId}
                </Link>
              ) : null}
            </div>

            <div className="admin-workbench__section">
              <h3 className="admin-workbench__sectiontitle">结构化声明与逐字引文 · CLAIMS</h3>
              {selectedDetail.claims.length === 0 ? (
                <p className="admin-workbench__note">无绑定声明</p>
              ) : (
                <ul className="admin-workbench__claimlist">
                  {selectedDetail.claims.map((claim) => (
                    <li key={claim.id} className="admin-workbench__claimcard">
                      <span className="admin-workbench__mono">
                        {claim.id} · 字段：{claimFieldLabel(claim.field)}
                      </span>
                      <strong>{claim.statement}</strong>
                      <blockquote className="admin-workbench__quote">{claim.quote}</blockquote>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {selectedDetail.limitations.length > 0 ? (
              <div className="admin-workbench__section">
                <h3 className="admin-workbench__sectiontitle">临床局限性 · LIMITATIONS</h3>
                <ul className="admin-workbench__claimlist">
                  {selectedDetail.limitations.map((item, idx) => (
                    <li key={idx} className="admin-workbench__note">
                      • {item}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {selectedDetail.violations.length > 0 ? (
              <div className="admin-workbench__section">
                <h3 className="admin-workbench__sectiontitle">门禁违规记录 · VIOLATIONS</h3>
                <ul className="admin-workbench__claimlist">
                  {selectedDetail.violations.map((v, idx) => (
                    <li key={idx} className="admin-workbench__claimcard">
                      <RiskTag risk="critical">{violationCodeLabel(v.code)}</RiskTag>
                      <span className="admin-workbench__mono">位置：{v.target}</span>
                      <span>{v.message}</span>
                      <span className="admin-workbench__mono">代码：{v.code}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="admin-workbench__section">
              <h3 className="admin-workbench__sectiontitle">冻结原始证据快照 · EVIDENCE JSON</h3>
              <pre className="admin-workbench__pre">{selectedDetail.evidenceSnapshotJson}</pre>
            </div>
          </div>
        ) : null}
      </Drawer>

      {/* 采集任务租约历史 + 操作审计 Drawer */}
      <Drawer
        open={Boolean(selectedLeaseTaskId)}
        title={`任务轨迹 · ${selectedLeaseTaskId ?? ""}`}
        onClose={() => setSelectedLeaseTaskId(null)}
        error={actionFault}
      >
        {leaseQuery.isPending ? (
          <p className="admin-workbench__note">正在读取租约记录…</p>
        ) : leaseQuery.error ? (
          <FaultNote
            fault={fault({
              severity: "attention",
              kind: "client",
              title: describeError(leaseQuery.error).text,
              code: describeError(leaseQuery.error).code,
            })}
          />
        ) : (leaseQuery.data ?? []).length === 0 ? (
          <p className="admin-workbench__note">该任务尚未产生领取租约记录。</p>
        ) : (
          <ul className="admin-workbench__revlist">
            {(leaseQuery.data ?? []).map((lease) => (
              <li key={`${lease.taskId}-${lease.generation}`} className="admin-workbench__revcard">
                <span className="admin-workbench__mono">
                  世代 {lease.generation} · 领取方：{lease.workerId}
                </span>
                <span className="admin-workbench__mono">
                  领取时间：{formatTimestamp(lease.claimedAt ?? undefined)}
                </span>
                <span className="admin-workbench__mono">
                  过期时间：{formatTimestamp(lease.leaseExpiresAt ?? undefined)}
                </span>
              </li>
            ))}
          </ul>
        )}

        <section className="admin-workbench__section" aria-label="操作审计">
          <h3 className="admin-workbench__sectiontitle">操作审计 · AUDIT</h3>
          {taskEventsQuery.isPending ? (
            <p className="admin-workbench__note">正在读取操作审计…</p>
          ) : taskEventsQuery.error ? (
            <FaultNote
              fault={fault({
                severity: "attention",
                kind: "client",
                title: describeError(taskEventsQuery.error).text,
                code: describeError(taskEventsQuery.error).code,
              })}
            />
          ) : (taskEventsQuery.data ?? []).length === 0 ? (
            <p className="admin-workbench__note">该任务还没有人工操作记录。</p>
          ) : (
            <ul className="admin-workbench__revlist">
              {(taskEventsQuery.data ?? []).map((event) => (
                <li key={`${event.taskId}-${event.id}`} className="admin-workbench__revcard">
                  <span className="admin-workbench__mono">
                    {taskEventActionLabel(event.action)}
                    {event.fromStatus || event.toStatus
                      ? ` · ${event.fromStatus ? taskStatusView(event.fromStatus).label : "—"} → ${event.toStatus ? taskStatusView(event.toStatus).label : "—"}`
                      : ""}
                  </span>
                  <span className="admin-workbench__mono">
                    操作人：{event.actorId ?? "—"}
                    {event.actorRole ? `（${userRoleView(event.actorRole).label}）` : ""}
                  </span>
                  <span className="admin-workbench__mono">
                    时间：{formatTimestamp(event.createdAt ?? undefined)}
                  </span>
                  {event.note ? <span className="admin-workbench__note">{event.note}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </Drawer>

      {/* 失败窗口重试 Modal */}
      <Modal
        open={Boolean(retryTarget)}
        title="重新打开失败窗口"
        onClose={() => !retryBusy && setRetryTarget(null)}
        error={actionFault}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => setRetryTarget(null)}
              disabled={retryBusy}
            >
              取消
            </button>
            <button
              type="submit"
              form="retry-task-form"
              className="admin-btn admin-btn--primary"
              disabled={retryBusy}
            >
              {retryBusy ? "提交中…" : "确认重试"}
            </button>
          </>
        }
      >
        <form id="retry-task-form" className="admin-workbench__formgrid" onSubmit={handleRetryTask}>
          <p className="admin-workbench__note">
            任务 {retryTarget?.taskId ?? ""}（窗口 {retryTarget?.windowStartOn ?? ""} →{" "}
            {retryTarget?.windowEndBefore ?? ""}）当前状态：已失败。重新打开只会追加尝试次数，
            不会推进信源游标，也不会跳过这个窗口。
          </p>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">追加尝试次数 · ATTEMPTS</span>
            <input
              className="admin-workbench__input"
              type="number"
              min={1}
              max={10}
              required
              value={retryForm.maxAttempts}
              onChange={(e) => setRetryForm((f) => ({ ...f, maxAttempts: e.target.value }))}
            />
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">备注 · NOTE</span>
            <textarea
              className="admin-workbench__textarea"
              rows={3}
              maxLength={512}
              value={retryForm.note}
              onChange={(e) => setRetryForm((f) => ({ ...f, note: e.target.value }))}
            />
          </label>
        </form>
      </Modal>

      {/* 手动入队窗口 Modal */}
      <Modal
        open={enqueueOpen}
        title="手动入队采集窗口"
        onClose={() => !enqueueBusy && setEnqueueOpen(false)}
        error={actionFault}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => setEnqueueOpen(false)}
              disabled={enqueueBusy}
            >
              取消
            </button>
            <button
              type="submit"
              form="enqueue-task-form"
              className="admin-btn admin-btn--primary"
              disabled={enqueueBusy}
            >
              {enqueueBusy ? "提交中…" : "确认入队"}
            </button>
          </>
        }
      >
        <form id="enqueue-task-form" className="admin-workbench__formgrid" onSubmit={handleEnqueueTask}>
          <p className="admin-workbench__note">
            默认窗口是昨天到今天（本地日期），窗口止为开区间；可按需改成要补采的日期。
          </p>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">信源 · SOURCE</span>
            <select
              className="admin-workbench__select"
              value={enqueueForm.source}
              onChange={(e) => setEnqueueForm((f) => ({ ...f, source: e.target.value }))}
            >
              {SOURCES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">配置版本 · CONFIG VERSION</span>
            <input
              className="admin-workbench__input"
              type="number"
              min={1}
              required
              value={enqueueForm.sourceConfigVersion}
              onChange={(e) =>
                setEnqueueForm((f) => ({ ...f, sourceConfigVersion: e.target.value }))
              }
            />
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">检索表达式 · QUERY</span>
            <input
              className="admin-workbench__input"
              type="text"
              required
              value={enqueueForm.query}
              onChange={(e) => setEnqueueForm((f) => ({ ...f, query: e.target.value }))}
            />
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">窗口起 · WINDOW START (YYYY-MM-DD)</span>
            <input
              className="admin-workbench__input"
              type="date"
              required
              value={enqueueForm.windowStartOn}
              onChange={(e) => setEnqueueForm((f) => ({ ...f, windowStartOn: e.target.value }))}
            />
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">窗口止 · WINDOW END BEFORE (YYYY-MM-DD)</span>
            <input
              className="admin-workbench__input"
              type="date"
              required
              value={enqueueForm.windowEndBefore}
              onChange={(e) => setEnqueueForm((f) => ({ ...f, windowEndBefore: e.target.value }))}
            />
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">任务 ID（留空自动生成）</span>
            <input
              className="admin-workbench__input"
              type="text"
              value={enqueueForm.taskId}
              onChange={(e) => setEnqueueForm((f) => ({ ...f, taskId: e.target.value }))}
              placeholder="可选，如 manual-pubmed-01"
            />
          </label>
        </form>
      </Modal>

      {/* 启停信源确认 Modal */}
      <Modal
        open={Boolean(toggleTarget)}
        title={toggleTarget?.enabled ? "确认停用信源" : "确认启用信源"}
        onClose={() => !toggleBusy && setToggleTarget(null)}
        error={actionFault}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => setToggleTarget(null)}
              disabled={toggleBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--primary"
              disabled={toggleBusy}
              onClick={() => void handleToggleSource()}
            >
              {toggleBusy ? "提交中…" : "确认变更"}
            </button>
          </>
        }
      >
        {toggleTarget ? (
          <p className="admin-workbench__note">
            确认{toggleTarget.enabled ? "停用" : "启用"}信源{" "}
            <strong className="admin-workbench__mono">{newsSourceLabel(toggleTarget.source)}</strong>{" "}
            吗？停用后采集端将不再领取该信源的待办时间窗。
          </p>
        ) : null}
      </Modal>

      {/* 登记信源配置版本 Modal */}
      <Modal
        open={Boolean(configTarget)}
        title={`登记信源配置 · ${newsSourceLabel(configTarget)}`}
        onClose={() => !configBusy && setConfigTarget(null)}
        error={actionFault}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => setConfigTarget(null)}
              disabled={configBusy}
            >
              取消
            </button>
            <button
              type="submit"
              form="register-source-config-form"
              className="admin-btn admin-btn--primary"
              disabled={configBusy}
            >
              {configBusy ? "保存中…" : "确认登记"}
            </button>
          </>
        }
      >
        <form
          id="register-source-config-form"
          className="admin-workbench__formgrid"
          onSubmit={handleRegisterConfig}
        >
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">配置版本 · SOURCE CONFIG VERSION</span>
            <input
              className="admin-workbench__input"
              type="number"
              min={1}
              required
              value={configForm.sourceConfigVersion}
              onChange={(e) =>
                setConfigForm((f) => ({ ...f, sourceConfigVersion: e.target.value }))
              }
            />
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">查询语句 · QUERY</span>
            <input
              className="admin-workbench__input"
              type="text"
              required
              value={configForm.query}
              onChange={(e) => setConfigForm((f) => ({ ...f, query: e.target.value }))}
            />
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">初始游标（可选 YYYY-MM-DD）</span>
            <input
              className="admin-workbench__input"
              type="date"
              value={configForm.initialCursor}
              onChange={(e) => setConfigForm((f) => ({ ...f, initialCursor: e.target.value }))}
            />
          </label>
        </form>
      </Modal>

      {/* 配置日预算 Modal */}
      <Modal
        open={budgetOpen}
        title="配置日精选预算"
        onClose={() => !budgetBusy && setBudgetOpen(false)}
        error={actionFault}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => setBudgetOpen(false)}
              disabled={budgetBusy}
            >
              取消
            </button>
            <button
              type="submit"
              form="configure-budget-form"
              className="admin-btn admin-btn--primary"
              disabled={budgetBusy}
            >
              {budgetBusy ? "保存中…" : "确认保存"}
            </button>
          </>
        }
      >
        <form
          id="configure-budget-form"
          className="admin-workbench__formgrid"
          onSubmit={handleConfigureBudget}
        >
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">UTC 日期 · BUDGET DATE</span>
            <input
              className="admin-workbench__input"
              type="date"
              required
              value={budgetForm.budgetDate}
              onChange={(e) => setBudgetForm((f) => ({ ...f, budgetDate: e.target.value }))}
            />
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">作用域 · SCOPE</span>
            <input
              className="admin-workbench__input"
              type="text"
              required
              value={budgetForm.scope}
              onChange={(e) => setBudgetForm((f) => ({ ...f, scope: e.target.value }))}
            />
            <span className="admin-workbench__note">
              GLOBAL 为全局额度；其他取值对应服务端的模型 profile 标识。
            </span>
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">最大调用数 · MAX CALLS</span>
            <input
              className="admin-workbench__input"
              type="number"
              min={0}
              required
              value={budgetForm.maxCalls}
              onChange={(e) => setBudgetForm((f) => ({ ...f, maxCalls: e.target.value }))}
            />
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">最大 Tokens · MAX TOKENS</span>
            <input
              className="admin-workbench__input"
              type="number"
              min={0}
              required
              value={budgetForm.maxTokens}
              onChange={(e) => setBudgetForm((f) => ({ ...f, maxTokens: e.target.value }))}
            />
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">最大费用（美元）</span>
            <input
              className="admin-workbench__input"
              type="number"
              min={0}
              step="0.01"
              required
              value={budgetForm.maxCostUsd}
              onChange={(e) => setBudgetForm((f) => ({ ...f, maxCostUsd: e.target.value }))}
            />
            <span className="admin-workbench__note">
              按美元填写，例如 2 表示 2.00 美元；提交时自动换算成服务端微美元。
            </span>
          </label>
        </form>
      </Modal>

      {/* 解除熔断确认 Modal */}
      <Modal
        open={Boolean(resetCircuitTarget)}
        title="解除鉴权熔断"
        onClose={() => !resetCircuitBusy && setResetCircuitTarget(null)}
        error={actionFault}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => setResetCircuitTarget(null)}
              disabled={resetCircuitBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--danger"
              disabled={resetCircuitBusy}
              onClick={() => void handleResetCircuit()}
            >
              {resetCircuitBusy ? "处理中…" : "确认解除"}
            </button>
          </>
        }
      >
        {resetCircuitTarget ? (
          <p className="admin-workbench__note">
            确认解除{" "}
            <strong className="admin-workbench__mono">
              {resetCircuitTarget.budgetDate} ({resetCircuitTarget.scope})
            </strong>{" "}
            的鉴权熔断状态吗？请确保已核查上游密钥与配额后再放行。
          </p>
        ) : null}
      </Modal>

      {/* 人工对账 Modal */}
      <Modal
        open={Boolean(reconcileTarget)}
        title="人工对账「结果未知」回执"
        onClose={() => !reconcileBusy && setReconcileTarget(null)}
        error={actionFault}
        footer={
          <>
            <button
              type="button"
              className="admin-btn admin-btn--ghost"
              onClick={() => setReconcileTarget(null)}
              disabled={reconcileBusy}
            >
              取消
            </button>
            <button
              type="submit"
              form="reconcile-receipt-form"
              className="admin-btn admin-btn--primary"
              disabled={reconcileBusy}
            >
              {reconcileBusy ? "提交中…" : "提交对账"}
            </button>
          </>
        }
      >
        <form
          id="reconcile-receipt-form"
          className="admin-workbench__formgrid"
          onSubmit={handleReconcile}
        >
          <p className="admin-workbench__note num">回执 ID：{reconcileTarget?.callId}</p>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">对账结论 · RESOLUTION</span>
            <select
              className="admin-workbench__select"
              value={reconcileForm.resolution}
              onChange={(e) =>
                setReconcileForm((f) => ({
                  ...f,
                  resolution: e.target.value as typeof reconcileForm.resolution,
                }))
              }
            >
              <option value="CONFIRMED_NOT_CHARGED">确认未扣费</option>
              <option value="CONFIRMED_CHARGED_NO_OUTPUT">确认已扣费、无输出</option>
              <option value="CONFIRMED_CHARGED_WITH_OUTPUT">确认已扣费并恢复输出</option>
            </select>
          </label>
          <label className="admin-workbench__field">
            <span className="admin-workbench__label">对账备注 · NOTE</span>
            <input
              className="admin-workbench__input"
              type="text"
              value={reconcileForm.note}
              onChange={(e) => setReconcileForm((f) => ({ ...f, note: e.target.value }))}
              placeholder="账单核对说明"
            />
          </label>
          {reconcileForm.resolution !== "CONFIRMED_NOT_CHARGED" ? (
            <>
              <label className="admin-workbench__field">
                <span className="admin-workbench__label">提示词 Tokens</span>
                <input
                  className="admin-workbench__input"
                  type="number"
                  min={0}
                  required
                  value={reconcileForm.promptTokens}
                  onChange={(e) =>
                    setReconcileForm((f) => ({ ...f, promptTokens: e.target.value }))
                  }
                />
              </label>
              <label className="admin-workbench__field">
                <span className="admin-workbench__label">生成 Tokens</span>
                <input
                  className="admin-workbench__input"
                  type="number"
                  min={0}
                  required
                  value={reconcileForm.completionTokens}
                  onChange={(e) =>
                    setReconcileForm((f) => ({ ...f, completionTokens: e.target.value }))
                  }
                />
              </label>
              <label className="admin-workbench__field">
                <span className="admin-workbench__label">实际费用（美元）</span>
                <input
                  className="admin-workbench__input"
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={reconcileForm.actualCostUsd}
                  onChange={(e) =>
                    setReconcileForm((f) => ({ ...f, actualCostUsd: e.target.value }))
                  }
                />
                <span className="admin-workbench__note">
                  按美元填写，例如 0.05；提交时自动换算成服务端微美元。
                </span>
              </label>
            </>
          ) : null}
          {reconcileForm.resolution === "CONFIRMED_CHARGED_WITH_OUTPUT" ? (
            <label className="admin-workbench__field">
              <span className="admin-workbench__label">恢复的模型原始 JSON · RECOVERED JSON</span>
              <textarea
                className="admin-workbench__textarea"
                rows={4}
                required
                value={reconcileForm.recoveredRawJson}
                onChange={(e) =>
                  setReconcileForm((f) => ({ ...f, recoveredRawJson: e.target.value }))
                }
              />
            </label>
          ) : null}
        </form>
      </Modal>
    </Tabs.Root>
  )
}

export default AdminNewsWorkbenchPage
