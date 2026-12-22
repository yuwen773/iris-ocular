import "@/styles/diagnosis.css"
import { Button, Toolbar } from "glisse"
import { Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { ApiError, cancelDiagnosis, runDiagnosis, type DiagnosisResult } from "@/lib/api"
import {
  CLASSES,
  abstainReasonLabel,
  canonicalClassName,
  classCode,
  confidenceBand,
  confidencePercent,
  probabilityReading,
  qualityIssuesLabel,
  recordNo,
  type Risk,
} from "@/lib/domain"
import { useSession } from "@/lib/session"
import { newId } from "@/lib/id"
import { rememberPendingUpload, takePendingUpload } from "@/lib/pendingUpload"
import {
  ACCEPTED_IMAGE_TYPES,
  UPLOAD_LIMIT_HINT,
  exceedsUploadLimit,
  uploadLimitError,
} from "@/lib/uploadLimits"
import { FaultNote } from "@/components/fault"
import { faultFromError, infoFault, validationFault, type Fault } from "@/lib/faults"
import { DisclaimerBar } from "@/components/DisclaimerBar"
import { SegmentedKeyboard } from "@/components/ui/segmented"

type Stage = "empty" | "ready" | "running" | "done" | "error"
type Segment = "summary" | "task"

/**
 * 单张影像上限 = 服务端真实上限（`FileManager.validPicture`），
 * 口径集中在 `@/lib/uploadLimits`，不在页面里写字面量。
 */
const ACCEPTED = ACCEPTED_IMAGE_TYPES

/** 观片缩放档位。1 = 完整适应视口（默认），再往上是滚动查看。 */
const ZOOM_STEPS = [1, 1.5, 2, 3, 4]

function validate(file: File): string | null {
  if (!ACCEPTED.includes(file.type as (typeof ACCEPTED)[number]))
    return "只接受 JPG 与 PNG 格式的影像"
  if (exceedsUploadLimit(file.size)) return uploadLimitError("影像")
  return null
}

/** 秒表读数：分:秒。等待时长是真实耗时，不是进度。 */
function clock(seconds: number) {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds - m * 60)
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

/**
 * 结果的四种结局。区分是硬要求：拒识、待复核、有效分类、失败不能混成一句「完成」。
 * 全部来自响应字段，不从界面推断。
 */
type Outcome = { key: "classified" | "rejected" | "review"; label: string; risk: Risk }

function outcomeOf(result: DiagnosisResult): Outcome {
  if (result.aiRejected) return { key: "rejected", label: "模型未给出结论", risk: "attention" }
  if (result.requiresReview) return { key: "review", label: "需要人工复核", risk: "attention" }
  return { key: "classified", label: "已给出分类", risk: "normal" }
}

export function DiagnosisPage() {
  const { status } = useSession()
  const navigate = useNavigate()

  // 未登录上传被送去登录页时暂存的影像；回来时一次取出，不留在本机。
  const [restored] = useState(() => takePendingUpload())
  const [file, setFile] = useState<File | null>(restored)
  const [preview, setPreview] = useState<string | null>(() =>
    restored ? URL.createObjectURL(restored) : null,
  )
  const previewRef = useRef<string | null>(preview)
  const [stage, setStage] = useState<Stage>(restored ? "ready" : "empty")
  // 故障只有一份：要么是这张图没通过检查（贴影像区），要么是这次判读没成（给重试）。
  const [fault, setFault] = useState<Fault | null>(() =>
    restored ? infoFault("已为你保留上次选择的影像，继续判读即可") : null,
  )
  const [faultScope, setFaultScope] = useState<"slot" | "run">("slot")
  const [needsLogin, setNeedsLogin] = useState(false)
  const [result, setResult] = useState<DiagnosisResult | null>(null)
  const [dragging, setDragging] = useState(false)
  // 真实等待秒数：只用于显示已经等了多久，不做进度条。
  const [elapsed, setElapsed] = useState(0)

  // 右侧两个分段：判读摘要 / 任务信息（母版 P01）。
  const [segment, setSegment] = useState<Segment>("summary")
  // 观片：默认完整适应视口；放大后靠滚动查看。
  const [zoom, setZoom] = useState(1)
  const [fullscreen, setFullscreen] = useState(false)
  const [panning, setPanning] = useState(false)
  const panRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const fullscreenRef = useRef<HTMLDivElement | null>(null)
  const fullscreenSupported =
    typeof document !== "undefined" && Boolean(document.fullscreenEnabled)

  const inputRef = useRef<HTMLInputElement | null>(null)
  const startedAt = useRef<number>(0)
  // 本次判读的代号。每次真正发起判读就换号，回来时先核对号对不对得上：
  // 对不上说明这次结果已经被换图或重置取代了，直接丢掉，绝不落到新的影像上。
  const runId = useRef(0)
  // 交给服务端的运行标识：只有它能被 `/diagnosis/cancel/{runId}` 真正取消。
  const serverRunId = useRef<string | null>(null)
  // 等待中的连接。取消时断开它——断开只终止「等」，停不停服务端由 runId 决定。
  const abortRef = useRef<AbortController | null>(null)

  // 本地预览的 object URL 在换图/重置时手动释放；卸载时兜底清理一次。
  useEffect(() => {
    return () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    }
  }, [])

  // 等待计时：只显示真实等待时长，不做进度假动作。
  useEffect(() => {
    if (stage !== "running") return
    const tick = () => setElapsed((Date.now() - startedAt.current) / 1000)
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [stage])

  // 全屏状态跟着浏览器走（Esc 退出时也要把按钮图标换回来）。
  useEffect(() => {
    if (!fullscreenSupported) return
    const onChange = () => setFullscreen(document.fullscreenElement === fullscreenRef.current)
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [fullscreenSupported])

  function accept(next: File | null) {
    if (!next) return
    // 判读进行中不换图。在途请求的结论属于旧影像，落到新影像上就是张冠李戴。
    if (stage === "running") {
      setFault(infoFault("判读进行中，请等这次结果出来再换图"))
      setFaultScope("slot")
      return
    }
    const problem = validate(next)
    if (problem) {
      // 换图失败时旧图还在：说清楚「仍在用上一张」，否则「已就绪」会被读成新图已就绪。
      setFault(
        validationFault(file ? `${problem}；仍保留上一张影像` : problem),
      )
      setFaultScope("slot")
      setNeedsLogin(false)
      return
    }
    setFault(null)
    setNeedsLogin(false)
    setResult(null)
    setZoom(1)
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    const url = URL.createObjectURL(next)
    previewRef.current = url
    setPreview(url)
    setFile(next)
    setStage("ready")
  }

  async function diagnose() {
    if (!file) return
    const id = ++runId.current
    // 每次判读换一个运行标识：取消要能指名道姓地停下「这一次」。
    const run = newId()
    serverRunId.current = run
    const controller = new AbortController()
    abortRef.current = controller
    setStage("running")
    setFault(null)
    setNeedsLogin(false)
    setResult(null)
    setElapsed(0)
    startedAt.current = Date.now()

    try {
      const value = await runDiagnosis(file, { runId: run, signal: controller.signal })
      // 号对不上：这次判读期间用户换了图或点了重置，结果已经没有归属，丢掉。
      if (runId.current !== id) return
      serverRunId.current = null
      setResult(value)
      setStage("done")
    } catch (cause) {
      // 用户自己点了取消：代号已经换过，这里什么都不用说，页面已经是「已就绪」。
      if (runId.current !== id) return
      serverRunId.current = null
      // 服务端判定这次运行已被取消：按「按你的要求停下了」处理，不当失败提示。
      if (cause instanceof ApiError && cause.code === 40013) {
        setStage(file ? "ready" : "empty")
        setFaultScope("run")
        setFault(infoFault("这次判读已取消，没有留下记录；影像还在本机，可以重新开始"))
        return
      }
      setStage("error")
      setFaultScope("run")
      const loginRequired = cause instanceof ApiError && cause.code === 40100
      setNeedsLogin(loginRequired)
      // 路由层马上会送去登录页；先把影像暂存，回来还能接着判读。
      if (loginRequired) rememberPendingUpload(file)
      setFault(
        faultFromError(cause, {
          intent: "load",
          action: { label: "重试", run: () => void diagnose() },
        }),
      )
    } finally {
      if (abortRef.current === controller) abortRef.current = null
    }
  }

  /** 换一张影像：没有归档的结果会随视图一起消失，先问一句；已归档的不用拦。 */
  function restart() {
    if (result && !result.id) {
      if (!window.confirm("这次结果没有归档，换图后就不在了。确定换一张吗？")) return
    }
    reset()
  }

  function reset() {
    // 作废在途请求：结果回来时已经没有对应的影像了。
    runId.current += 1
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    previewRef.current = null
    setPreview(null)
    setFile(null)
    setResult(null)
    setStage("empty")
    setFault(null)
    setNeedsLogin(false)
    setElapsed(0)
    setZoom(1)
    if (inputRef.current) inputRef.current.value = ""
  }

  /**
   * 取消本次判读：作废在途请求，但**保留影像**，回到「已就绪」。
   * 与 reset 的区别在于它只撤销这一次动作，不替用户清空已经选好的图。
   *
   * <p>取消要真的取消，不能只放弃等待：把运行标识发给服务端，由它决定这次判读
   * 算不算数。回执说「已经结束」时如实告诉用户结果已归档——这时候再说「已取消」
   * 就是骗人。
   */
  function cancelRun() {
    const run = serverRunId.current
    serverRunId.current = null
    runId.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    setElapsed(0)
    setResult(null)
    setStage(file ? "ready" : "empty")
    setFault(infoFault("已取消这次判读；影像还在本机，可以重新开始"))
    setFaultScope("run")
    if (!run) return

    void cancelDiagnosis(run)
      .then((receipt) => {
        if (receipt.outcome === "CANCELLED") return
        if (receipt.outcome === "ALREADY_FINISHED") {
          setFault(
            infoFault(
              "这次判读在你点取消之前已经完成，结果已归档——可以在「判读记录」里查看",
            ),
          )
          return
        }
        setFault(
          infoFault("服务端没有这次判读的运行记录，结果可能已经生成；请到「判读记录」确认"),
        )
      })
      .catch(() => {
        setFault(
          infoFault("取消请求没有送达服务端，这次判读可能仍在进行；请到「判读记录」确认"),
        )
      })
  }

  /** 观片缩放：只在档位里上下走，不做自由缩放（免得出现画不出来的中间态）。 */
  function stepZoom(delta: number) {
    setZoom((current) => {
      const index = ZOOM_STEPS.indexOf(current)
      const next = Math.min(ZOOM_STEPS.length - 1, Math.max(0, (index < 0 ? 0 : index) + delta))
      return ZOOM_STEPS[next]
    })
  }

  async function toggleFullscreen() {
    const node = fullscreenRef.current
    if (!node) return
    try {
      if (document.fullscreenElement === node) await document.exitFullscreen()
      else await node.requestFullscreen()
    } catch {
      setFaultScope("slot")
      setFault(infoFault("当前无法切换全屏"))
    }
  }

  /** 放大后支持 1:1 拖拽平移观片（直接跟手、随时可打断）。 */
  function onStagePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (zoom <= 1 || event.button !== 0) return
    const el = stageRef.current
    if (!el) return
    panRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    }
    setPanning(true)
    try {
      el.setPointerCapture(event.pointerId)
    } catch {
      /* 某些环境不支持指针捕获 */
    }
  }

  function onStagePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const pan = panRef.current
    const el = stageRef.current
    if (!pan || !el) return
    el.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX)
    el.scrollTop = pan.scrollTop - (event.clientY - pan.startY)
  }

  function onStagePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (!panRef.current) return
    panRef.current = null
    setPanning(false)
    try {
      stageRef.current?.releasePointerCapture(event.pointerId)
    } catch {
      /* 同上 */
    }
  }

  // 未登录时撞上 40100：路由层会送人去登录页，这里只把话说清楚。
  const showLoginHint = needsLogin && status === "anon"
  const sizeMB = file ? (file.size / 1048576).toFixed(1) : null
  const busy = stage === "running"
  const panelKey = segment === "task" ? "task" : result ? `result-${result.id ?? "done"}` : busy ? "running" : file ? "ready" : "empty"

  return (
    <div className="is-field is-brand-page">

      <main id="main-content" tabIndex={-1} className="wrap dx">
        {/* ── 顶部任务条：当前影像 + 替换 / 开始 / 取消 ─────────── */}
        <section className="dx-bar" aria-label="当前影像任务">
          <div className="dx-bar__main">
            <h1 className="dx-bar__title">当前影像任务</h1>
            {file ? (
              <span className="dx-bar__file">
                {preview ? (
                  <img className="dx-bar__thumb" src={preview} alt="" aria-hidden="true" />
                ) : null}
                <span className="dx-bar__name">{file.name}</span>
                <span className="dx-bar__meta num">
                  眼底影像 · {file.type === "image/png" ? "PNG" : "JPEG"} · {sizeMB} MB
                </span>
              </span>
            ) : (
              <span className="dx-bar__meta">
                还没有选择影像 · JPG / PNG · {UPLOAD_LIMIT_HINT} · 单眼彩色眼底照
              </span>
            )}
          </div>

          <div className="dx-bar__actions">
            {busy ? (
              <Button onClick={cancelRun}>取消判读</Button>
            ) : result ? (
              // 已经有结果还保留「开始判读」，等于默许对同一张图再跑一次、多出一条记录。
              // 下一步要么看报告，要么换图；重跑只在失败态出现（那就是「重试」）。
              <Button variant="filled" onClick={restart}>
                换一张影像
              </Button>
            ) : (
              <>
                <Button onClick={() => inputRef.current?.click()} disabled={busy}>
                  {file ? "替换影像" : "选择影像"}
                </Button>
                <Button variant="filled" onClick={() => void diagnose()} disabled={!file || busy}>
                  开始判读
                </Button>
              </>
            )}
          </div>
        </section>

        <div className="dx__body">
          {/* ── 左：深色观片框 ─────────────────────────────────── */}
          <section className="dx-viewer" aria-label="影像">
            {/* 键盘与读屏只走可见的拖拽区：隐藏输入不占 Tab 位，也不重复播报。 */}
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              disabled={busy}
              onChange={(event) => accept(event.target.files?.[0] ?? null)}
            />

            {preview ? (
              <div className="dx-viewer__fullscreen" ref={fullscreenRef}>
                <div className="dx-viewer__frame">
                  <div
                    role="region"
                    className="dx-viewer__stage"
                    ref={stageRef}
                    data-busy={busy ? "true" : "false"}
                    data-zoomed={zoom > 1 ? "true" : "false"}
                    data-panning={panning ? "true" : "false"}
                    tabIndex={0}
                    aria-label="影像预览，放大后可拖拽或滚动查看"
                    onPointerDown={onStagePointerDown}
                    onPointerMove={onStagePointerMove}
                    onPointerUp={onStagePointerUp}
                    onPointerCancel={onStagePointerUp}
                  >
                    {/* 原图保持原色：不加滤镜、不压暗，等待提示与缩放读数单独成层不随画布滚走。 */}
                    <img
                      className="dx-viewer__img"
                      src={preview}
                      alt="待判读的眼底照片"
                      draggable={false}
                      // 放大后必须同时放开 max-width / max-height，否则 100% 的上限
                      // 会把图卡回容器宽度（窄屏上尤其明显），滚动查看就没了。
                      style={
                        zoom > 1
                          ? { width: `${zoom * 100}%`, maxWidth: "none", maxHeight: "none" }
                          : undefined
                      }
                    />
                  </div>
                  {zoom > 1 ? (
                    <span className="dx-viewer__zoom num" aria-live="polite">
                      {Math.round(zoom * 100)}%
                    </span>
                  ) : null}
                  {busy ? (
                    <span className="dx-viewer__waiting num">
                      <span role="status">
                        <span className="dx-viewer__dot" aria-hidden="true" />
                        正在判读
                      </span>
                      <span aria-hidden="true"> · 已等待 {clock(elapsed)}</span>
                    </span>
                  ) : null}
                </div>

                <Toolbar
                  className="dx-viewer__tools"
                  aria-label="观片工具"
                  items={[
                    [
                      {
                        label: "缩小",
                        icon: <ZoomOut size={18} strokeWidth={1.75} aria-hidden="true" />,
                        onSelect: () => stepZoom(-1),
                        disabled: zoom <= ZOOM_STEPS[0],
                      },
                      {
                        label: "放大",
                        icon: <ZoomIn size={18} strokeWidth={1.75} aria-hidden="true" />,
                        onSelect: () => stepZoom(1),
                        disabled: zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1],
                      },
                      {
                        label: "重置",
                        icon: <RotateCcw size={18} strokeWidth={1.75} aria-hidden="true" />,
                        onSelect: () => setZoom(1),
                        disabled: zoom === 1,
                      },
                      // 全屏只在浏览器真的支持时才出现，不给一个点了没反应按钮。
                      ...(fullscreenSupported
                        ? [
                            {
                              label: fullscreen ? "退出全屏" : "全屏",
                              icon: fullscreen ? (
                                <Minimize2 size={18} strokeWidth={1.75} aria-hidden="true" />
                              ) : (
                                <Maximize2 size={18} strokeWidth={1.75} aria-hidden="true" />
                              ),
                              onSelect: () => void toggleFullscreen(),
                            },
                          ]
                        : []),
                    ],
                  ]}
                />
              </div>
            ) : (
              <button
                type="button"
                className="dx__drop"
                data-drag={dragging}
                onClick={() => inputRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragging(false)
                  accept(event.dataTransfer.files?.[0] ?? null)
                }}
                aria-label="选择或拖入眼底照片"
              >
                <img
                  className="dx__specimen"
                  src="/fundus-demo.jpg"
                  alt="示例眼底照片：视盘、血管弓与黄斑区"
                />
                <span className="dx__drop-copy">
                  <span className="dx__drop-title">
                    {dragging ? "松手，放入影像" : "点击或拖入影像"}
                  </span>
                  <span className="dx__drop-hint">JPG · PNG · {UPLOAD_LIMIT_HINT}</span>
                  <span className="dx__drop-note">示例影像 · 非真实患者</span>
                </span>
              </button>
            )}
          </section>

          {/* ── 右：判读摘要 / 任务信息 ─────────────────────────── */}
          <aside className="dx__panel">
            {/* 故障贴着动作放：说清「刚才那一下为什么没成」，而不是排在八类清单后面。 */}
            {showLoginHint ? (
              <div className="dx__fault">
                <FaultNote
                  fault={{
                    severity: "attention",
                    kind: "auth",
                    tag: "AUTH",
                    title: "判读需要登录",
                    detail: "登录后这张影像的判读结果会归档到你的账号下。",
                    code: 40100,
                  }}
                  action={{
                    label: "去登录",
                    run: () => navigate("/login?redirect=/diagnosis"),
                  }}
                />
              </div>
            ) : fault ? (
              <div className="dx__fault" data-scope={faultScope}>
                <FaultNote fault={fault} variant={faultScope === "run" ? "block" : "field"} />
              </div>
            ) : null}

            <SegmentedKeyboard
              className="dx__segments"
              aria-label="判读面板"
              size="lg"
              value={segment}
              onValueChange={(value) => setSegment(value === "task" ? "task" : "summary")}
              items={[
                { value: "summary", label: "判读摘要" },
                { value: "task", label: "任务信息" },
              ]}
            />

            <div key={panelKey} className="dx__panel-body iris-content-in">
              {segment === "task" ? (
                <TaskInfo file={file} />
              ) : result ? (
                <ResultSummary
                  result={result}
                  onReset={restart}
                  onRetry={() => void diagnose()}
                />
              ) : busy ? (
                <RunningPanel elapsed={elapsed} file={file} />
              ) : (
                <UploadPanel file={file} onPick={() => inputRef.current?.click()} />
              )}
            </div>
          </aside>
        </div>
      </main>

      <DisclaimerBar />
    </div>
  )
}

/* ── 阶段一：还没有结果 ─────────────────────────────── */

function UploadPanel(props: { file: File | null; onPick: () => void }) {
  const { file, onPick } = props
  return (
    <>
      <h2 className="dx__panel-title">{file ? "影像已就绪" : "先选一张影像"}</h2>
      <p className="dx__panel-text">
        {file
          ? "影像只在本机预览，点「开始判读」时才会上传。判读期间不能换图——结论必须对应同一张影像。"
          : "选图后可以在本机先看清，再决定是否判读。"}
      </p>

      {file ? null : (
        <>
          <div className="dx__actions">
            {/* 空态的主动作是左侧拖拽区，这里只做补充入口。 */}
            <Button onClick={onPick}>或从本机选择…</Button>
          </div>
          <ol className="dx__steps" aria-label="判读流程">
            <li>
              <span className="dx__step-code num">01</span>
              上传影像
            </li>
            <li>
              <span className="dx__step-code num">02</span>
              质量门与判读
            </li>
            <li>
              <span className="dx__step-code num">03</span>
              复核与归档
            </li>
          </ol>
        </>
      )}

      <section className="dx__scope" aria-label="判读范围">
        <h3 className="dx__sub-title">可识别的八类改变</h3>
        <ul className="dx__chips">
          {CLASSES.map((item) => (
            <li className="dx__chip" key={item.code}>
              <span className="dx__chip-code num">{item.code}</span>
              {item.name}
            </li>
          ))}
        </ul>
      </section>

      <p className="dx__fineprint dx__panel-foot">
        质量门不通过会明确写「未给出结论」，不会硬给类别；结果需医生复核，不构成诊断。
      </p>
    </>
  )
}

/* ── 阶段二：真实等待 ─────────────────────────────── */

function RunningPanel(props: { elapsed: number; file: File | null }) {
  return (
    <>
      <h2 className="dx__panel-title">正在判读</h2>
      <p className="dx__panel-text">
        影像已上传。模型需要完成质量门与分类，耗时取决于排队情况。
      </p>
      <dl className="dx__facts">
        <div>
          <dt>已等待</dt>
          <dd className="num">{clock(props.elapsed)}</dd>
        </div>
        {props.file ? (
          <div>
            <dt>本次影像</dt>
            <dd>{props.file.name}</dd>
          </div>
        ) : null}
      </dl>
      <p className="dx__fineprint">
        这里没有进度条：后端不返回判读进度，画出百分比就是编的。质量门不通过时，结果会明确写成「未给出结论」而不是硬给一个类别。取消在顶部任务条上；取消后影像仍留在本机，可以重新开始。
      </p>
    </>
  )
}

/* ── 任务信息：本次影像、上传规则、八类范围、复核与免责 ───── */

function TaskInfo({ file }: { file: File | null }) {
  return (
    <>
      <h2 className="dx__panel-title">任务信息</h2>
      <dl className="dx__facts">
        <div>
          <dt>本次影像</dt>
          <dd>{file ? file.name : "尚未选择"}</dd>
        </div>
        <div>
          <dt>格式与体积</dt>
          <dd>JPG · PNG · {UPLOAD_LIMIT_HINT}</dd>
        </div>
        <div>
          <dt>影像类型</dt>
          <dd>眼底相机拍摄的彩色眼底照片</dd>
        </div>
      </dl>

      <section className="dx__range" aria-label="判读范围">
        <h3 className="dx__sub-title">可识别的八类改变</h3>
        <ul className="dx__range-list">
          {CLASSES.map((item) => (
            <li key={item.code}>
              <span className="dx__range-code">{item.code}</span>
              <span>{item.name}</span>
            </li>
          ))}
        </ul>
        <p className="dx__fineprint">
          无法归入八类的改变会标为「其他」并转人工判读。判读结果不构成诊断，需由医生结合临床判断。
        </p>
      </section>

      <p className="dx__fineprint">
        复核说明：任务完成不等于医生批准。复核状态与复核结论分开记录，复核完成前这条记录不构成诊断。
      </p>
    </>
  )
}

/* ── 阶段三：结果摘要 ─────────────────────────────── */

function ResultSummary(props: {
  result: DiagnosisResult
  onReset: () => void
  onRetry: () => void
}) {
  const { result, onReset, onRetry } = props
  const outcome = outcomeOf(result)
  const band = confidenceBand(result.confidence ?? result.probability)
  // 未标定的 softmax 不是置信度：标题、风险分档与说明都跟着校准状态走。
  const reading = probabilityReading(result)
  const className = canonicalClassName(result.result) ?? result.result ?? null
  const code = className ? classCode(className) : null
  const recordId = result.id
  // 记录 id 只证明「这条判读落库了」；原图是否留存要看影像地址。
  // 后端在对象存储失败时不写 url（它会吞掉异常继续落库），两者必须分开说。
  const imageArchived = Boolean(result.url)

  return (
    <>
      <div className="dx__outcome" data-outcome={outcome.key} data-risk={outcome.risk}>
        <span className="dx__outcome-label">{outcome.label}</span>
        {/* 拒识与待复核是两个独立维度：算法在拒识时同样会置 requiresReview，
            拒识记录也在人工复核队列里。不能因为拒识就把复核要求藏起来。 */}
        {result.requiresReview ? (
          <span className="dx__outcome-note">
            {outcome.key === "review"
              ? "复核完成前不构成诊断"
              : "需要人工复核，复核结论出来前不构成诊断"}
          </span>
        ) : null}
      </div>

      {result.aiRejected ? (
        <>
          <h2 className="dx__panel-title">模型没有给出分类</h2>
          <p className="dx__panel-text">
            {abstainReasonLabel(result.abstainReason) ||
              "影像未达到给出结论的条件（例如质量不足或超出判读范围）。"}
          </p>
        </>
      ) : (
        <>
          <h2 className="dx__panel-title">
            {className ?? "未提供分类"}
            {code ? <span className="dx__class-code">{code}</span> : null}
          </h2>
          <dl className="dx__facts">
            <div>
              <dt>{reading.label}</dt>
              <dd>
                <span className="dx__reading">
                  {confidencePercent(result.confidence ?? result.probability)}
                </span>
                {reading.calibrated ? (
                  <span className="dx__band" data-risk={band.risk}>
                    {band.label}
                  </span>
                ) : null}
                {reading.note ? <span className="dx__band-note">{reading.note}</span> : null}
              </dd>
            </div>
          </dl>
          {result.qualityReasons ? (
            <p className="dx__panel-text">
              质量门说明：{qualityIssuesLabel(result.qualityReasons)}
            </p>
          ) : null}
          <p className="dx__fineprint">
            置信度是模型对这一分类的把握程度，不是患病概率，也不等于确诊。最终判断以人工复核结论为准。
          </p>
        </>
      )}

      <div className="dx__actions">
        {/* 已归档时链接现有白纸报告（/records/:id 渲染 RecordSheet）；样式与 Glisse 44px 胶囊统一。 */}
        {recordId ? (
          <Link className="dx__cta-link" to={`/records/${recordId}`}>
            查看完整报告
          </Link>
        ) : null}
        {recordId ? null : <Button onClick={onRetry}>重新判读</Button>}
        <Button onClick={onReset}>换一张影像</Button>
      </div>

      {recordId ? (
        <p className="dx__fineprint">
          报告编号 {recordNo(recordId)} · 原始影像{imageArchived ? "已随记录归档" : "未保存"}
        </p>
      ) : (
        <p className="dx__fineprint">
          这次结果没有返回记录编号，未归档：离开本页后不会保留。需要留存请重新判读，或到记录页确认是否已有这条记录。
        </p>
      )}

      {/* 有记录但没影像：结论可查、原图不可追溯。这与「未归档」是两件事，
          不能合并成一句，也不能用成功态盖过去。 */}
      {recordId && !imageArchived ? (
        <div className="dx__outcome" data-risk="attention">
          <span className="dx__outcome-label">原始影像未保存</span>
          <span className="dx__outcome-note">
            影像存储失败，记录与结论仍可查看，但原图暂不可追溯。需要留存请重新判读或申请人工复核。
          </span>
        </div>
      ) : null}
    </>
  )
}
