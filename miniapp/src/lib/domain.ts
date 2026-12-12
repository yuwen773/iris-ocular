/**
 * 判读域的展示口径（与 web/src/lib/domain.ts 同一套规则，这里是手机端可用的子集）。
 *
 * <p>不新增、不修改后端契约：后端给什么写法，都归到同一类；认不出就原样显示，不猜。
 */
export type Risk = 'normal' | 'attention' | 'critical' | 'unknown'

export interface DiagnosisClass {
  code: string
  name: string
  desc: string
}

/** 模型覆盖的八类眼底改变。 */
export const CLASSES: readonly DiagnosisClass[] = [
  { code: 'N', name: '正常', desc: '未见明显异常，血管走行与视盘边界正常。' },
  { code: 'AMD', name: '年龄相关性黄斑变性', desc: '黄斑区玻璃膜疣、色素改变或新生血管。' },
  { code: 'CAT', name: '白内障', desc: '晶状体混浊，影像对比度下降。' },
  { code: 'DR', name: '糖尿病视网膜病变', desc: '微血管瘤、出血、硬性渗出与棉絮斑。' },
  { code: 'GLA', name: '青光眼', desc: '视杯扩大、神经纤维层缺损。' },
  { code: 'HR', name: '高血压性视网膜病变', desc: '动脉变细、动静脉交叉压迹。' },
  { code: 'PM', name: '病理性近视', desc: '豹纹状眼底、后巩膜葡萄肿、漆裂纹。' },
  { code: 'OTH', name: '其他', desc: '存在异常但无法归入以上七类。' },
]

const CODE_BY_NAME: Record<string, string> = Object.fromEntries(
  CLASSES.map((item) => [item.name, item.code]),
)

const CLASS_ALIASES: Record<string, string> = {
  normal: '正常',
  amd: '年龄相关性黄斑变性',
  cataract: '白内障',
  diabetes: '糖尿病视网膜病变',
  glaucoma: '青光眼',
  hypertension: '高血压性视网膜病变',
  myopia: '病理性近视',
  other: '其他',
  糖尿病: '糖尿病视网膜病变',
  高血压: '高血压性视网膜病变',
  近视: '病理性近视',
}

export function canonicalClassName(name?: string | null): string | null {
  if (!name) return null
  const trimmed = name.trim()
  if (!trimmed) return null
  const alias = CLASS_ALIASES[trimmed.toLowerCase()]
  if (alias) return alias
  if (CODE_BY_NAME[trimmed]) return trimmed
  const hit = CLASSES.find((item) => trimmed.includes(item.name) || item.name.includes(trimmed))
  return hit ? hit.name : null
}

export function classCode(name?: string | null): string {
  if (!name) return '—'
  const canonical = canonicalClassName(name)
  return canonical ? (CODE_BY_NAME[canonical] ?? '—') : '—'
}

const SEVERITY_LABEL: Record<string, string> = {
  normal: '正常',
  mild: '轻度',
  moderate: '中度',
  severe: '严重',
  low: '低风险',
  medium: '中风险',
  high: '高风险',
  not_assessed: '未评估',
}

export function severityLabel(severity?: string | null): string {
  if (!severity) return '未评估'
  return SEVERITY_LABEL[severity] ?? SEVERITY_LABEL[severity.toLowerCase()] ?? severity
}

export function severityRisk(severity?: string | null): Risk {
  const key = severity?.toUpperCase()
  switch (key) {
    case 'NORMAL':
      return 'normal'
    case 'MILD':
    case 'LOW':
    case 'MODERATE':
    case 'MEDIUM':
      return 'attention'
    case 'SEVERE':
    case 'HIGH':
      return 'critical'
    default:
      return 'unknown'
  }
}

/** 可能是百分数（0–100）或概率（0–1），统一归一为 0–1。 */
export function normalizeConfidence(confidence?: number | null): number {
  if (typeof confidence !== 'number' || Number.isNaN(confidence)) return 0
  const value = confidence > 1 ? confidence / 100 : confidence
  return Math.min(1, Math.max(0, value))
}

export interface ConfidenceBandResult {
  label: string
  risk: Risk
}

/**
 * 置信度分档。注意两件事：
 * 1) 只有真正校准过的 `confidence` 才有值，未校准的 `classificationProbability`
 *    是模型输出强度，不能套用「可信/偏低」这组词；
 * 2) 因此调用方必须先判断有没有校准值，本函数只负责分档。
 */
export function confidenceBand(confidence?: number | null): ConfidenceBandResult {
  if (typeof confidence !== 'number' || Number.isNaN(confidence)) {
    return { label: '未评估', risk: 'unknown' }
  }
  const value = normalizeConfidence(confidence)
  if (value >= 0.75) return { label: '可信', risk: 'normal' }
  if (value >= 0.6) return { label: '偏低', risk: 'attention' }
  return { label: '低', risk: 'critical' }
}

/** 结果的四种结局必须分开说，不能混成一句「完成」。 */
export type Outcome = 'classified' | 'rejected' | 'review' | 'blocked'

export function outcomeOf(result: {
  aiRejected?: boolean | null
  requiresReview?: boolean | null
  patientConclusionAllowed?: boolean | null
}): Outcome {
  if (result.aiRejected) return 'rejected'
  if (result.requiresReview) return 'review'
  if (result.patientConclusionAllowed === false) return 'blocked'
  return 'classified'
}

/** 结局 → 标签色调。记录列表与结果页共用，避免同一条记录两处两种颜色。 */
export function outcomeTone(outcome: Outcome): 'normal' | 'attention' | 'critical' {
  switch (outcome) {
    case 'classified':
      return 'normal'
    case 'rejected':
      return 'critical'
    default:
      return 'attention'
  }
}

/** 未标定读数的标签：与 web/src/lib/domain.ts 同一句，患者端不许另写一套。 */
export const UNVERIFIED_PROBABILITY_LABEL = '模型输出概率（未标定）'

export interface ProbabilityReading {
  label: string
  calibrated: boolean
}

/**
 * 判读概率怎么读。
 *
 * <p>未标定的 softmax **不是置信度**：它只是模型输出强度，没有经过真实数据标定。
 * 界面照此标注，否则患者会把一个未标定的数字读成「诊断有多可靠」。已标定才叫
 * 「校准后概率」；`patientConclusionAllowed === false` 时连「校准后」都不说。
 *
 * <p>判据只有一条：`calibrationStatus === CALIBRATED`，与 web/src/lib/domain.ts
 * 同源。后端在未标定时不会给出 `calibratedProbability`（DiagnosisEvidence.exposedConfidence），
 * 这里也不拿「有值」当「已标定」——两端口径分叉会让同一条记录在两端叫出不同的话。
 */
export function probabilityReading(result: {
  calibratedProbability?: number | null
  calibrationStatus?: string | null
  patientConclusionAllowed?: boolean | null
}): ProbabilityReading {
  if (result.patientConclusionAllowed === false) {
    return { label: '模型输出概率（不作患者结论）', calibrated: false }
  }
  const calibrated = (result.calibrationStatus ?? '').trim().toUpperCase() === 'CALIBRATED'
  return calibrated
    ? { label: '校准后概率', calibrated: true }
    : { label: UNVERIFIED_PROBABILITY_LABEL, calibrated: false }
}

export function outcomeLabel(outcome: Outcome): string {
  switch (outcome) {
    case 'rejected':
      return '模型未给出结论'
    case 'review':
      // 体验版没有医生在线复核：不声称「已转入」，只说「需要」——同一条记录在
      // 列表、报告与咨询卡里都用这句，不出现一边说已转入、一边说没人看的自相矛盾。
      return '需要人工复核'
    case 'blocked':
      return '本次不提供面向患者的结论'
    default:
      return '已给出分类'
  }
}

/** 规范类名 → 一句通俗说明（结果页类别下方显示，不止给名字和缩写）。 */
export function classDescription(name?: string | null): string | null {
  const canonical = canonicalClassName(name)
  const hit = canonical ? CLASSES.find((item) => item.name === canonical) : undefined
  return hit ? hit.desc : null
}

/**
 * 拒识 / 准入原因码 → 人话。
 *
 * <p>同一个原因在服务端有两种写法：异步任务的 `ABSTAIN_` 前缀码与同步判读的裸码
 * （`QUALITY_FAIL` / `OOD` / `LOW_CONFIDENCE` / `NOT_ASSESSED` / `MODEL_NOT_LOADED`）。
 * 查找前统一剥前缀、转大写，两条路径都命中同一句；标题沿用 web/src/lib/domain.ts
 * 的说法，患者端只在这里补一步建议。认不出的码原样显示，不吞、不猜。
 */
const ABSTAIN_REASON: Record<string, { title: string; advice: string }> = {
  QUALITY_FAIL: { title: '图像质量不合格', advice: '请重新拍摄清晰的眼底照片' },
  OOD: { title: '分布外影像', advice: '模型无法对这张影像给出可靠分类' },
  LOW_CONFIDENCE: { title: '模型自评置信度偏低', advice: '为避免误导，本次不给出结论' },
  NOT_ASSESSED: { title: '未评估', advice: '本次没有完成质量评估，暂不给出结论' },
  MODEL_NOT_LOADED: { title: '模型未加载', advice: '稍后重新判读即可' },
  OOD_NOT_EVALUATED: { title: '本次输入未做分布外评估', advice: '为避免误导暂不给出结论' },
  INSUFFICIENT_EVIDENCE: { title: '可依据的受控资料不足', advice: '暂不提供结论' },
}

function abstainReasonHit(reason?: string | null): { title: string; advice: string } | null {
  if (!reason) return null
  const normalized = reason.trim().toUpperCase().replace(/^ABSTAIN_/, '')
  return ABSTAIN_REASON[normalized] ?? null
}

/** 拒识 / 准入原因码 → 一句人话；认不出的原因码原样显示，不吞。 */
export function abstainReasonLabel(reason?: string | null): string {
  if (!reason) return '本次分析暂无法提供结果。'
  const hit = abstainReasonHit(reason)
  if (!hit) return reason
  return `${hit.title}，${hit.advice}。`
}

/**
 * 拒识原因拆成两段：短标题（列表里一行放得下）与下一步建议。
 *
 * <p>未知原因码原样当标题返回、建议留空——不替没见过的码编建议。
 */
export function abstainReasonParts(reason?: string | null): { title: string; advice: string } {
  if (!reason) return { title: '本次分析未给出结果', advice: '可以重拍一张更清晰的影像再试' }
  const hit = abstainReasonHit(reason)
  if (!hit) return { title: reason, advice: '' }
  return hit
}

/* ── 专业详情的枚举与评分翻译（结果页折叠区；患者不看原始英文码与无单位分数） ── */

/** 校准状态 → 中文（取值与 web 一致：CALIBRATED / NOT_CALIBRATED）。 */
export function calibrationLabel(status?: string | null): string {
  switch ((status ?? '').trim().toUpperCase()) {
    case 'CALIBRATED':
      return '已校准'
    case 'NOT_CALIBRATED':
      return '未校准'
    case '':
    case 'UNRECORDED':
      return '未评估'
    default:
      return '未知'
  }
}

/** 图像质量状态 → 中文（PASSED / FAILED / NOT_EVALUATED）。 */
export function imageQualityLabel(state?: string | null): string {
  switch ((state ?? '').trim().toUpperCase()) {
    case 'PASSED':
      return '通过'
    case 'FAILED':
      return '未通过'
    case '':
    case 'NOT_EVALUATED':
      return '未评估'
    default:
      return '未知'
  }
}

/** 分布外状态 → 中文（IN_DISTRIBUTION / OUT_OF_DISTRIBUTION / …）。 */
export function oodLabel(state?: string | null): string {
  switch ((state ?? '').trim().toUpperCase()) {
    case 'IN_DISTRIBUTION':
      return '分布内'
    case 'OUT_OF_DISTRIBUTION':
      return '分布外'
    case 'EVALUATION_FAILED':
      return '评估失败'
    case '':
    case 'NOT_EVALUATED':
    case 'UNRECORDED':
      return '未评估'
    default:
      return '未知'
  }
}

/** 质量评分：写成满分 100 的刻度，读数带单位。 */
export function qualityScoreLabel(score?: number | null): string | null {
  if (typeof score !== 'number' || Number.isNaN(score)) return null
  return `${Math.round(score)} / 100`
}

const QUALITY_REASON_LABEL: Record<string, string> = {
  blur: '清晰度不足',
  brightness: '亮度异常',
  contrast: '对比度不足',
  fundus_coverage: '眼底覆盖不全',
}

/**
 * 质量说明（后端逗号分隔的短标签，如 `blur,brightness`）→ 中文短语。
 *
 * <p>认不出的标签整段丢弃而不是原样上屏——患者不看内部英文码；全部认不出或
 * 为空时返回 null，调用方整行不显示。
 */
export function qualityReasonsLabel(raw?: string | null): string | null {
  if (!raw) return null
  const phrases = raw
    .split(/[,，、;；/\s]+/)
    .map((token) => QUALITY_REASON_LABEL[token.trim().toLowerCase()])
    .filter((phrase): phrase is string => Boolean(phrase))
  return phrases.length > 0 ? phrases.join('、') : null
}

/**
 * 判读概率怎么摆：数值、口径名与是否标定，三件事一起给。
 *
 * <p>口径名来自 {@link probabilityReading}，所以「校准后概率」这个说法只在真正
 * 标定过时出现；未标定时这里给的是「模型输出概率（未标定）」。
 */
export interface ProbabilityDisplay {
  /** 0–1 */
  value: number
  /** 小数读数，如 '87.4' */
  text: string
  /** 带百分号，如 '87.4%' */
  percent: string
  /** 口径名（校准后概率 / 模型输出概率（未标定）…） */
  label: string
  calibrated: boolean
}

export function probabilityDisplay(result: {
  calibratedProbability?: number | null
  classificationProbability?: number | null
  probability?: number | null
  calibrationStatus?: string | null
  patientConclusionAllowed?: boolean | null
}): ProbabilityDisplay | null {
  const raw =
    result.calibratedProbability ??
    result.classificationProbability ??
    (typeof result.probability === 'number' ? result.probability / 100 : undefined)
  if (typeof raw !== 'number' || Number.isNaN(raw)) return null
  const value = normalizeConfidence(raw)
  const reading = probabilityReading(result)
  return {
    value,
    text: (value * 100).toFixed(1),
    percent: `${(value * 100).toFixed(1)}%`,
    label: reading.label,
    calibrated: reading.calibrated,
  }
}

/**
 * 记录列表一行怎么写：标题与副行。
 *
 * <p>副行只放真有的东西：概率读数带口径名一起出现（未标定的不会被写成
 * 「置信度」）；没有可摆的读数就不摆，不拿占位符充数。
 */
export interface RecordHeadline {
  outcome: Outcome
  title: string
  detail: string
  /** 分类名（没有分类结论时为空）。 */
  className?: string
  /** 严重度词（没有则为空）。 */
  severity?: string
}

export function recordHeadline(item: {
  result?: string | null
  severity?: string | null
  aiRejected?: boolean | null
  requiresReview?: boolean | null
  patientConclusionAllowed?: boolean | null
  abstainReason?: string | null
  confidence?: number | null
  classificationProbability?: number | null
  calibratedProbability?: number | null
  calibrationStatus?: string | null
}): RecordHeadline {
  const outcome = outcomeOf(item)

  if (outcome === 'rejected') {
    const reason = abstainReasonParts(item.abstainReason)
    return { outcome, title: reason.title, detail: reason.advice }
  }
  if (outcome === 'review') {
    return {
      outcome,
      title: '本次需要人工复核',
      detail: '体验版没有医生在线复核，请携原图到正规医疗机构由眼科医生判断',
    }
  }
  if (outcome === 'blocked') {
    return { outcome, title: '本次不提供面向患者的结论', detail: '记录与影像仍然保留' }
  }

  const className = canonicalClassName(item.result)
  const title = className ?? (item.result?.trim() ? item.result.trim() : '已给出分类')
  const severityWord = severityLabel(item.severity)
  // 类别本身就是「正常」时不再重复写一遍严重度。
  const withSeverity = severityWord !== '未评估' && severityWord !== title ? `${title} · ${severityWord}` : title
  const probability = probabilityDisplay(item)
  return {
    outcome,
    title: withSeverity,
    detail: probability ? `${probability.label} ${probability.percent}` : '',
    className: className ?? undefined,
    severity: severityWord !== '未评估' ? severityWord : undefined,
  }
}
