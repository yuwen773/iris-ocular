import "@/styles/brand.css"

import { useQuery } from "@tanstack/react-query"
import { Button } from "glisse"
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  BotMessageSquare,
  FileCheck2,
  Layers,
  Maximize2,
  ScanEye,
  ShieldCheck,
  Workflow,
  X,
} from "lucide-react"
import { useState, type CSSProperties } from "react"
import { Link, useNavigate } from "react-router-dom"

import { BrandFooter } from "@/components/brand/BrandFooter"
import { RecordSheet } from "@/components/RecordSheet"
import { IrisRefreshNotice, IrisSectionError } from "@/components/system/IrisSectionState"
import { useLastNonNull } from "@/lib/motion"
import { Dialog } from "@/components/ui/dialog"
import { useTheme } from "@/components/theme-provider"
import { describeError, listNews, type DiagnosisResult } from "@/lib/api"
import { CLASSES } from "@/lib/domain"
import { faultFromError } from "@/lib/faults"
import { newsDate, newsExcerpt, newsOpening } from "@/lib/news"
import { queryKeys } from "@/lib/queryKeys"
import { UPLOAD_LIMIT_HINT } from "@/lib/uploadLimits"

/**
 * 首页（P04，DS-00 母版）· 首批 UI 改版 + 长页章节。
 *
 * <p>页面顺序：**中文首屏 → 三张任务卡 → 六个长页章节 → 科研资讯 → 信任条
 * → 判读边界 → 开始判读**。长页章节（输入 / 模型读的结构 / 怎么用 / 判读记录 /
 * Agent / 开始）沿用改版前的叙事顺序，控件与版式换成首批的令牌与 Glisse；
 * 首屏右侧的三维卡与光学弧带是 CSS，不再挂 GPU 主视觉。
 *
 * <p>两条硬约束没有因为重排而放松：
 * <ul>
 *   <li>**不虚构业务能力**：首屏三联画面、任务卡与信任条上的每个说法都能追到
 *       真实路由或真实字段；示意画面一律标「示意」。</li>
 *   <li>**资讯区只显示真实内容**：复用公开列表接口，最多三条，
 *       加载 / 空列表 / 失败三种状态都要有。</li>
 * </ul>
 */

/** 页脚章节索引：顶栏只放跨产品目的地，页面内的章节从这里进。 */
const HOME_SECTIONS = [
  { href: "#tasks", label: "任务入口" },
  { href: "#input", label: "输入" },
  { href: "#specimen", label: "模型读什么" },
  { href: "#how", label: "怎么用" },
  { href: "#record", label: "判读记录" },
  { href: "#agent", label: "诊断 Agent" },
  { href: "#news", label: "科研资讯" },
  { href: "#bounds", label: "判读边界" },
  { href: "#start", label: "开始" },
]

/** 首屏下沿的四个去处。协作入口受功能开关控制：关掉就不给一个点不开的链接。 */
const HERO_CHIPS = [
  { to: "/diagnosis", label: "影像判读", icon: ScanEye },
  { to: "/agent", label: "诊断 Agent", icon: BotMessageSquare },
  ...(import.meta.env.VITE_COLLABORATION_ENABLED === "true"
    ? [{ to: "/agent/collaboration", label: "多智能体协作", icon: Workflow }]
    : []),
  { to: "/news", label: "科研资讯", icon: BookOpen },
]

/** 三张任务卡：母版的顺序与标题。第三张同样受协作开关控制。 */
const TASK_CARDS = [
  {
    to: "/diagnosis",
    title: "影像判读",
    body: "上传眼底影像，查看 AI 辅助结果与完整报告",
    icon: ScanEye,
  },
  {
    to: "/agent",
    title: "诊断 Agent",
    body: "围绕眼科问题进行循证问答与知识检索",
    icon: BotMessageSquare,
  },
  ...(import.meta.env.VITE_COLLABORATION_ENABLED === "true"
    ? [
        {
          to: "/agent/collaboration",
          title: "多智能体协作",
          body: "让多个智能角色分工处理复杂任务与复核流程",
          icon: Workflow,
        },
      ]
    : []),
]

/** 信任条四条。措辞只写产品真做得到的事，不写效果与规模。 */
const TRUST_ITEMS = [
  {
    title: "影像保真",
    body: "原图按原始色彩呈现，等待提示单独成层，不盖在影像上",
    icon: Layers,
  },
  {
    title: "证据可追溯",
    body: "每条记录保存模型版本与权重指纹，结论可回放、可核对",
    icon: FileCheck2,
  },
  {
    title: "人工复核",
    body: "可疑病例进入人工复核队列，复核完成前不构成诊断",
    icon: Workflow,
  },
  {
    title: "隐私与权限",
    body: "判读记录按账号归档，影像访问受授权状态约束",
    icon: ShieldCheck,
  },
]

/** 判读边界：原「责任边界」四条，压缩成一段。 */
const BOUNDS = [
  {
    code: "R-01",
    title: "拒识",
    body: "影像质量不足时不出结论。一次诚实的拒识，比一条错误的判读更负责。",
  },
  {
    code: "R-02",
    title: "复核",
    body: "可疑病例不自动采纳，进入人工队列等待复核，复核前标记为待复核。",
  },
  {
    code: "R-03",
    title: "溯源",
    body: "每条记录保存模型版本与权重指纹，判读结果可回放、可核对。",
  },
  {
    code: "R-04",
    title: "免责",
    body: "输出是辅助判读，不构成诊断，也不能替代执业医师的检查与判断。",
  },
]

/** 示例概率：与下方判读记录的示例同一口径，按从高到低排，百分比呈现避免误读。 */
const SPECIMEN_RATE: Record<string, string> = {
  DR: "78.0%",
  AMD: "5.0%",
  CAT: "4.0%",
  GLA: "2.0%",
  HR: "7.0%",
  PM: "2.0%",
  N: "1.0%",
  OTH: "1.0%",
}

const CLASS_ROWS = [...CLASSES].sort(
  (a, b) => parseFloat(SPECIMEN_RATE[b.code] ?? "0") - parseFloat(SPECIMEN_RATE[a.code] ?? "0"),
)

/** 怎么用：四步都对应真实流程，读数只写门与格式，不造平台阈值。 */
const STEPS = [
  {
    title: "上传",
    body: `照片在浏览器端先校验格式与体积，只接受 JPG 与 PNG，单张${UPLOAD_LIMIT_HINT}。`,
    readout: "JPG · PNG",
  },
  {
    title: "过质量门",
    body: "对比度、清晰度与视野完整性不达标时，系统直接拒识，不给出任何结论。",
    readout: "GATE · PASS / REJECT",
  },
  {
    title: "八类判读",
    body: "模型输出八类眼底改变的概率，判读结果与其余概率一并写入记录，不做取舍。",
    readout: "SOFTMAX · 8 CLS",
  },
  {
    title: "进入复核",
    body: "可疑病例进入人工复核队列，签字之后，这条记录才可被引用。",
    readout: "SIGN-OFF · 待签字",
  },
]

/** 模型真正读到的三处结构。示例影像，非真实患者。 */
const SPECIMEN_DETAILS = [
  {
    src: "/fundus-detail-vessels.jpg",
    title: "血管弓",
    note: "走行与管径",
    alt: "眼底照片局部：颞侧上血管弓与分支血管",
    markLabel: "ARCADES",
    reading: "颞侧上血管弓走行自然，管径均匀，未见白鞘与动静脉交叉压迹。",
    mark: { x: 48, y: 36 },
  },
  {
    src: "/fundus-detail-macula.jpg",
    title: "黄斑",
    note: "中心凹与渗出",
    alt: "眼底照片局部：黄斑区与点状渗出",
    markLabel: "MACULA",
    reading: "中心凹反光可见，黄斑区散在点状渗出，边界尚清。",
    mark: { x: 41, y: 50 },
  },
  {
    src: "/fundus-detail-disc.jpg",
    title: "视盘",
    note: "边界与杯盘比",
    alt: "眼底照片局部：视盘中央凹与血管出入处",
    markLabel: "OPTIC DISC",
    reading: "视盘边界清晰，盘沿完整，杯盘比约 0.3。",
    mark: { x: 60, y: 62 },
  },
]

/** Agent 四点能力：只写产品真做得到的事。 */
const AGENT_POINTS = [
  {
    title: "多轮问诊",
    body: "症状、病史、影像和检查报告留在同一段上下文里，不必反复描述。",
  },
  {
    title: "工具可见",
    body: "影像分析与知识库检索逐条留下回执，答案后面能看见依据。",
  },
  {
    title: "会话留存",
    body: "会话与消息写入记录；下次回来，从上次停下的地方接着说。",
  },
  {
    title: "可扩展",
    body: "通过 MCP 接入额外的工具服务器，工具清单由后端发现，不在前端硬编码。",
  },
]

/** 首页展示用的示例记录，明确标注为非真实患者。 */
const SPECIMEN: DiagnosisResult = {
  result: "糖尿病视网膜病变",
  probability: 0.78,
  confidence: 78,
  severity: "moderate",
  details:
    "后极部可见散在点状出血与硬性渗出，沿颞侧血管弓分布；黄斑中心凹尚未受累，未见新生血管。",
  otherDisease: [
    { name: "高血压性视网膜病变", probability: 0.07 },
    { name: "年龄相关性黄斑变性", probability: 0.05 },
    { name: "白内障", probability: 0.04 },
    { name: "青光眼", probability: 0.02 },
    { name: "病理性近视", probability: 0.02 },
    { name: "正常", probability: 0.01 },
    { name: "其他", probability: 0.01 },
  ],
  recommendations:
    "建议 3 个月内复查眼底，并同步复核糖化血红蛋白与血压控制情况。\n如出现视力骤降、飞蚊突然增多，请尽快至眼科门诊就诊。",
  modelVersion: "v2.4.0",
  weightSha256: "8f3c1d0b57ae42c9bb1e7a91d4c2",
  humanReviewStatus: "PENDING",
  requiresReview: true,
  qualityScore: 86,
  createTime: "2026-11-06T14:32:00",
}

/** 资讯区只取三条：首页是入口，不是列表页。 */
const NEWS_PAGE_SIZE = 3

export function LandingPage() {
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === "dark"
  const navigate = useNavigate()
  const [recordPreviewOpen, setRecordPreviewOpen] = useState(false)
  const [specimenOpen, setSpecimenOpen] = useState<number | null>(null)
  const [specimenDir, setSpecimenDir] = useState<-1 | 0 | 1>(0)
  const activeSpecimen = useLastNonNull(specimenOpen)

  const newsQuery = useQuery({
    queryKey: [...queryKeys.news.list(), { current: 1, pageSize: NEWS_PAGE_SIZE }],
    queryFn: () => listNews({ current: 1, pageSize: NEWS_PAGE_SIZE }),
  })

  const newsRecords = newsQuery.data?.records ?? []
  const newsFault = newsQuery.error ? describeError(newsQuery.error) : null
  const newsSeverity = newsQuery.error
    ? faultFromError(newsQuery.error, { intent: "load" }).severity
    : "attention"

  return (
    // 整页语境随主题走：暗主题是深夜蓝，浅主题是品牌银蓝画布。
    <div className={(dark ? "is-night " : "is-field ") + "night is-brand-page"}>

      <main id="main-content" tabIndex={-1}>
        {/* ── 中文首屏 ─────────────────────────────────────────── */}
        <section className="home-hero iris2" aria-label="Iris 首屏">
          <div className="wrap home-hero__grid">
            <div className="home-hero__copy">
              <h1 className="home-hero__title">更清晰地理解眼科影像</h1>
              <p className="home-hero__lead">
                Iris 把影像判读、证据溯源与人工复核连在同一条记录上，
                帮助医生、研究者与学习者更高效地完成理解、分析与复核。
              </p>

              <div className="home-hero__cta">
                <Button
                  variant="filled"
                  onClick={() => navigate("/diagnosis")}
                  icon={<ArrowRight size={16} strokeWidth={2} aria-hidden="true" />}
                >
                  开始判读
                </Button>
                <Button onClick={() => navigate("/agent")}>
                  了解诊断 Agent
                </Button>
              </div>

              <ul className="home-hero__chips">
                {HERO_CHIPS.map((chip) => (
                  <li key={chip.to}>
                    <Link className="home-chip" to={chip.to}>
                      <chip.icon size={14} strokeWidth={1.75} aria-hidden="true" />
                      {chip.label}
                    </Link>
                  </li>
                ))}
              </ul>

              <p className="home-hero__note num">
                判读只接受眼底相机拍摄的彩色眼底照片 · 单张{UPLOAD_LIMIT_HINT} · JPG / PNG
              </p>
            </div>

            {/* 三联画面：影像 / 证据 / 协作。全部是示意，不是实时结果。
                桌面把三张卡摆进同一组透视里（母版 P04 的三维纵深），
                底下垫一圈椭圆色散弧带；窄屏退回平铺网格。 */}
            <div className="home-stage">
              <div className="home-stage__ambient" aria-hidden="true">
                <span className="home-stage__platform">
                  <span className="home-stage__disc" />
                  <span className="home-stage__arc home-stage__arc--glow" />
                  <span className="home-stage__arc" />
                  <span className="home-stage__arc home-stage__arc--line" />
                </span>
              </div>

              <div className="home-triptych" role="group" aria-label="示意画面：影像、证据与协作">
                <figure className="home-tri home-tri--image">
                  <div className="home-tri__stage">
                    <img
                      className="home-tri__img"
                      src="/fundus-demo.jpg"
                      alt="示例眼底照片：视盘、血管弓与黄斑区"
                    />
                    <img
                      className="home-tri__thumb"
                      src="/fundus-detail-macula.jpg"
                      alt=""
                      aria-hidden="true"
                    />
                  </div>
                  <figcaption className="home-tri__cap">
                    <span className="home-tri__cap-title">影像</span>
                    <span className="home-tri__cap-note">示例影像 · 非真实患者</span>
                  </figcaption>
                </figure>

                <figure className="home-tri home-tri--evidence">
                  <div className="home-tri__head">
                    <BookOpen size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span className="home-tri__cap-title">循证证据</span>
                  </div>
                  {/* 不摆任何具体文献标题：首页没有真实检索结果，就只摆结构。 */}
                  <div className="home-tri__lines" aria-hidden="true">
                    <span className="home-tri__line" />
                    <span className="home-tri__line is-short" />
                    <span className="home-tri__line" />
                    <span className="home-tri__line is-short" />
                  </div>
                  <figcaption className="home-tri__cap">
                    <span className="home-tri__cap-note">引用定位原始来源 · 结构示意</span>
                  </figcaption>
                </figure>

                <figure className="home-tri home-tri--flow">
                  <div className="home-tri__head">
                    <Workflow size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span className="home-tri__cap-title">协作流程</span>
                  </div>
                  <ol className="home-tri__steps">
                    <li>影像分析</li>
                    <li>检索医学证据</li>
                    <li>综合结论生成</li>
                  </ol>
                  <figcaption className="home-tri__cap">
                    <span className="home-tri__cap-note">流程示意 · 非实时结果</span>
                  </figcaption>
                </figure>
              </div>
            </div>
          </div>
        </section>

        {/* ── 三张任务卡 ───────────────────────────────────────── */}
        <section className="home-tasks" id="tasks" aria-label="任务入口">
          <div className="wrap">
            <ul className="home-tasks__grid">
              {TASK_CARDS.map((card) => (
                <li key={card.to}>
                  <Link className="home-task" to={card.to}>
                    <span className="home-task__head">
                      <card.icon size={18} strokeWidth={1.75} aria-hidden="true" />
                      <span className="home-task__title">{card.title}</span>
                    </span>
                    <span className="home-task__body">{card.body}</span>
                    <span className="home-task__go" aria-hidden="true">
                      <ArrowRight size={15} strokeWidth={2} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── 01 输入：一张图，八类概率 ────────────────────────── */}
        <section className="home-chapter home-input" id="input" aria-labelledby="home-input-title">
          <div className="wrap">
            <div className="home-input__plate">
              <img
                className="home-input__img"
                src="/fundus-demo.jpg"
                alt="品牌渲染：眼底影像示意，非真实患者"
                loading="lazy"
              />
              <span className="home-input__scrim" aria-hidden="true" />
              <div className="home-input__caption">
                <span className="home-input__kicker num">01 · 输入</span>
                <h2 className="home-input__title" id="home-input-title">
                  输入只有一张图，输出八类概率
                </h2>
                <p className="home-input__body">
                  模型只读这一张图。清晰度、对比度与视野完整性先过质量门，
                  达标才给出判读；不达标就拒识。
                </p>
                <span className="home-input__note num">示意 · 非真实患者影像</span>
              </div>
            </div>
          </div>
        </section>

        {/* ── 02 模型读的是这些结构 ───────────────────────────── */}
        <section className="home-chapter" id="specimen" aria-labelledby="home-specimen-title">
          <div className="wrap">
            <header className="home-chapter__head">
              <span className="home-chapter__code num">02</span>
              <div>
                <h2 className="home-chapter__title" id="home-specimen-title">
                  模型读的是这些结构
                </h2>
                <p className="home-chapter__note">
                  血管弓、黄斑、视盘——判读依据都摆在你眼前 · 示例影像，非真实患者
                </p>
              </div>
            </header>

            <p className="home-chapter__lead">
              影像判读由 EfficientNet-B4 完成，输入一张眼底照片，输出八类眼底改变的概率。
              模型逐项看的东西不神秘：血管的走行、黄斑的渗出、视盘的边界。
            </p>

            <ul className="home-specimen">
              {SPECIMEN_DETAILS.map((item, index) => (
                <li key={item.src}>
                  <button
                    type="button"
                    className="home-specimen__open"
                    onClick={() => setSpecimenOpen(index)}
                    aria-haspopup="dialog"
                    aria-label={`放大查看${item.title}局部`}
                  >
                    <img src={item.src} alt={item.alt} loading="lazy" />
                    <span
                      className="home-specimen__mark"
                      style={{ "--x": `${item.mark.x}%`, "--y": `${item.mark.y}%` } as CSSProperties}
                      aria-hidden="true"
                    >
                      <i />
                    </span>
                    <span className="home-specimen__reading" aria-hidden="true">
                      <span className="home-specimen__reading-code num">{item.markLabel}</span>
                      <span className="home-specimen__reading-text">{item.reading}</span>
                    </span>
                    <span className="home-specimen__zoom" aria-hidden="true">
                      <Maximize2 size={14} strokeWidth={1.8} />
                    </span>
                  </button>
                  <p className="home-specimen__cap">
                    <span className="home-specimen__title">{item.title}</span>
                    <span className="home-specimen__note">{item.note}</span>
                  </p>
                </li>
              ))}
            </ul>

            <p className="home-specimen__hint num">悬停显示读片标注 · 点击查看原尺寸</p>
          </div>
        </section>

        {/* ── 03 怎么用 ───────────────────────────────────────── */}
        <section className="home-chapter" id="how" aria-labelledby="home-how-title">
          <div className="wrap">
            <header className="home-chapter__head">
              <span className="home-chapter__code num">03</span>
              <div>
                <h2 className="home-chapter__title" id="home-how-title">
                  怎么用
                </h2>
                <p className="home-chapter__note">从一张照片，到一条可以复核的记录</p>
              </div>
            </header>

            <div className="home-how">
              <div className="home-how__classes">
                <div className="home-how__classes-head">
                  <span className="num">八类覆盖</span>
                  <span className="num">08 CLASSES</span>
                </div>
                <ul className="home-classes">
                  {CLASS_ROWS.map((item, index) => (
                    <li className={"home-classes__row" + (index === 0 ? " is-top" : "")} key={item.code}>
                      <span className="home-classes__code num">{item.code}</span>
                      <span className="home-classes__name">{item.name}</span>
                      <span className="home-classes__rate num">{SPECIMEN_RATE[item.code]}</span>
                    </li>
                  ))}
                </ul>
                <p className="home-how__note">
                  示例概率，非真实患者。其余改变不会被硬塞进这八类里——记录上会写「其他」，
                  并如实标记为需要人工判读。
                </p>
              </div>

              <ol className="home-steps">
                {STEPS.map((step, index) => (
                  <li className="home-steps__item" key={step.title}>
                    <span className="home-steps__index num" aria-hidden="true">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div className="home-steps__main">
                      <h3 className="home-steps__title">{step.title}</h3>
                      <p className="home-steps__body">{step.body}</p>
                    </div>
                    <span className="home-steps__readout num">{step.readout}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* ── 04 判读记录 ─────────────────────────────────────── */}
        <section className="home-chapter" id="record" aria-labelledby="home-record-title">
          <div className="wrap">
            <div className="home-record">
              <div className="home-record__intro">
                <header className="home-chapter__head home-chapter__head--tight">
                  <span className="home-chapter__code num">04</span>
                  <div>
                    <h2 className="home-chapter__title" id="home-record-title">
                      你能看到什么结果
                    </h2>
                    <p className="home-chapter__note">一条可以逐项核对的判读记录</p>
                  </div>
                </header>
                <p className="home-chapter__lead">
                  判读结束不是一张只有结论的图：八类概率、质量门结果、复核状态与模型版本
                  都写在同一张记录纸上，条条可以核对。
                </p>
                <div className="home-record__actions">
                  <Button onClick={() => setRecordPreviewOpen(true)}>
                    查看完整示例记录
                    <ArrowUpRight size={15} strokeWidth={2} aria-hidden="true" />
                  </Button>
                  <span className="home-record__note num">示例 · 非真实患者 · 不构成诊断结论</span>
                </div>
              </div>

              <div className="home-record__frame">
                <div className="home-record__bar">
                  <span className="num">记录纸 · RECORD SHEET</span>
                  <span className="num">示例 · 非真实患者</span>
                </div>
                <div className="home-record__viewport" aria-hidden="true">
                  <RecordSheet result={SPECIMEN} recordId="IRIS-2026-1106-0042" specimen tone="paper" />
                </div>
                <span className="home-record__fade" aria-hidden="true" />
                <div className="home-record__foot">
                  <span className="num">… 下方还有建议、复核提示与免责</span>
                  <button
                    type="button"
                    className="home-record__more"
                    onClick={() => setRecordPreviewOpen(true)}
                  >
                    展开完整记录
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── 05 Agent ────────────────────────────────────────── */}
        <section className="home-chapter" id="agent" aria-labelledby="home-agent-title">
          <div className="wrap">
            <div className="home-agent">
              <div>
                <header className="home-chapter__head home-chapter__head--tight">
                  <span className="home-chapter__code num">05</span>
                  <div>
                    <h2 className="home-chapter__title" id="home-agent-title">
                      判读之外，还有一个可以追问的对象
                    </h2>
                    <p className="home-chapter__note">诊断 Agent · 循证问答与工具回执</p>
                  </div>
                </header>
                <p className="home-chapter__lead">
                  诊断 Agent 把一次判读延伸成一段对话：先问症状，再读影像，需要时检索知识库。
                  每一次工具调用都摆在明面上——你可以顺着答案继续问「为什么」。
                </p>
                <ol className="home-agent__points">
                  {AGENT_POINTS.map((item, index) => (
                    <li key={item.title}>
                      <span className="home-agent__code num" aria-hidden="true">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <h3 className="home-agent__title">{item.title}</h3>
                      <p className="home-agent__body">{item.body}</p>
                    </li>
                  ))}
                </ol>
                <Button onClick={() => navigate("/agent")}>
                  打开诊断 Agent
                  <ArrowRight size={15} strokeWidth={2} aria-hidden="true" />
                </Button>
              </div>

              {/* 只示意结构：没有真实会话时，不摆带结论的回答。 */}
              <div className="home-agent__mock" role="img" aria-label="示意对话：提问、工具回执与结构化回答">
                <span className="home-agent__mock-tag num">示意 · 非实时结果</span>
                <div className="home-agent__msg home-agent__msg--user">
                  糖尿病视网膜病变的随访间隔一般怎么定？
                </div>
                <div className="home-agent__msg home-agent__msg--agent">
                  <span className="home-agent__lines" aria-hidden="true">
                    <span />
                    <span />
                    <span className="is-short" />
                  </span>
                  <div className="home-agent__tools">
                    <span className="home-agent__tool num">影像分析 · 已回执</span>
                    <span className="home-agent__tool num">知识库检索 · 已回执</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── 科研资讯：真实公开列表，最多三条 ─────────────────── */}
        <section className="home-news" id="news" aria-labelledby="home-news-title">
          <div className="wrap">
            <div className="home-news__head">
              <h2 className="home-section-title" id="home-news-title">
                <BookOpen size={18} strokeWidth={1.75} aria-hidden="true" />
                科研资讯
              </h2>
              <Link className="home-news__more" to="/news">
                查看更多
                <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
              </Link>
            </div>

            {newsQuery.isPending ? (
              <div className="home-news__skeleton" role="status" aria-live="polite">
                <span className="sr-only">加载中…</span>
                {Array.from({ length: NEWS_PAGE_SIZE }, (_, index) => (
                  <div className="home-news__plate" key={index} aria-hidden="true">
                    <span className="home-news__bar" />
                    <span className="home-news__bar is-short" />
                  </div>
                ))}
              </div>
            ) : newsFault && newsRecords.length === 0 ? (
              <IrisSectionError
                severity={newsSeverity}
                title="资讯没能读出来"
                detail={newsFault.text}
                actionLabel="重试"
                onAction={() => void newsQuery.refetch()}
              />
            ) : newsRecords.length === 0 ? (
              <p className="home-news__empty">
                资讯库里还没有条目。编辑部发布之后，这里会按发布时间排好队。
              </p>
            ) : (
              <ul className="home-news__list">
                {newsRecords.slice(0, NEWS_PAGE_SIZE).map((item) => {
                  const { date } = item.publishTime ? newsDate(item.publishTime) : { date: "" }
                  const excerpt =
                    newsOpening(item.content, 72) || newsExcerpt(item.content, item.summary, 72)
                  return (
                    <li key={item.id}>
                      <Link className="home-news__item" to={`/news/${item.id}`}>
                        {date ? <span className="home-news__date num">{date}</span> : null}
                        <span className="home-news__title">{item.title || "未命名文章"}</span>
                        {excerpt ? <span className="home-news__excerpt">{excerpt}</span> : null}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
            {newsFault && newsRecords.length > 0 ? (
              <IrisRefreshNotice detail={newsFault.text} onRetry={() => void newsQuery.refetch()} />
            ) : null}
          </div>
        </section>

        {/* ── 信任条 ───────────────────────────────────────────── */}
        <section className="home-trust" id="trust" aria-label="信任条">
          <div className="wrap">
            <ul className="home-trust__grid">
              {TRUST_ITEMS.map((item) => (
                <li className="home-trust__item" key={item.title}>
                  <item.icon size={18} strokeWidth={1.75} aria-hidden="true" />
                  <span className="home-trust__title">{item.title}</span>
                  <span className="home-trust__body">{item.body}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── 判读边界 · 示例 · 复核说明（原长滚动章节压缩后的全部内容）── */}
        <section className="home-bounds" id="bounds" aria-labelledby="home-bounds-title">
          <div className="wrap home-bounds__grid">
            <div className="home-bounds__intro">
              <h2 className="home-section-title" id="home-bounds-title">
                当 AI 说不确定，界面要说出口
              </h2>
              <p className="home-bounds__lead">
                辅助判读不是诊断。以下四条写进每一次输出，不接受例外。
              </p>
              <div className="home-bounds__actions">
                <Button onClick={() => setRecordPreviewOpen(true)}>
                  查看示例记录
                  <ArrowUpRight size={15} strokeWidth={2} aria-hidden="true" />
                </Button>
                <span className="home-bounds__note num">示例 · 非真实患者 · 不构成诊断结论</span>
              </div>
              <p className="home-bounds__review">
                复核说明：任务完成不等于医生批准。复核状态与复核结论分开记录，
                复核完成前这条记录不构成诊断。
              </p>
            </div>

            <ol className="home-bounds__list">
              {BOUNDS.map((item) => (
                <li className="home-bounds__item" key={item.code}>
                  <span className="home-bounds__code num">{item.code}</span>
                  <span className="home-bounds__name">{item.title}</span>
                  <span className="home-bounds__body">{item.body}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── 06 开始判读 ─────────────────────────────────────── */}
        <section className="home-start" id="start" aria-labelledby="home-start-title">
          <div className="wrap home-start__inner">
            <span className="home-start__kicker num">06 · 开始</span>
            <h2 className="home-start__title" id="home-start-title">
              先读一张片子试试
            </h2>
            <p className="home-start__lead">
              不需要说明书——上传、过质量门、读记录，三步之内就能看见判断依据。
            </p>
            <div className="home-start__cta">
              <Button
                variant="filled"
                onClick={() => navigate("/diagnosis")}
                icon={<ArrowRight size={16} strokeWidth={2} aria-hidden="true" />}
              >
                开始判读
              </Button>
              <Button onClick={() => navigate("/agent")}>了解诊断 Agent</Button>
            </div>
            <span className="home-start__note num">
              只接受眼底相机拍摄的彩色眼底照片 · 单张{UPLOAD_LIMIT_HINT}
            </span>
          </div>
        </section>
      </main>

      <BrandFooter sections={HOME_SECTIONS} />

      {/* 完整示例记录弹层：Base UI Dialog 管焦点与滚动锁；纸面原语不随主题翻转。 */}
      <Dialog
        open={recordPreviewOpen}
        title="示例判读记录 · 非真实患者"
        onClose={() => setRecordPreviewOpen(false)}
        className="landing-record__modal is-brand-page"
      >
        <header className="landing-record__modal-head">
          <span className="overline">示例记录 · SPECIMEN</span>
          <button
            type="button"
            className="landing-record__modal-close"
            aria-label="关闭示例记录"
            onClick={() => setRecordPreviewOpen(false)}
          >
            <X size={15} strokeWidth={2} aria-hidden="true" />
          </button>
        </header>
        <div className="landing-record__modal-body">
          <RecordSheet
            result={SPECIMEN}
            recordId="IRIS-2026-1106-0042"
            specimen
            tone="paper"
          />
        </div>
      </Dialog>

      {/* 样本局部灯箱：焦点、Esc 与滚动锁由 Base UI Dialog 负责；退场期间保留上一帧内容避免白框闪塌。 */}
      <Dialog
        open={specimenOpen !== null}
        title={activeSpecimen !== null ? SPECIMEN_DETAILS[activeSpecimen].title : "样本局部"}
        onClose={() => {
          setSpecimenDir(0)
          setSpecimenOpen(null)
        }}
        className="home-lightbox is-brand-page"
      >
        {activeSpecimen !== null ? (
          <div className="home-lightbox__frame">
            <header className="home-lightbox__head">
              <span className="home-lightbox__index num">
                {String(activeSpecimen + 1).padStart(2, "0")} /{" "}
                {String(SPECIMEN_DETAILS.length).padStart(2, "0")}
              </span>
              <h3 className="home-lightbox__title">{SPECIMEN_DETAILS[activeSpecimen].title}</h3>
              <button
                type="button"
                className="home-lightbox__close"
                onClick={() => {
                  setSpecimenDir(0)
                  setSpecimenOpen(null)
                }}
                aria-label="关闭大图"
              >
                <X size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </header>
            <div className="home-lightbox__stage">
              <img
                key={activeSpecimen}
                className="home-lightbox__img"
                data-dir={specimenDir === 0 ? undefined : specimenDir > 0 ? "next" : "prev"}
                src={SPECIMEN_DETAILS[activeSpecimen].src}
                alt={SPECIMEN_DETAILS[activeSpecimen].alt}
              />
            </div>
            <footer className="home-lightbox__foot">
              <p key={activeSpecimen} className="home-lightbox__reading iris-content-in">
                {SPECIMEN_DETAILS[activeSpecimen].reading}
              </p>
              <div className="home-lightbox__nav">
                <button
                  type="button"
                  className="home-lightbox__step"
                  onClick={() => {
                    setSpecimenDir(-1)
                    setSpecimenOpen((cur) =>
                      cur === null
                        ? cur
                        : (cur - 1 + SPECIMEN_DETAILS.length) % SPECIMEN_DETAILS.length,
                    )
                  }}
                  aria-label="上一张"
                >
                  <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="home-lightbox__step"
                  onClick={() => {
                    setSpecimenDir(1)
                    setSpecimenOpen((cur) =>
                      cur === null ? cur : (cur + 1) % SPECIMEN_DETAILS.length,
                    )
                  }}
                  aria-label="下一张"
                >
                  <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
              <span className="home-lightbox__note num">示例影像 · 非真实患者</span>
            </footer>
          </div>
        ) : null}
      </Dialog>
    </div>
  )
}
