import "@/styles/doctor-review.css"

import { useEffect, useRef, useState } from "react"
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  FileLock2,
  FolderSearch,
  LockKeyhole,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserRoundCheck,
} from "lucide-react"
import { Link } from "react-router-dom"
import { Button, Glass } from "glisse"
import { useQuery } from "@tanstack/react-query"

import { DoctorReviewImage } from "@/components/agent/collaboration/DoctorReviewImage"
import {
  ClinicalClaims,
  ClinicalSource,
} from "@/components/agent/collaboration/ClinicalContent"
import { Dialog } from "@/components/ui/dialog"
import { SegmentedKeyboard } from "@/components/ui/segmented"
import { listUsers } from "@/lib/adminApi"
import { diagnosisTaskApi } from "@/lib/diagnosisTaskApi"
import { imageTaskStatusLabel } from "@/lib/userFeedbackDomain"
import { useSession } from "@/lib/session"
import {
  reviewApi,
  type ReviewDetail,
  type ReviewSummary,
} from "@/lib/reviewApi"

type QueueFilter = "all" | "pending" | "decided"
type Operation = "list" | "open" | "assign" | "APPROVED" | "REJECTED"
type Decision = "APPROVED" | "REJECTED"

/** 每一步失败都说清是哪一步、下一步做什么；不把「读取失败」和「提交没确认」混成一句。 */
const FAILURE_MESSAGES: Record<Operation, string> = {
  list: "复核队列没有加载出来。请确认网络与登录状态后重试；不要沿用旧队列继续决定。",
  open: "这份材料没有打开。它可能已失效，或不再分配给你；请刷新队列后重新打开，不要沿用旧材料。",
  assign: "分配没有获得确认。请核对任务和医生是否仍然有效后重试；不要重复提交。",
  APPROVED:
    "批准没有获得确认。材料可能已失效或被其他人处理；请刷新队列并重新打开，再决定是否重新批准。",
  REJECTED:
    "不通过没有获得确认。材料可能已失效或被其他人处理；请刷新队列并重新打开，再决定是否重新提交。",
}

const BUSY_LABEL: Record<Operation, string> = {
  list: "正在加载复核队列…",
  open: "正在打开冻结材料…",
  assign: "正在提交分配…",
  APPROVED: "正在提交批准决定…",
  REJECTED: "正在提交不通过决定…",
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {}

function statusLabel(status: string) {
  switch (status) {
    case "PENDING":
      return "待决定"
    case "APPROVED":
      return "已批准"
    case "REJECTED":
      return "未通过"
    case "EXPIRED":
      return "已失效"
    default:
      return status || "未记录"
  }
}

function shortId(value: string) {
  if (value.length <= 18) return value
  return `${value.slice(0, 10)}…${value.slice(-5)}`
}

function ReviewMessages({ messages }: { messages: unknown[] }) {
  if (messages.length === 0) {
    return <p className="dr-note">这次冻结材料没有交接消息。</p>
  }

  return (
    <details className="dr-details">
      <summary>已冻结的交接与具体异议</summary>
      <div className="dr-details__body">
        {messages.map((item, index) => {
          const message = object(item)
          const output = object(message.output)
          const result = object(output.result)
          const handoff = object(output.collaboration)
          const objections = Array.isArray(result.objections)
            ? result.objections
            : []
          const outgoing = Array.isArray(handoff.outgoing)
            ? handoff.outgoing
            : []

          return (
            <section key={index} className="dr-message">
              <p className="dr-message__meta num">
                角色 {String(message.role ?? "—")} · 顺序{" "}
                {String(message.sequence ?? "—")} ·{" "}
                {String(message.state ?? "—")}
              </p>
              {typeof handoff.to === "string" ? (
                <p className="dr-message__line">收件人 {handoff.to}</p>
              ) : null}
              {typeof handoff.messageId === "string" ? (
                <p className="dr-message__line num">
                  消息 {shortId(handoff.messageId)}
                </p>
              ) : null}
              {outgoing.map((value, outgoingIndex) => {
                const envelope = object(value)
                return (
                  <p key={outgoingIndex} className="dr-message__line num">
                    {String(envelope.senderRole ?? "—")} →{" "}
                    {String(envelope.recipientRole ?? "—")} ·{" "}
                    {String(envelope.kind ?? "—")} · 草稿版本{" "}
                    {String(envelope.draftVersion ?? "—")}
                  </p>
                )
              })}
              {message.role === "VISION" && message.state === "COMPLETED" ? (
                <div className="dr-message__vision">
                  {typeof result.summary === "string" ? (
                    <p>{result.summary}</p>
                  ) : null}
                  {Array.isArray(result.limitations) ? (
                    <ul>
                      {result.limitations
                        .filter(
                          (value): value is string => typeof value === "string"
                        )
                        .map((value, limitationIndex) => (
                          <li key={limitationIndex}>{value}</li>
                        ))}
                    </ul>
                  ) : null}
                  {typeof result.reanalysisSuggestion === "string" ? (
                    <p>
                      重拍与复核建议：
                      {result.reanalysisSuggestion === "REVIEW_QUALITY"
                        ? "重新核对影像质量，必要时重拍"
                        : result.reanalysisSuggestion === "RECAPTURE"
                          ? "建议重新拍摄影像"
                          : result.reanalysisSuggestion === "NONE"
                            ? "未提出重拍建议"
                            : result.reanalysisSuggestion}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {objections.map((value, objectionIndex) => {
                const objection = object(value)
                return (
                  <p key={objectionIndex} className="dr-message__objection">
                    异议定位{" "}
                    <span className="num">
                      {String(objection.target ?? "—")}
                    </span>
                    ：{String(objection.reason ?? "")}
                  </p>
                )
              })}
            </section>
          )
        })}
      </div>
    </details>
  )
}

function ReviewWorkspace({ role }: { role: string }) {
  const [list, setList] = useState<ReviewSummary[]>([])
  const [detail, setDetail] = useState<ReviewDetail | null>(null)
  const [selected, setSelected] = useState("")
  const [filter, setFilter] = useState<QueueFilter>("all")
  const [taskId, setTaskId] = useState("")
  const [doctorId, setDoctorId] = useState("")
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [failedKind, setFailedKind] = useState<Operation | null>(null)
  const [notice, setNotice] = useState("")
  const [busyKind, setBusyKind] = useState<Operation | null>(null)
  const [confirmDecision, setConfirmDecision] = useState<Decision | null>(null)
  const request = useRef<AbortController | null>(null)
  const pending = useRef(false)
  const busy = busyKind !== null

  /** 分配工作台的两个下拉：选项全部来自接口，管理员不再手输 id。 */
  const doctorsQuery = useQuery({
    queryKey: ["doctor-review", "assignable-doctors"],
    queryFn: () => listUsers({ current: 1, pageSize: 100, userRole: "doctor" }),
    enabled: role === "admin",
  })
  const assignTasksQuery = useQuery({
    queryKey: ["doctor-review", "assignable-tasks"],
    queryFn: ({ signal }) => diagnosisTaskApi.list(signal),
    enabled: role === "admin",
  })

  useEffect(() => {
    return () => {
      request.current?.abort()
      pending.current = false
    }
  }, [])

  async function perform(
    kind: Operation,
    id = selected
  ) {
    if (pending.current) return
    pending.current = true
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const frozen = detail
    setBusyKind(kind)
    setError("")
    setFailedKind(null)
    setNotice("")
    if (kind === "open" || kind === "list") setDetail(null)
    if (kind === "open") setNote("")

    try {
      if (kind === "list") {
        const next = await reviewApi.list(controller.signal)
        if (!controller.signal.aborted) {
          setList(next)
          setSelected("")
          setDetail(null)
        }
      } else if (kind === "assign") {
        const next = await reviewApi.assign(taskId, doctorId, controller.signal)
        if (!controller.signal.aborted) {
          setNotice(
            `任务已明确分配，复核标识 ${next.reviewId}。请由该医生登录处理。`
          )
          setTaskId("")
          setDoctorId("")
        }
      } else {
        const next =
          kind === "open"
            ? await reviewApi.detail(id, controller.signal)
            : frozen
              ? await reviewApi.decide(frozen, kind, note, controller.signal)
              : null
        if (!next || next.reviewId !== id) throw new Error("SCOPE_MISMATCH")
        if (!controller.signal.aborted) {
          setDetail(next)
          setSelected(id)
          if (kind === "APPROVED" || kind === "REJECTED") {
            setList((prev) =>
              prev.map((item) =>
                item.reviewId === id ? { ...item, status: next.status } : item,
              ),
            )
          }
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        setError(FAILURE_MESSAGES[kind])
        setFailedKind(kind)
        if (kind === "list") setList([])
        // 决定失败可能意味着后端已把任务置为失效（INVALIDATED）后返回冲突。
        // 继续保留旧 PENDING 详情会让按钮看起来还能提交，必须清掉重新打开。
        if (kind === "APPROVED" || kind === "REJECTED") {
          setDetail(null)
          setSelected("")
          setNote("")
        }
      }
    } finally {
      if (request.current === controller) {
        pending.current = false
        if (!controller.signal.aborted) setBusyKind(null)
      }
    }
  }

  // 队列接口只允许 doctor；管理员进的是分配工作台，不能一进来就撞 403。
  // 首次读取也走 perform，和手动刷新共用同一套 abort / pending 管理。
  useEffect(() => {
    if (role !== "doctor") return
    let active = true
    // 放进微任务：避免在 effect 体内同步 setState，也让 StrictMode 的
    // mount → cleanup → mount 能取消第一次请求。
    queueMicrotask(() => {
      if (active) void perform("list")
    })
    return () => {
      active = false
    }
    // perform 每次渲染都会重建；角色确定后只跑一次首读。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role])

  const pendingCount = list.filter((item) => item.status === "PENDING").length
  const decidedCount = list.length - pendingCount
  const visible = list.filter((item) => {
    if (filter === "pending") return item.status === "PENDING"
    if (filter === "decided") return item.status !== "PENDING"
    return true
  })
  const doctors = doctorsQuery.data?.records ?? []
  const assignTasks = assignTasksQuery.data ?? []

  return (
    <section className="doctor-review" aria-label="医疗复核工作台">
      <header className="doctor-review__hero">
        <div className="doctor-review__identity">
          <span className="doctor-review__icon" aria-hidden="true">
            <ClipboardList size={25} strokeWidth={1.65} />
          </span>
          <div>
            <p className="doctor-review__eyebrow">CLINICAL REVIEW</p>
            <h1>{role === "admin" ? "复核分配工作台" : "医生复核工作台"}</h1>
            <p>
              {role === "admin"
                ? "管理员只做明确分配，不读取完整材料，不代替医生批准。"
                : "只处理已冻结材料，不调用模型；来源、版本和决定逐项核对。"}
            </p>
          </div>
        </div>
        <div className="doctor-review__safety">
          <span aria-hidden="true">
            <LockKeyhole size={16} strokeWidth={1.9} />
          </span>
          <div>
            <strong>正式复核写入已安全关闭</strong>
            <p>缺少可核验的执业资质数据源，D-01b 不允许提交临床结论。</p>
          </div>
        </div>
      </header>

      <div className="doctor-review__stats">
        <Glass className="doctor-review__stats-glass" variant="regular" aria-hidden="true" />
        <div className="doctor-review__stat">
          <ClipboardList size={17} strokeWidth={1.8} aria-hidden="true" />
          <span>队列任务</span>
          <strong className="num">{list.length}</strong>
        </div>
        <div className="doctor-review__stat">
          <ShieldAlert size={17} strokeWidth={1.8} aria-hidden="true" />
          <span>待决定</span>
          <strong className="num">{pendingCount}</strong>
        </div>
        <div className="doctor-review__stat">
          <CheckCircle2 size={17} strokeWidth={1.8} aria-hidden="true" />
          <span>已有决定</span>
          <strong className="num">{decidedCount}</strong>
        </div>
        <div className="doctor-review__stat">
          <FolderSearch size={17} strokeWidth={1.8} aria-hidden="true" />
          <span>当前材料</span>
          <strong className="num" title={detail?.taskId}>
            {detail ? detail.taskId : "未打开"}
          </strong>
        </div>
      </div>

      {role === "admin" ? (
        <section className="doctor-review__admin">
          <div className="doctor-review__panel-head">
            <span className="doctor-review__panel-icon" aria-hidden="true">
              <UserRoundCheck size={18} strokeWidth={1.8} />
            </span>
            <div>
              <p>ASSIGNMENT</p>
              <h2>明确分配复核</h2>
            </div>
          </div>
          <form
            className="doctor-review__assign"
            onSubmit={(event) => {
              event.preventDefault()
              if (!taskId || !doctorId) {
                setError("先选择要分配的任务和医生，再提交。")
                setFailedKind("assign")
                return
              }
              void perform("assign")
            }}
          >
            <label>
              待复核任务
              <select
                required
                value={taskId}
                disabled={busy || assignTasksQuery.isPending}
                onChange={(event) => setTaskId(event.target.value)}
              >
                <option value="">
                  {assignTasksQuery.isPending
                    ? "加载中…"
                    : assignTasksQuery.isError
                      ? "判读任务没有加载出来"
                      : assignTasks.length === 0
                        ? "没有可分配的任务"
                        : "选择一条待复核任务"}
                </option>
                {assignTasks.map((task) => (
                  <option key={task.taskId} value={task.taskId}>
                    {`任务 ${shortId(task.taskId)} · ${imageTaskStatusLabel(task.status)}`}
                  </option>
                ))}
              </select>
            </label>
            <label>
              医生账号
              <select
                required
                value={doctorId}
                disabled={busy || doctorsQuery.isPending}
                onChange={(event) => setDoctorId(event.target.value)}
              >
                <option value="">
                  {doctorsQuery.isPending
                    ? "加载中…"
                    : doctorsQuery.isError
                      ? "医生列表没有加载出来"
                      : doctors.length === 0
                        ? "没有可分配的医生账号"
                        : "选择一位医生"}
                </option>
                {doctors.map((doctor) => {
                  const name = doctor.userName || doctor.userAccount || "未命名账号"
                  const account = doctor.userAccount
                    ? `账号 ${doctor.userAccount}`
                    : `编号 ${shortId(doctor.id)}`
                  return (
                    <option key={doctor.id} value={doctor.id}>
                      {`${name} · ${account}`}
                    </option>
                  )
                })}
              </select>
            </label>
            <Button
              type="submit"
              variant="filled"
              size="lg"
              loading={busyKind === "assign"}
              disabled={busy && busyKind !== "assign"}
            >
              明确分配复核
            </Button>
          </form>
          {failedKind === "assign" ? (
            <p className="doctor-review__error" role="alert">
              {error}
            </p>
          ) : null}
          {assignTasksQuery.isError || doctorsQuery.isError ? (
            <p className="dr-note">
              任务或医生列表没有加载出来，下拉里不会列出对应选项。
              <button
                type="button"
                className="doctor-review__text-button"
                onClick={() => {
                  void assignTasksQuery.refetch()
                  void doctorsQuery.refetch()
                }}
              >
                重试
              </button>
            </p>
          ) : null}
          <p className="dr-note">
            选项来自当前接口返回的任务与医生账号；管理员不能读取完整材料或代替医生批准。
            医生不能是患者本人，已有分配不能覆盖。
          </p>
        </section>
      ) : (
        <div className="doctor-review__layout">
          <aside className="doctor-review__queue doctor-review__panel">
            <div className="doctor-review__panel-head">
              <span className="doctor-review__panel-icon" aria-hidden="true">
                <ClipboardList size={18} strokeWidth={1.8} />
              </span>
              <div>
                <p>REVIEW QUEUE</p>
                <h2>待复核队列</h2>
              </div>
              <span className="doctor-review__count num">{list.length}</span>
            </div>

            <div className="doctor-review__queue-tools">
              <SegmentedKeyboard
                fill
                items={[
                  { value: "all", label: `全部 ${list.length}` },
                  { value: "pending", label: `待决定 ${pendingCount}` },
                  { value: "decided", label: `已有决定 ${decidedCount}` },
                ]}
                value={filter}
                onValueChange={(value) => setFilter(value as QueueFilter)}
                size="lg"
                aria-label="按复核状态筛选"
              />
              <Button
                type="button"
                variant="glass"
                size="md"
                icon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
                loading={busyKind === "list"}
                disabled={busy && busyKind !== "list"}
                onClick={() => void perform("list")}
              >
                刷新我的复核任务
              </Button>
            </div>

            {visible.length === 0 ? (
              <div className="doctor-review__queue-empty">
                <FileLock2 size={24} strokeWidth={1.4} aria-hidden="true" />
                <p>
                  {list.length > 0
                    ? "没有符合筛选条件的复核任务。"
                    : failedKind === "list"
                      ? "复核队列没有加载出来。"
                      : "还没有分配给你的冻结任务。"}
                </p>
                {list.length > 0 ? (
                  <button
                    type="button"
                    className="doctor-review__text-button"
                    onClick={() => setFilter("all")}
                  >
                    清空筛选
                  </button>
                ) : failedKind === "list" ? (
                  <button
                    type="button"
                    className="doctor-review__text-button"
                    onClick={() => void perform("list")}
                  >
                    重试
                  </button>
                ) : null}
              </div>
            ) : (
              <ul className="doctor-review__queue-list">
                {visible.map((review, index) => (
                  <li key={review.reviewId}>
                    <button
                      type="button"
                      className="doctor-review__queue-item"
                      data-active={review.reviewId === selected}
                      onClick={() => void perform("open", review.reviewId)}
                      disabled={busy}
                    >
                      <span className="doctor-review__queue-avatar" aria-hidden="true">
                        <FileLock2 size={17} strokeWidth={1.7} />
                      </span>
                      <span className="doctor-review__queue-copy">
                        <strong>
                          复核任务 {index + 1}
                          <span className="num">{shortId(review.taskId)}</span>
                        </strong>
                        <span className="num">
                          {review.assignedAt
                            ? review.assignedAt
                            : "分配时间未记录"}
                        </span>
                      </span>
                      <span
                        className="doctor-review__queue-status"
                        data-status={review.status}
                      >
                        {statusLabel(review.status)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>

          <section className="doctor-review__viewer doctor-review__panel">
            <div className="doctor-review__viewer-head">
              <div>
                <p className="doctor-review__viewer-eyebrow">FROZEN MATERIAL</p>
                <h2>{detail ? shortId(detail.taskId) : "冻结材料观片"}</h2>
              </div>
              {detail ? (
                <span className="doctor-review__status" data-status={detail.status}>
                  {statusLabel(detail.status)}
                </span>
              ) : null}
            </div>
            {detail ? (
              <>
                <DoctorReviewImage key={detail.reviewId} reviewId={detail.reviewId} />
                <div className="doctor-review__viewer-meta">
                  <span className="num">复核标识 {shortId(detail.reviewId)}</span>
                  <span className="num">任务版本 {detail.taskVersion}</span>
                  <span className="num">草稿版本 {detail.draftVersion}</span>
                  <span className="num">证据版本 {detail.evidenceVersion}</span>
                </div>
                <p className="doctor-review__digest">
                  <LockKeyhole size={13} strokeWidth={1.8} aria-hidden="true" />
                  材料摘要 <span className="num">{shortId(detail.materialDigest)}</span>
                </p>
              </>
            ) : (
              <div className="doctor-review__viewer-empty">
                <FolderSearch size={30} strokeWidth={1.35} aria-hidden="true" />
                <p>从左侧打开一个分配给你的冻结任务。</p>
                <span>打开后会核对任务、草稿与证据版本，失败时不会保留旧材料。</span>
              </div>
            )}
          </section>

          <aside className="doctor-review__result doctor-review__panel">
            <div className="doctor-review__panel-head">
              <span className="doctor-review__panel-icon" aria-hidden="true">
                <FileLock2 size={18} strokeWidth={1.8} />
              </span>
              <div>
                <p>FROZEN REVIEW</p>
                <h2>AI 结果与冻结材料</h2>
              </div>
            </div>

            {!detail ? (
              <div className="doctor-review__result-empty">
                <FileLock2 size={24} strokeWidth={1.4} aria-hidden="true" />
                <p>尚未打开材料。</p>
                <span>这里只展示接口真实返回的冻结结论、证据与版本。</span>
              </div>
            ) : (
              <div className="doctor-review__result-scroll">
                <section className="doctor-review__block">
                  <h3>冻结结论</h3>
                  <ClinicalClaims claims={detail.materials.draft.claims} showIds />
                </section>

                <details className="dr-details">
                  <summary>
                    受控来源与精确片段
                    <span className="num">{detail.materials.evidence.length}</span>
                  </summary>
                  <div className="dr-details__body">
                    {detail.materials.evidence.length === 0 ? (
                      <p className="dr-note">这份冻结材料没有受控来源。</p>
                    ) : (
                      detail.materials.evidence.map((source, index) => (
                        <ClinicalSource
                          key={`${source.citationIndex}-${index}`}
                          source={{ ...source, citationIndex: index }}
                        />
                      ))
                    )}
                  </div>
                </details>

                <ReviewMessages messages={detail.materials.agentMessages} />

                {detail.status === "PENDING" ? (
                  <details className="dr-details doctor-review__separate-path">
                    <summary>冻结材料审核 · 独立路径</summary>
                    <div className="dr-details__body">
                      <p className="dr-note">
                        这条路径只决定当前冻结材料版本是否通过，不生成正式临床复核结论。
                        决定不可覆盖、不可撤回，提交前会再确认一次。
                      </p>
                      <label className="doctor-review__note-field">
                        <span>复核意见</span>
                        <textarea
                          maxLength={2000}
                          rows={3}
                          value={note}
                          onChange={(event) => setNote(event.target.value)}
                          placeholder="写明依据；提交后决定不可覆盖。"
                        />
                      </label>
                      <div className="doctor-review__decision-actions">
                        <Button
                          type="button"
                          variant="filled"
                          size="md"
                          disabled={busy || !note.trim()}
                          onClick={() => setConfirmDecision("APPROVED")}
                        >
                          批准当前冻结版本
                        </Button>
                        <Button
                          type="button"
                          variant="glass"
                          size="md"
                          disabled={busy || !note.trim()}
                          onClick={() => setConfirmDecision("REJECTED")}
                        >
                          不通过当前冻结版本
                        </Button>
                      </div>
                    </div>
                  </details>
                ) : (
                  <section className="doctor-review__decision-result">
                    <ShieldCheck size={18} strokeWidth={1.8} aria-hidden="true" />
                    <div>
                      <strong>
                        {detail.status === "APPROVED"
                          ? "当前冻结版本已批准"
                          : detail.status === "REJECTED"
                            ? "当前冻结版本未通过"
                            : "冻结材料已失效"}
                      </strong>
                      {detail.note ? <p>{detail.note}</p> : null}
                    </div>
                  </section>
                )}
              </div>
            )}
          </aside>
        </div>
      )}

      {busyKind ? (
        <p className="doctor-review__live" role="status">
          {BUSY_LABEL[busyKind]}
        </p>
      ) : null}
      {notice ? (
        <p className="doctor-review__notice" role="status">
          {notice}
        </p>
      ) : null}
      {error && failedKind !== "assign" ? (
        <p className="doctor-review__error" role="alert">
          {error}
        </p>
      ) : null}

      <Dialog
        open={confirmDecision !== null}
        title="确认复核决定"
        onClose={() => setConfirmDecision(null)}
        className="doctor-review__confirm is-field"
      >
        <header className="doctor-review__confirm-head">
          <span className="doctor-review__confirm-icon" aria-hidden="true">
            <ShieldAlert size={18} strokeWidth={1.8} />
          </span>
          <div>
            <p className="doctor-review__confirm-eyebrow">DECISION IS FINAL</p>
            <h2>
              {confirmDecision === "APPROVED"
                ? "确认批准这份冻结版本？"
                : "确认不通过这份冻结版本？"}
            </h2>
          </div>
        </header>
        <div className="doctor-review__confirm-body">
          <p>
            决定只作用于当前冻结材料版本，提交后
            <strong>不可覆盖、不可撤回</strong>。
          </p>
          <ul>
            <li>
              这份版本会被记为「
              {confirmDecision === "APPROVED" ? "已批准" : "未通过"}」。
            </li>
            <li>不会生成正式临床复核结论。</li>
            <li>若材料已失效或被他人处理，提交会失败，并明确提示。</li>
          </ul>
          <p className="dr-note">复核意见：{note.trim()}</p>
        </div>
        <div className="doctor-review__confirm-actions">
          <Button
            type="button"
            variant="glass"
            size="md"
            onClick={() => setConfirmDecision(null)}
          >
            返回核对
          </Button>
          <Button
            type="button"
            variant="filled"
            size="md"
            onClick={() => {
              const decision = confirmDecision
              setConfirmDecision(null)
              if (decision) void perform(decision)
            }}
          >
            {confirmDecision === "APPROVED" ? "确认批准" : "确认不通过"}
          </Button>
        </div>
      </Dialog>
    </section>
  )
}

export function DoctorReviewsPage() {
  const { user, status } = useSession()
  const role = user?.userRole ?? ""
  const enabled =
    import.meta.env.VITE_COLLABORATION_ENABLED === "true" || import.meta.env.DEV

  return (
    <div className="is-field is-brand-page collaboration-page doctor-review-page">
      <main id="main-content" tabIndex={-1} className="wrap doctor-review-page__main">
        {enabled && status === "authed" && ["doctor", "admin"].includes(role) ? (
          <ReviewWorkspace key={`${user?.id}:${role}`} role={role} />
        ) : (
          <section className="doctor-review__access">
            <span className="doctor-review__access-icon" aria-hidden="true">
              <LockKeyhole size={25} strokeWidth={1.6} />
            </span>
            <p className="doctor-review__access-eyebrow">CLINICAL REVIEW</p>
            <h1>医生复核</h1>
            <p>仅获授权的医生及分配管理员可进入。请使用对应身份登录。</p>
            <div className="doctor-review__access-actions">
              <Link className="btn" to="/">
                <ArrowLeft size={14} strokeWidth={1.8} aria-hidden="true" />
                返回首页
              </Link>
              <Link className="doctor-review__text-link" to="/login?redirect=%2Fdoctor-reviews">
                前往登录
              </Link>
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
