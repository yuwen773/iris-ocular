/**
 * 管理端资讯域的中文标签层。
 *
 * <p>后端把动作、证据取值、评测模式这类枚举原样落库；界面只显示人话。
 * 认不出的取值不静默消失，也不冒充已知值——保留原始代码并注明「其他」，
 * 方便排查是新枚举还是脏数据。真源都在服务端，这里只做展示映射。
 */

/** 资讯修订动作（`NewsLifecycleService.actionFor` 的闭集）。缺省 = 后端没给动作，不能编成「更新」。 */
const REVISION_ACTIONS: Record<string, string> = {
  CREATE_FROM_CANDIDATE: "自候选建稿",
  SUBMIT_REVIEW: "提交审核",
  PUBLISH: "发布",
  OFFLINE: "下架",
  REJECT: "退回修改",
  EDIT: "编辑",
}

export function revisionActionLabel(action?: string | null): string {
  if (!action) return "未记录"
  return REVISION_ACTIONS[action] ?? `其他变更（${action}）`
}

/** 证据核验的「取值」（`NewsEvidenceLedger.VALUES` 的闭集）。 */
const EVIDENCE_VALUES: Record<string, string> = {
  VERIFIED: "已核验",
  NOT_PEER_REVIEWED: "未同行评审",
  CONCERN: "完整性存疑",
  RETRACTED: "已撤稿",
  INTERVENTIONAL: "干预性研究",
  OBSERVATIONAL: "观察性研究",
  EXPANDED_ACCESS: "扩展准入",
  OTHER_VERIFIED: "其他已核验设计",
  LICENSED_RESULTS: "授权全文结果",
  CC0: "CC0 公共领域",
  CC_BY: "CC BY 署名许可",
}

export function evidenceValueLabel(value?: string | null): string {
  if (!value) return "—"
  return EVIDENCE_VALUES[value] ?? `其他取值（${value}）`
}

/** 证据核验的「方式」（`NewsEvidenceLedger.Methods` 的闭集）。 */
const EVIDENCE_METHODS: Record<string, string> = {
  PEER_REVIEW_STATEMENT: "同行评审声明",
  PUBMED_RECORD: "PubMed 记录",
  EUROPEPMC_RECORD: "Europe PMC 记录",
  RETRACTION_NOTICE: "撤稿通告",
  CLINICALTRIALS_RECORD: "ClinicalTrials.gov 记录",
  LICENSE_STATEMENT: "许可声明",
  DOI_LANDING_PAGE: "DOI 落地页",
}

export function evidenceMethodLabel(method?: string | null): string {
  if (!method) return "—"
  return EVIDENCE_METHODS[method] ?? `其他方式（${method}）`
}

/** NewsBench 运行模式。 */
const BENCH_MODES: Record<string, string> = {
  OFFLINE_FIXTURE: "离线样例集",
  LIVE_PROVIDER: "在线模型调用",
}

export function benchModeLabel(mode?: string | null): string {
  if (!mode) return "—"
  return BENCH_MODES[mode] ?? `其他模式（${mode}）`
}

/** 采集任务的人工操作（`NewsWorkbenchService.TASK_EVENT_ACTION_*`）。 */
const TASK_EVENT_ACTIONS: Record<string, string> = {
  ENQUEUE: "手动入队",
  RETRY: "重新打开失败窗口",
}

export function taskEventActionLabel(action?: string | null): string {
  if (!action) return "未记录"
  return TASK_EVENT_ACTIONS[action] ?? `其他操作（${action}）`
}

/** 预算作用域。GLOBAL 是服务端约定值，界面写「全局」。 */
export function budgetScopeLabel(scope?: string | null): string {
  if (!scope) return "—"
  return scope === "GLOBAL" ? "全局" : `其他范围（${scope}）`
}

/** 精选候选的声明字段（`NewsEvidenceVerifier.ALLOWED_CLAIM_FIELDS`）。 */
const CLAIM_FIELDS: Record<string, string> = {
  title: "标题",
  abstract: "摘要",
  trial: "试验登记",
}

export function claimFieldLabel(field?: string | null): string {
  if (!field) return "未标注字段"
  return CLAIM_FIELDS[field] ?? `其他字段（${field}）`
}

/** 信源代号：采集接口用英文键，界面展示用机构名。 */
const NEWS_SOURCES: Record<string, string> = {
  pubmed: "PubMed",
  "europe-pmc": "Europe PMC",
  "clinicaltrials-gov": "ClinicalTrials.gov",
}

export function newsSourceLabel(source?: string | null): string {
  if (!source) return "—"
  return NEWS_SOURCES[source] ?? `其他信源（${source}）`
}

/**
 * 门禁违规代码（`NewsEvidenceVerifier` / `NewsCurationService` 产出的闭集）。
 * 代码本身留在次级文字里便于排查；主标签必须是中文的人话。
 */
const VIOLATION_CODES: Record<string, string> = {
  MISSING_REQUIRED_FIELDS: "缺少必填字段",
  MISSING_LIMITATIONS: "缺少局限性说明",
  METADATA_ONLY_MISSING_LIMITATION: "仅元数据却未披露范围",
  MISSING_CLAIMS: "缺少可核验声明",
  INVALID_CLAIM_FIELD: "声明字段不受支持",
  EMPTY_QUOTE: "引文为空",
  UNLICENSED_ABSTRACT_QUOTE: "未获授权引用摘要",
  QUOTE_NOT_FOUND: "引文无法逐字命中原文",
  TRIAL_STATUS_MISMATCH: "试验状态与登记不一致",
  UNSUPPORTED_TRIAL_OUTCOME: "试验结果无登记依据",
  PROHIBITED_CLINICAL_CLAIM: "涉及禁止的临床结论",
  PROMPT_INJECTION: "疑似提示注入",
  PROMPT_INJECTION_ARTIFACT: "疑似提示注入内容",
  INVALID_OUTPUT_SCHEMA: "输出结构不符合契约",
}

export function violationCodeLabel(code?: string | null): string {
  if (!code) return "未记录违规代码"
  return VIOLATION_CODES[code] ?? `其他违规（${code}）`
}
