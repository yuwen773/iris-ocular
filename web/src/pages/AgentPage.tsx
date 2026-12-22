import "@/styles/agent.css"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Menu, PanelRight, X } from "lucide-react"
import { useLocation, useNavigate } from "react-router-dom"
import {
  batchDeleteSessions,
  deleteSession,
  describeError,
  exportSession,
  generateTitle,
  getChatHistory,
  getSessions,
  selectAgentVariant,
  updatePinStatus,
  updateSessionTitle,
  type AgentSessionVO,
} from "@/lib/api"
import {
  useAgentStream,
  mapHistoryMessage,
  AgentSendError,
  type StreamMessage,
} from "@/lib/agentStream"
import {
  HISTORY_PAGE_SIZE,
  applyDelivery,
  historyTailIsFresh,
  mergeHistoryWithLocalTurn,
  reconcileAcceptedUser,
} from "@/lib/conversationHistory"
import { createAgentUploader } from "@/lib/agentUpload"
import { setPendingAgentSend, takePendingAgentSend } from "@/lib/agentPendingSend"
import { countResources, type AgentResource } from "@/lib/agentResources"
import { useSession } from "@/lib/session"
import { downloadText, exportDescriptor } from "@/lib/sessionExport"
import { loadThreadId, saveThreadId } from "@/lib/threadStorage"
import { newId } from "@/lib/id"
import { formatClock } from "@/lib/time"
import { useMediaQuery } from "@/lib/useMediaQuery"
import { faultFromError, fault, infoFault } from "@/lib/faults"
import { useFault } from "@/components/fault"
import { Dialog } from "@/components/ui/dialog"
import { MessageList } from "@/components/agent/MessageList"
import { ChatInput, type ChatInputHandle } from "@/components/agent/ChatInput"
import { SessionList } from "@/components/agent/SessionList"
import { ResourcePanel } from "@/components/agent/ResourcePanel"
import { AgentIntro } from "@/components/agent/AgentIntro"
import {
  capabilityPrompt,
  type CapabilityId,
} from "@/components/agent/CapabilityCards"
import { IrisPageLoading } from "@/components/system/IrisStates"
import { markAgentIntroSeen, shouldShowAgentIntro } from "@/lib/agentIntro"
import { prefersReducedMotion, scrollBehavior, useLastNonNull } from "@/lib/motion"

/**
 * 断点：1280px 以下会话导航与资源面板都改成抽屉。
 *
 * 旧版用 900px，768px 平板上会挤成「导航 + 窄对话」两列，正文宽度不到
 * 400px。1024px 桌面档若同时保留 268 / 320 两根侧栏，正文只剩 436px，
 * 三张能力卡会被挤成窄条；因此 1280 以下统一交给抽屉，桌面档才保留两根
 * 侧栏。
 */
const COMPACT_QUERY = "(max-width: 1279px)"

/** 会话列表每页条数：接口按 `beforeId` 向前翻页，加载更早的会话靠它。 */
const SESSIONS_PAGE_SIZE = 20

export function AgentPage() {
  const { status, user } = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  const introOverride = new URLSearchParams(location.search).get("intro")
  // 首次进入先看过渡页；同一路由内发第一句后原地展开工作区。
  const [introRequested] = useState(() =>
    shouldShowAgentIntro(location.search),
  )
  const [introDismissed, setIntroDismissed] = useState(false)
  const [introLeaving, setIntroLeaving] = useState(false)
  // 过渡页让渡到工作区的那 140ms 必须是可取消的：用户在动画里离开页面时，
  // 计时器不能把首句发送带进已经卸载的页面。
  const introExit = useRef<{ timer: number; resolve: () => void } | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const pending = introExit.current
      if (pending) {
        window.clearTimeout(pending.timer)
        pending.resolve()
        introExit.current = null
      }
    }
  }, [])

  // 与 useAgentStream 的 messages 单一数据源：历史加载也走 setMessages
  const stream = useAgentStream()
  const { messages, isStreaming, resources, send, regenerate, abort, pushUser, setMessages, reset } =
    stream
  // 上传器每次创建返新对象——不固定住的话 handleSend 的 useCallback
  // 依赖每渲染都变，等于没有 memo。用惰性 state 只建一次。
  const [uploader] = useState(createAgentUploader)

  const [threadId, setThreadId] = useState(() => newId())
  // 追踪当前会话：发送期间用户可能切会话，闭包里的 threadId 是旧值，
  // 判断「是否还在这个会话」必须读 ref。渲染期写 ref 在并发模式下不安全，
  // 所以在 effect 里同步。
  const threadIdRef = useRef(threadId)
  useLayoutEffect(() => {
    threadIdRef.current = threadId
  }, [threadId])
  // 历史响应的序号：切会话后，旧请求晚到也不能把内容写进新会话。
  const historySeq = useRef(0)
  // 每推入一条用户气泡就加一。历史响应回来时这个值变了，说明这期间用户
  // 又发了消息——晚到的历史是旧的，不能整表覆盖。
  const turnCounter = useRef(0)
  // 当前登录身份的稳定键：登录/登出/换账号时要清掉上一个身份的会话态。
  const userKey = user?.id ?? null
  const lastUserKeyRef = useRef<string | null | undefined>(undefined)
  const [currentThreadId, setCurrentThreadId] = useState("")
  const [sessions, setSessions] = useState<AgentSessionVO[]>([])
  // 会话列表的三态：读取中 / 读取失败 / 真的没有。失败不能装成「还没有对话」。
  const [sessionsLoading, setSessionsLoading] = useState(false)
  const [sessionsError, setSessionsError] = useState<string | null>(null)
  const [sessionsHasMore, setSessionsHasMore] = useState(false)
  const [sessionsLoadingMore, setSessionsLoadingMore] = useState(false)
  // 紧凑档（平板与手机）：会话导航与资源面板都是抽屉，不占正文宽度。
  const compact = useMediaQuery(COMPACT_QUERY)
  // 桌面档：导航栏可以自己收起（正文更宽）；紧凑档不再有这个状态。
  const [navCollapsed, setNavCollapsed] = useState(false)
  // 紧凑档的抽屉开关。
  const [navOpen, setNavOpen] = useState(false)
  // 资源栏默认收起，先把正文留给对话；需要证据或摘要时再展开。
  const [panelOpen, setPanelOpen] = useState(false)
  // 紧凑档用独立抽屉状态：跨断点时不会把桌面常驻栏的开关带过去。
  const [compactPanelOpen, setCompactPanelOpen] = useState(false)
  const panelVisible = compact ? compactPanelOpen : panelOpen
  const togglePanel = useCallback(() => {
    if (compact) setCompactPanelOpen((value) => !value)
    else setPanelOpen((value) => !value)
  }, [compact])
  const openPanel = useCallback(() => {
    if (compact) setCompactPanelOpen(true)
    else setPanelOpen(true)
  }, [compact])
  const closePanel = useCallback(() => {
    if (compact) setCompactPanelOpen(false)
    else setPanelOpen(false)
  }, [compact])
  const [historyLoading, setHistoryLoading] = useState<"latest" | "older" | null>(null)
  // 首屏历史读取失败：必须显示错误态与重试，不能把空消息表渲染成欢迎页。
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [olderHistory, setOlderHistory] = useState<{ threadId: string; cursor: string } | null>(null)
  const [previewUrl, setPreviewUrl] = useState("")
  const [busy, setBusy] = useState(false)
  // 上传中：给「图片还在路上」一个诚实的反馈，不假装已经收到回复。
  const [uploading, setUploading] = useState(false)
  // 欢迎屏「上传眼底图像」→ 输入区选图：文件对话框必须由用户手势同步打开
  // （WebKit 限制），所以持有输入区的 ref 直接调 pickImage()，不走 effect/信号。
  const chatInputRef = useRef<ChatInputHandle>(null)
  const workspaceInputRef = useRef<ChatInputHandle>(null)
  const pendingIntroRetry = useRef<{
    text: string
    files: File[]
    belongsToCurrentSession: () => boolean
  } | null>(null)
  const attachWorkspaceInput = useCallback((input: ChatInputHandle | null) => {
    workspaceInputRef.current = input
    chatInputRef.current = input
    if (!input) return
    // 未登录时发第一条：登录回来后把正文与原始图片一起还给输入框。
    const pendingLogin = takePendingAgentSend()
    if (pendingLogin) input.restore(pendingLogin.text, pendingLogin.files)
    const retry = pendingIntroRetry.current
    pendingIntroRetry.current = null
    if (retry?.belongsToCurrentSession()) input.restore(retry.text, retry.files)
  }, [])
  const pickImage = useCallback((prefill: string) => {
    // 先预填引导句再开对话框：选完图回来，草稿已经在了。
    chatInputRef.current?.prefill(prefill)
    chatInputRef.current?.pickImage()
  }, [])
  const prefillPrompt = useCallback((prefill: string) => {
    chatInputRef.current?.prefill(prefill)
  }, [])

  /**
   * 资源 → 对话里的出处。优先定位到工具执行步骤，退而定位到消息。
   * 找不到就什么都不做——不假装「已经带你看到」。
   */
  const locateResource = useCallback(
    (resource: AgentResource) => {
      const find = (attr: string, value?: string) => {
        if (!value) return null
        for (const el of document.querySelectorAll<HTMLElement>(`[${attr}]`)) {
          if (el.getAttribute(attr) === value) return el
        }
        return null
      }
      const target =
        find("data-tool-call-id", resource.toolCallId) ??
        find("data-msg-id", resource.messageId)
      if (!target) return
      target.scrollIntoView({ block: "center", behavior: scrollBehavior() })
      target.classList.add("is-located")
      window.setTimeout(() => target.classList.remove("is-located"), 1600)
      // 紧凑档面板是抽屉，盖在正文上：定位后先收起，别让锚点藏在抽屉后面。
      if (compact) setCompactPanelOpen(false)
    },
    [compact],
  )

  /**
   * 正文证据角标 → 资源栏。面板必须真的打开，否则「点了一下什么都没发生」；
   * nonce 让连点同一角标也能重新滚动并高亮。
   */
  const [citeFocus, setCiteFocus] = useState<{ key: string; nonce: number } | null>(null)
  const focusCitation = useCallback((key: string) => {
    openPanel()
    setCiteFocus({ key, nonce: Date.now() })
  }, [openPanel])
  // 失败一律走全站统一的瞬时读数，不再在正文里插一条横幅。
  const { push: pushFault } = useFault()

  // 当前身份的 ref 版本：异步回调回来时要能和「现在是谁」比对。
  const userKeyRef = useRef<string | null>(null)
  useLayoutEffect(() => {
    userKeyRef.current = userKey
  }, [userKey])

  // 会话列表请求的序号与发起时的身份：换账号后旧响应晚到，既不能覆盖新列表，
  // 也不能把别人的会话标题留在左栏。
  const sessionsSeq = useRef(0)
  const refreshSessions = useCallback(async () => {
    const seq = ++sessionsSeq.current
    const expectedUser = userKeyRef.current
    setSessionsLoading(true)
    try {
      const list = await getSessions(undefined, SESSIONS_PAGE_SIZE)
      if (seq !== sessionsSeq.current || userKeyRef.current !== expectedUser) return
      setSessions(list)
      setSessionsError(null)
      // 接口不返回总页数：满一页就说明可能还有更早的会话，给一个「加载更早」。
      setSessionsHasMore(list.length >= SESSIONS_PAGE_SIZE)
    } catch (e) {
      if (seq !== sessionsSeq.current || userKeyRef.current !== expectedUser) return
      // 失败不能装成空列表：保留已有会话，没有会话时交给侧栏显示错误态。
      console.warn("加载会话列表失败", e)
      setSessionsError(describeError(e).text)
    } finally {
      if (seq === sessionsSeq.current) setSessionsLoading(false)
    }
  }, [])

  /** 向前翻一页会话：接口按最后一条的 id 取更早的记录。 */
  const loadMoreSessions = useCallback(async () => {
    const last = sessions[sessions.length - 1]
    if (!last || sessionsLoadingMore) return
    const seq = sessionsSeq.current
    const expectedUser = userKeyRef.current
    setSessionsLoadingMore(true)
    try {
      const next = await getSessions(last.sessionId, SESSIONS_PAGE_SIZE)
      if (seq !== sessionsSeq.current || userKeyRef.current !== expectedUser) return
      setSessions((prev) => {
        const loaded = new Set(prev.map((session) => session.sessionId))
        return [...prev, ...next.filter((session) => !loaded.has(session.sessionId))]
      })
      setSessionsError(null)
      setSessionsHasMore(next.length >= SESSIONS_PAGE_SIZE)
    } catch (e) {
      if (seq !== sessionsSeq.current || userKeyRef.current !== expectedUser) return
      pushFault(faultFromError(e, { intent: "load" }))
    } finally {
      if (seq === sessionsSeq.current) setSessionsLoadingMore(false)
    }
  }, [sessions, sessionsLoadingMore, pushFault])

  const loadHistoryMessages = useCallback(
    async (id: string, beforeId?: string, throughUserId?: string) => {
      const seq = ++historySeq.current
      const expectedUser = userKeyRef.current
      const turnsAtRequest = turnCounter.current
      // 合并去重的时间门槛：只承认「本轮之后才落库」的那条才算副本。
      const requestedAt = Date.now()
      // 加载态在发起请求的那一刻置位；调用方是事件处理器或初始化 effect。
      setHistoryLoading(beforeId ? "older" : "latest")
      if (!beforeId) setHistoryError(null)
      const isCurrent = () =>
        seq === historySeq.current && threadIdRef.current === id && userKeyRef.current === expectedUser
      try {
        let data = await getChatHistory(id, beforeId, HISTORY_PAGE_SIZE)
        const pages = [data.messages ?? []]
        // 历史回合切换版本后，把该回合所在页也重新读回来。
        while (isCurrent() && throughUserId && data.hasMore && data.nextCursor
          && !data.messages?.some((message) => message.id === throughUserId)) {
          data = await getChatHistory(id, data.nextCursor, HISTORY_PAGE_SIZE)
          pages.push(data.messages ?? [])
        }
        // 晚到的旧会话历史不能覆盖当前会话——序号变了或人已经切走，直接丢弃。
        if (!isCurrent()) return
        // 服务端说本会话有没落库的消息终态：历史照常显示，但**必须说明它不完整**，
        // 否则用户会把「读得到多少算多少」当成「这就是全部」。
        if (data.uncommittedTerminal) {
          pushFault(
            fault({
              severity: "attention",
              kind: "info",
              title: "这段历史可能不完整",
              detail: "本会话有消息没能写入数据库，刷新后可能缺失。",
            }),
          )
        }
        const raw = pages.reverse().flat()
        const history = raw.map(mapHistoryMessage)
        setOlderHistory(data.hasMore && data.nextCursor ? { threadId: id, cursor: data.nextCursor } : null)
        if (beforeId) {
          setMessages((prev) => {
            const loaded = new Set(prev.map((message) => message.id))
            return [...history.filter((message) => !loaded.has(message.id)), ...prev]
          })
          return
        }
        // 时间门槛与送达核对同一口径（规则见 lib/conversationHistory）：
        // 只比内容会把「用户十分钟前问过一模一样的一句话」当成副本删掉，
        // 而删的是带 delivery / images 的本地气泡。
        const freshTail = historyTailIsFresh(raw[raw.length - 1], requestedAt)
        if (turnCounter.current !== turnsAtRequest) {
          // 请求期间用户又发了消息：历史里没有这一轮，整表替换会把它抹掉，
          // 丢弃这段历史又会让它永远加载不上——把本地这一轮接在历史后面。
          setMessages((prev) => mergeHistoryWithLocalTurn(prev, history, freshTail))
          return
        }
        setMessages(history)
        setHistoryError(null)
      } catch (e) {
        if (isCurrent()) {
          // 首屏历史失败要让用户看到错误与重试，不能停在欢迎页装成新会话。
          if (!beforeId) setHistoryError(describeError(e).text)
          pushFault(faultFromError(e, { intent: "load" }))
        }
      } finally {
        if (seq === historySeq.current) setHistoryLoading(null)
      }
    },
    [setMessages, pushFault],
  )

  useEffect(() => {
    if (status !== "authed") return
    // 登录身份变了（首次登录 / 换账号）：换账号要先清掉上一个身份的会话态，
    // 再按新身份的 key 恢复；否则会拿别人的会话 id 去拉历史。
    //
    // 首次确定身份（未登录 → 登录）不重造 threadId：登录前写的那句话正停在
    // 输入框里，换一个 draftKey 会被按会话加载的空草稿覆盖掉。初始 threadId
    // 本来就是本次页面新生成的，不存在「别人的会话」。
    const previousUserKey = lastUserKeyRef.current
    if (previousUserKey !== userKey) {
      lastUserKeyRef.current = userKey
      if (previousUserKey !== undefined) {
        historySeq.current++
        setHistoryLoading(null)
        setHistoryError(null)
        setOlderHistory(null)
        setThreadId(newId())
        setCurrentThreadId("")
        // 会话列表也要清：reset() 只清消息与资源。refreshSessions() 是异步的，
        // 且失败时只显示错误态——不清就会让上一个身份的会话标题留在左栏，
        // 甚至一直留到刷新失败之后。标题本身是敏感信息。
        setSessions([])
        setSessionsError(null)
        setSessionsHasMore(false)
        localSends.current.clear()
        reset()
      }
    }
    const savedThreadId = loadThreadId(userKey)
    // refreshSessions 的首个操作是 await getSessions()，状态更新不在 effect 同步阶段。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshSessions()
    if (savedThreadId) {
      void loadHistoryMessages(savedThreadId)
      // 没有已保存的会话时保留初始化时生成的 threadId：
      // 用空串覆盖会让首条消息以空 threadId 发出，后端随即另建一个会话，
      // 前端却仍把消息挂在这个空 id 上，两边就此分叉。
      setCurrentThreadId(savedThreadId)
      setThreadId(savedThreadId)
    }
  }, [status, userKey, reset, refreshSessions, loadHistoryMessages])

  // 已经有当前会话的用户不该在刷新时被拦在介绍页；显式 `?intro=1`
  // 仍可强制展示，供演示与截图复现首次进入。
  const hasSavedThreadAtEntry = useMemo(
    () =>
      status === "authed" &&
      introOverride !== "1" &&
      Boolean(loadThreadId(userKey)),
    [status, userKey, introOverride],
  )
  const introOpen = introRequested && !introDismissed && !hasSavedThreadAtEntry

  useEffect(() => {
    if (hasSavedThreadAtEntry) markAgentIntroSeen()
  }, [hasSavedThreadAtEntry])

  // 发送互斥：从「开始上传」到「这一回合的流结束」为止。
  //
  // <p>`isStreaming` 要等上传完、`send()` 真正开始才变 true——上传那几秒里
  // 再触发一次发送会并发上传并推入第二条用户消息。ref 同步置位，跨上传与
  // 流式两段生命周期；被拦下的调用直接返回 false，输入区据此把原文留住。
  const sendingRef = useRef(false)
  /** 上传可取消：用户按「停止上传」时中止等待，不让这一回合带着图继续发出去。 */
  const uploadAbortRef = useRef<AbortController | null>(null)
  /**
   * 本地用户气泡的发送信息：未确认/失败后要按原会话、原文与原图对账或重发。
   * 只存在内存里——历史消息不需要它，刷新后也不该留下「可以重发」的假动作。
   */
  const localSends = useRef(
    new Map<string, { text: string; images: string[]; sentAt: number; threadId: string }>(),
  )

  /** 只改这一条气泡的送达状态，不动其它消息。 */
  const markDelivery = useCallback(
    (id: string, delivery: NonNullable<StreamMessage["delivery"]>) => {
      setMessages((prev) => applyDelivery(prev, id, delivery))
    },
    [setMessages],
  )

  /**
   * 发送结果未知时，用历史接口核对这条提问到底有没有落库。
   *
   * <p>只读、不重发：如果服务端其实收到了，自动重试会写出一条重复的用户轮次。
   * 核对本身失败（断网、超时）就停在「未确认」——那正是我们知道的全部。
   *
   * <p>`sentAt` 是发起发送时客户端的时间。服务端时间取本地时区，两边时钟
   * 可能有偏差，所以只用来排除**明显更早**的同文消息（用户以前问过一模一样的
   * 问题），不作为精确判据。
   */
  const reconcileDelivery = useCallback(
    async (
      localId: string,
      threadId: string,
      text: string,
      sentAt: number,
    ): Promise<"accepted" | "absent" | "unknown"> => {
      const expectedUser = userKeyRef.current
      try {
        const data = await getChatHistory(threadId, undefined, HISTORY_PAGE_SIZE)
        // 核对期间换了账号：这条结果属于上一个身份的会话，一律不许写回。
        if (userKeyRef.current !== expectedUser) return "unknown"
        // 只认「最新一页 + 最后一条 USER 内容一致 + 时间不早于发起时刻减时钟偏差」；
        // 只能升级成 accepted，绝不证伪（规则见 lib/conversationHistory）。
        if (!reconcileAcceptedUser(data, { text, sentAt })) return "absent"
        markDelivery(localId, "accepted")
        return "accepted"
      } catch {
        // 核对不了就保持「未确认」：不猜服务端有没有收到，也不拿它当重发许可。
        return "unknown"
      }
    },
    [markDelivery],
  )

  const handleSend = useCallback(
    async (text: string, files: File[] = []): Promise<boolean> => {
      if ((!text.trim() && files.length === 0) || isStreaming) return false
      if (sendingRef.current) return false
      sendingRef.current = true
      setIntroDismissed(true)

      try {
        // 必须在 pushUser 之前判断：用户消息推入后 messages 已非空，
        // 放到后面判断会让"是否首条消息"永远为假，标题生成从不触发。
        const isFirstMessage = messages.length === 0
        // 本回合用的会话 id：发送过程中用户可能切了会话，收尾时只能写回这一个
        const usedThreadId = threadId
        const expectedUser = userKeyRef.current
        const isCurrentConversation = () =>
          threadIdRef.current === usedThreadId && userKeyRef.current === expectedUser

        let imageUrls: string[] = []
        if (files.length > 0) {
          const uploadController = new AbortController()
          uploadAbortRef.current = uploadController
          setUploading(true)
          try {
            const result = await uploader.uploadFiles(files, uploadController.signal)
            imageUrls = result.urls
          } catch (e) {
            // 用户按了「停止上传」：内容还给他，不算一次失败的上传。
            if (uploadController.signal.aborted) return !isCurrentConversation()
            if (!isCurrentConversation()) return true
            pushFault(faultFromError(e, { intent: "upload" }))
            return false
          } finally {
            setUploading(false)
            if (uploadAbortRef.current === uploadController) uploadAbortRef.current = null
          }
          if (!isCurrentConversation()) {
            uploader.commitFailure(imageUrls)
            return true
          }
        }

        const localId = newId()
        turnCounter.current += 1
        // 发起时间：历史核对用它排除「以前问过一模一样的话」
        const sentAt = Date.now()
        // 未确认/失败后要按原会话、原文与原图对账或重发——先留一份，刷新后失效。
        localSends.current.set(localId, { text, images: imageUrls, sentAt, threadId: usedThreadId })
        // 发送期间换了账号：收尾一律不许把旧身份的结果写进新身份
        pushUser({
          id: localId,
          type: "user",
          content: text,
          time: formatClock(new Date()),
          images: imageUrls,
          delivery: "sending",
        })

        try {
          // 响应头一到就在回调里翻成「已受理」：此后流中途断掉，这一轮也确实
          // 已经受理了，不能因为流没跑完就退回「未确认」。
          const outcome = await send(text, usedThreadId, imageUrls, () =>
            markDelivery(localId, "accepted"),
          )
          if (!outcome.accepted) {
            // 没等到响应头就结束了——只可能是被中止（abort 时 fetch-event-source
            // 是 resolve 不是 reject，所以这里走的是成功分支）。服务端收没收到
            // **不知道**：不写回会话 id、不生成标题（那等于替用户断言这轮成功了），
            // 也不删图片（可能已经被那条消息引用），只用历史接口核对。
            uploader.commitUnknown(imageUrls)
            markDelivery(localId, "unconfirmed")
            void reconcileDelivery(localId, usedThreadId, text, sentAt)
            // 「停止」是用户对**这一条**的处置：草稿留给他重试。
            // 切走会话/换账号则是「这一条已经不属于当前界面」——把上一个会话的
            // 原文灌回新会话的输入框，下一次回车就发到错误的会话里。
            return outcome.abortedBy !== "user"
          }
          uploader.commitSuccess(imageUrls)
          markDelivery(localId, "accepted")
          localSends.current.delete(localId)
          // 只在仍停留在这个会话、且还是同一个身份时才写回
          if (isCurrentConversation()) {
            saveThreadId(userKey, usedThreadId)
            setCurrentThreadId(usedThreadId)
          }

          // 首条消息触发 AI 生成标题，完成后刷新列表
          if (isFirstMessage) {
            void generateTitle(usedThreadId, text)
              .then(() => refreshSessions())
              .catch((e) => console.warn("标题生成触发失败", e))
          }
          return true
        } catch (e) {
          // 发送失败分三种，不能混为一谈：
          //   ① 拿到了 2xx 流响应头（`accepted`）——用户消息**已入队**（落库是
          //      会话队列里的异步任务，可能还没写）。撤回气泡会得到「界面没有
          //      提问、服务端有记录」，重试还会再写一条；图片也不能删，那条消息
          //      可能已经引用它们。
          //   ② 服务端**明确拒绝**（未登录 / 无权限）——唯一能断言「没有进记录」
          //      的情况：撤回语气最硬，图片也确实没人引用。
          //   ③ 其余（网络失败、超时、5xx、断流）——请求可能已经到了并落库，
          //      只是响应没回来。「没有助手内容」**不能**推断「服务端没收到」，
          //      所以不撤气泡、不删图片，标成「未确认」用历史接口核对；
          //      绝不自动重发。
          const accepted = e instanceof AgentSendError ? e.accepted : false
          const rejected = e instanceof AgentSendError ? e.rejected : false
          const inner = e instanceof AgentSendError ? e.cause : e
          if (accepted) {
            markDelivery(localId, "accepted")
            uploader.commitSuccess(imageUrls)
            localSends.current.delete(localId)
          } else if (rejected) {
            markDelivery(localId, "failed")
            uploader.commitFailure(imageUrls)
          } else {
            markDelivery(localId, "unconfirmed")
            uploader.commitUnknown(imageUrls)
            void reconcileDelivery(localId, usedThreadId, text, sentAt)
          }
          if (!isCurrentConversation()) return true
          pushFault(faultFromError(inner, { intent: "send" }))
          // 已受理：消息已经在服务端，输入框不能再回填原文（会诱导重复发送）；
          // 未确认：气泡就是这条消息的落点，用气泡上的「核对后重试」，不盲目重发。
          // 只有明确被拒（服务端没有这条）才把原文放回输入框，安全地再发一次。
          return !rejected
        }
      } finally {
        sendingRef.current = false
      }
    },
    [isStreaming, messages.length, threadId, userKey, uploader, pushUser, send, refreshSessions, pushFault, markDelivery, reconcileDelivery],
  )

  /**
   * 未确认消息的「核对后重试」：先问服务端有没有这条，确认没有才重发。
   *
   * <p>不能直接重发：请求可能已经到达并落库，只是响应没回来；盲目重发会写出
   * 第二条一模一样的提问。核对本身失败时保持「送达未确认」，不拿失败当许可。
   */
  const handleRetryDelivery = useCallback(
    async (messageId: string) => {
      if (isStreaming || sendingRef.current) return
      const info = localSends.current.get(messageId)
      if (!info || info.threadId !== threadIdRef.current) return
      sendingRef.current = true
      try {
        const state = await reconcileDelivery(messageId, info.threadId, info.text, info.sentAt)
        if (state === "accepted") {
          localSends.current.delete(messageId)
          pushFault(infoFault("服务端已经收到这条消息，不用重发。"))
          return
        }
        if (state === "unknown") {
          markDelivery(messageId, "unconfirmed")
          pushFault(
            fault({
              severity: "attention",
              kind: "network",
              title: "暂时无法核对这条消息",
              detail: "网络或服务没有响应；它仍标记为「送达未确认」，稍后再试。",
            }),
          )
          return
        }

        // 核对确认服务端没有这条，重发才是安全的；仍复用同一颗气泡，不新增一条。
        markDelivery(messageId, "sending")
        try {
          const outcome = await send(info.text, info.threadId, info.images, () =>
            markDelivery(messageId, "accepted"),
          )
          if (!outcome.accepted) {
            markDelivery(messageId, "unconfirmed")
            pushFault(
              fault({
                severity: "attention",
                kind: "network",
                title: "重发没有拿到回执",
                detail: "消息可能仍未送达；它留在对话里，稍后可以再核对一次。",
              }),
            )
            return
          }
          markDelivery(messageId, "accepted")
          localSends.current.delete(messageId)
        } catch (e) {
          const accepted = e instanceof AgentSendError ? e.accepted : false
          const rejected = e instanceof AgentSendError ? e.rejected : false
          if (accepted) {
            markDelivery(messageId, "accepted")
            localSends.current.delete(messageId)
          } else if (rejected) {
            markDelivery(messageId, "failed")
          } else {
            markDelivery(messageId, "unconfirmed")
          }
          pushFault(faultFromError(e instanceof AgentSendError ? e.cause : e, { intent: "send" }))
        }
      } finally {
        sendingRef.current = false
      }
    },
    [isStreaming, reconcileDelivery, markDelivery, send, pushFault],
  )

  /** 明确被拒的消息：服务端没有这条，移除本地气泡不是掩盖。原文已在输入框里。 */
  const handleDismissDelivery = useCallback(
    (messageId: string) => {
      setMessages((prev) => prev.filter((message) => message.id !== messageId))
      localSends.current.delete(messageId)
    },
    [setMessages],
  )

  /** 「停止」：上传中就取消上传，生成中就中断流。两者都按用户主动停止处理。 */
  const handleStop = useCallback(() => {
    uploadAbortRef.current?.abort()
    abort()
  }, [abort])

  const handleGoHome = useCallback(() => navigate("/"), [navigate])

  /**
   * 过渡页的第一句：先把介绍收掉，让用户立刻看到自己的工作区。
   * 发送失败时工作区输入框已经挂载，再把原文与附件还回去。
   */
  const handleIntroSend = useCallback(
    async (text: string, files: File[]): Promise<boolean> => {
      markAgentIntroSeen()
      if (status === "anon") {
        // 登录会卸载本页：正文与原始图片先放进交接单，回跳后由输入框恢复。
        // 只存文本会丢掉用户已经附上的眼底照片，登录回来等于白传一次。
        setPendingAgentSend({ text, files })
        navigate("/login?redirect=" + encodeURIComponent(location.pathname + location.search), { replace: true })
        return true
      }
      const threadAtSend = threadIdRef.current
      const userAtSend = userKeyRef.current
      const historyAtSend = historySeq.current
      const belongsToCurrentSession = () =>
        threadIdRef.current === threadAtSend &&
        userKeyRef.current === userAtSend &&
        historySeq.current === historyAtSend
      setIntroLeaving(true)
      if (!prefersReducedMotion()) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(() => {
            introExit.current = null
            resolve()
          }, 140)
          introExit.current = { timer, resolve }
        })
      }
      if (!mounted.current) return true
      setIntroDismissed(true)
      const ok = await handleSend(text, files)
      if (!ok && belongsToCurrentSession()) {
        if (workspaceInputRef.current) workspaceInputRef.current.restore(text, files)
        else pendingIntroRetry.current = { text, files, belongsToCurrentSession }
      }
      // 过渡页的输入区即将卸载，失败回填由工作区处理。
      return true
    },
    [handleSend, location.pathname, location.search, navigate, status],
  )

  const handleIntroCapability = useCallback(
    (id: CapabilityId) => {
      const prompt = capabilityPrompt(id)
      if (id === "image") pickImage(prompt)
      else chatInputRef.current?.prefill(prompt)
    },
    [pickImage],
  )

  /**
   * 重新生成最后一轮。
   *
   * <p>`userMessageId` 为空表示「刚发完、还没有服务端 id」：服务端按本会话最后
   * 一条用户提问解析。生成中的内容照常追加；结束后重读历史，把显示版本与
   * 切换器一起换成服务端的真实状态（而不是本地凑一份）。
   */
  const handleRegenerate = useCallback(
    async (userMessageId: string) => {
      // 与发送同一道同步闸门：isStreaming 是异步状态，上传/刚受理的窗口里
      // 连点会并发起两条流，服务端会留下两份版本、正文交错追加。
      if (isStreaming || sendingRef.current) return
      sendingRef.current = true
      const usedThreadId = threadId
      const reload = () => {
        if (threadIdRef.current === usedThreadId) void loadHistoryMessages(usedThreadId)
      }
      try {
        const outcome = await regenerate(usedThreadId, userMessageId)
        if (outcome.accepted) reload()
      } catch (e) {
        pushFault(faultFromError(e, { intent: "send" }))
        // 已受理但流中断：服务端可能已经留下半截版本，重读历史如实显示。
        if (e instanceof AgentSendError && e.accepted) reload()
      } finally {
        sendingRef.current = false
      }
    },
    [isStreaming, threadId, regenerate, loadHistoryMessages, pushFault],
  )

  /** 切换某一轮显示的回答版本；切完以服务端历史为准重读这一页。 */
  const handleSelectVariant = useCallback(
    async (userMessageId: string, variantId: string) => {
      const usedThreadId = threadId
      try {
        await selectAgentVariant(usedThreadId, userMessageId, variantId)
        if (threadIdRef.current === usedThreadId) await loadHistoryMessages(usedThreadId, undefined, userMessageId)
      } catch (e) {
        pushFault(faultFromError(e, { intent: "load" }))
      }
    },
    [threadId, loadHistoryMessages, pushFault],
  )

  const handleNewChat = useCallback(() => {
    setIntroDismissed(true)
    historySeq.current++
    setHistoryLoading(null)
    setHistoryError(null)
    setOlderHistory(null)
    localSends.current.clear()
    saveThreadId(userKey, "")
    setCurrentThreadId("")
    setThreadId(newId())
    reset()
    setPanelOpen(false)
    setCompactPanelOpen(false)
    // 紧凑档上会话栏是盖住对话的抽屉：选完就收回去，别让用户再手动收一次。
    if (compact) setNavOpen(false)
  }, [reset, userKey, compact])

  const handleSelectHistory = useCallback(
    async (id: string) => {
      setIntroDismissed(true)
      setCurrentThreadId(id)
      setThreadId(id)
      saveThreadId(userKey, id)
      // 本地未发送气泡只属于上一个会话：切走即清，避免把它的重试动作带过来。
      localSends.current.clear()
      setHistoryError(null)
      reset()
      setPanelOpen(false)
      setCompactPanelOpen(false)
      if (compact) setNavOpen(false)
      await loadHistoryMessages(id)
    },
    [reset, userKey, loadHistoryMessages, compact],
  )

  /** 删除/置顶/重命名后刷新列表（Vue 版这里漏绑导致列表不刷新，勿复刻）。 */
  const afterSessionChange = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true)
      try {
        await action()
        await refreshSessions()
        return true
      } catch (e) {
        pushFault(faultFromError(e, { intent: "load" }))
        return false
      } finally {
        setBusy(false)
      }
    },
    [refreshSessions, pushFault],
  )

  const handleDelete = useCallback(
    (id: string) => {
      // 返回值是「服务端真的删掉了」的唯一依据：会话列表据此决定收起确认框，
      // 失败时保留会话与当前选择，不假装成功。
      return afterSessionChange(() => deleteSession(id)).then((ok) => {
        // 删除失败时不清空当前对话——否则会话还在服务端，用户却以为删掉了
        if (ok && id === currentThreadId) handleNewChat()
        return ok
      })
    },
    [afterSessionChange, currentThreadId, handleNewChat],
  )

  const handleBatchDelete = useCallback(
    (ids: string[]) => {
      return afterSessionChange(() => batchDeleteSessions(ids)).then((ok) => {
        if (ok && ids.includes(currentThreadId)) handleNewChat()
        return ok
      })
    },
    [afterSessionChange, currentThreadId, handleNewChat],
  )

  const handleExport = useCallback(
    (id: string, format: "markdown" | "json") => {
      void afterSessionChange(async () => {
        const content = await exportSession(id, format)
        // 文件名只用会话 id，不拼会话标题：标题由首条用户消息生成，可能带症状等隐私文本，
        // 而导出的文件会离开浏览器。规则与用例见 lib/sessionExport。
        const failure = downloadText(content, exportDescriptor(id, format))
        if (failure) {
          pushFault(fault({
            severity: "attention",
            kind: "client",
            title: "导出未完成",
            detail: failure,
          }))
        }
      })
    },
    [afterSessionChange, pushFault],
  )

  // 子组件的 memo 依赖：这些回调必须引用稳定，否则 SessionList / MessageList
  // 每片 token 都会因为收到新 props 而整棵重渲染。
  const handleSelectSession = useCallback(
    (id: string) => void handleSelectHistory(id),
    [handleSelectHistory],
  )
  const handleRenameSession = useCallback(
    (id: string, title: string) => afterSessionChange(() => updateSessionTitle(id, title)),
    [afterSessionChange],
  )
  const handleTogglePinSession = useCallback(
    (id: string, pinned: boolean) =>
      void afterSessionChange(() => updatePinStatus(id, pinned)),
    [afterSessionChange],
  )
  const handleCollapseSessions = useCallback(() => setNavCollapsed(true), [])
  const handleCloseNavDrawer = useCallback(() => setNavOpen(false), [])
  const sessionSearchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (introOpen || status === "loading") return
    let frame: number | undefined
    function onShortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return
      const activeDialog = document.activeElement?.closest('[role="dialog"]')
      if (activeDialog && !activeDialog.contains(sessionSearchRef.current)) return
      event.preventDefault()
      if (compact && !navOpen) {
        setNavOpen(true)
      } else {
        setNavCollapsed(false)
        if (frame !== undefined) cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => sessionSearchRef.current?.focus())
      }
    }
    window.addEventListener("keydown", onShortcut)
    return () => {
      window.removeEventListener("keydown", onShortcut)
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, [compact, introOpen, navOpen, status])
  const handleSendText = useCallback((text: string) => void handleSend(text), [handleSend])

  // 会话栏的全部操作打包成一份：桌面侧栏与紧凑档抽屉共用同一份组件。
  const sessionPanel = (
    <SessionList
      sessions={sessions}
      activeId={currentThreadId}
      busy={busy}
      loading={sessionsLoading && sessions.length === 0}
      error={sessionsError}
      hasMore={sessionsHasMore}
      loadingMore={sessionsLoadingMore}
      onLoadMore={() => void loadMoreSessions()}
      onRetry={() => void refreshSessions()}
      onNewChat={handleNewChat}
      onSelect={handleSelectSession}
      onRename={handleRenameSession}
      onDelete={handleDelete}
      onBatchDelete={handleBatchDelete}
      onTogglePin={handleTogglePinSession}
      onExport={handleExport}
      onCollapse={compact ? undefined : handleCollapseSessions}
      onCloseDrawer={compact ? handleCloseNavDrawer : undefined}
      searchRef={sessionSearchRef}
      onBack={handleGoHome}
    />
  )

  // 顶栏标题用真实会话标题；新会话没有标题就写「新对话」，不编号。
  const currentSession = sessions.find((s) => s.sessionId === currentThreadId) ?? null
  const threadTitle =
    currentSession?.title?.trim() || (currentThreadId ? "新对话" : "")

  // 等待态：上传中，或已发送但第一条真实事件还没到。
  const lastMessage = messages[messages.length - 1]
  const awaitingFirstEvent =
    isStreaming && messages.length > 0 && lastMessage?.type === "user"
  const waiting = uploading
    ? { active: true, label: "正在上传图片" }
    : { active: awaitingFirstEvent, label: "正在接收回复" }

  const resourcePanel = (
    <ResourcePanel
      open
      resources={resources}
      session={currentSession}
      onClose={closePanel}
      onPreviewImage={setPreviewUrl}
      onLocate={locateResource}
      focus={citeFocus}
    />
  )

  const lastPreviewUrl = useLastNonNull(previewUrl || null)
  const previewDialog = (
    <Dialog
      open={Boolean(previewUrl)}
      title="图片预览"
      onClose={() => setPreviewUrl("")}
      className="agent-preview"
      backdropClassName="agent-preview__backdrop"
    >
      <button
        type="button"
        className="agent-preview__close"
        aria-label="关闭预览"
        onClick={() => setPreviewUrl("")}
      >
        <X size={16} strokeWidth={2} aria-hidden="true" />
      </button>
      {lastPreviewUrl ? (
        <>
          <img src={lastPreviewUrl} alt="预览" />
          <a className="agent-preview__open" href={lastPreviewUrl} target="_blank" rel="noreferrer">
            原图 ↗
          </a>
        </>
      ) : null}
    </Dialog>
  )

  if (status === "loading") {
    return (
      <div className="is-field is-brand-page agent-page">
        <main id="main-content" tabIndex={-1} className="agent-viewport agent-viewport--solo">
          <IrisPageLoading title="正在核对登录状态" hint="正在准备对话工作区，请稍候。" />
        </main>
      </div>
    )
  }

  // 未登录不拦页面：先把界面给出来，等真的调 agent 接口拿到 40100/40101
  // 再由路由层跳登录页（带回跳地址）。
  return (
    <div className={`is-field is-brand-page agent-page${introOpen ? " is-intro" : ""}`}>
      {introOpen ? (
        <AgentIntro
          composer={
            <ChatInput
              ref={chatInputRef}
              disabled={false}
              streaming={isStreaming}
              uploading={uploading}
              draftKey={threadId}
              onSend={handleIntroSend}
              onStop={handleStop}
            />
          }
          onBack={handleGoHome}
          onSelectCapability={handleIntroCapability}
          leaving={introLeaving}
        />
      ) : (
        <>
          <main id="main-content" tabIndex={-1} className="agent-viewport">
            <div
              className={`agent-workspace${compact ? " is-compact" : ""}${
                !compact && navCollapsed ? " is-nav-collapsed" : ""
              }${panelVisible && !compact ? " is-rail-open" : ""}`}
            >
              {/* 桌面：会话导航常驻左栏（收起靠宽度动画，从 DOM 摘掉会让
                  中栏自动排进左列而塌成窄条）。紧凑档：改抽屉，见下。 */}
              {!compact ? (
                <div className={`agent-nav${navCollapsed ? " is-collapsed" : ""}`}>
                  {sessionPanel}
                </div>
              ) : null}

              <div className="agent-main">
                <MessageList
                  key={threadId}
                  messages={messages}
                  resources={resources}
                  loading={historyLoading === "latest"}
                  loadingOlder={historyLoading === "older"}
                  onLoadOlder={olderHistory?.threadId === threadId && historyLoading !== "latest"
                    ? () => void loadHistoryMessages(threadId, olderHistory.cursor)
                    : undefined}
                  streaming={isStreaming}
                  waiting={waiting}
                  title={threadTitle}
                  onSend={handleSendText}
                  onPrefill={prefillPrompt}
                  onPreviewImage={setPreviewUrl}
                  onPickImage={pickImage}
                  onCite={focusCitation}
                  onRegenerate={(userMessageId) => void handleRegenerate(userMessageId)}
                  onSelectVariant={(userMessageId, variantId) =>
                    void handleSelectVariant(userMessageId, variantId)
                  }
                  onRetryDelivery={(messageId) => void handleRetryDelivery(messageId)}
                  onDismissDelivery={handleDismissDelivery}
                  loadError={historyError}
                  onRetryLoad={() => void loadHistoryMessages(threadId)}
                  headLeft={
                    <>
                      {compact ? (
                        <button
                          type="button"
                          className="agent-iconbtn"
                          onClick={() => setNavOpen(true)}
                          aria-label="打开会话列表"
                          title="会话列表"
                        >
                          <Menu size={18} strokeWidth={2} aria-hidden="true" />
                        </button>
                      ) : navCollapsed ? (
                        <button
                          type="button"
                          className="agent-iconbtn"
                          onClick={() => setNavCollapsed(false)}
                          aria-label="展开会话栏"
                          title="展开会话栏"
                        >
                          <Menu size={18} strokeWidth={2} aria-hidden="true" />
                        </button>
                      ) : null}
                      {status === "anon" ? (
                        <span className="agent-anon">未登录 · 发送时将引导登录</span>
                      ) : null}
                    </>
                  }
                  headRight={
                    <button
                      type="button"
                      className={`agent-iconbtn${panelVisible ? " is-active" : ""}`}
                      onClick={togglePanel}
                      aria-expanded={panelVisible}
                      aria-label="资源面板"
                      title="资源面板"
                    >
                      <PanelRight size={18} strokeWidth={2} aria-hidden="true" />
                      {countResources(resources) > 0 ? (
                        <span key={countResources(resources)} className="agent-iconbtn__badge iris-badge-pop">
                          {countResources(resources)}
                        </span>
                      ) : null}
                    </button>
                  }
                />

                <div className="agent-composer">
                  <ChatInput
                    ref={attachWorkspaceInput}
                    disabled={false}
                    streaming={isStreaming}
                    uploading={uploading}
                    draftKey={threadId}
                    onSend={handleSend}
                    onStop={handleStop}
                  />
                </div>
              </div>

              {/* 桌面：资源面板是右侧常驻栏；紧凑档：改抽屉。 */}
              {!compact && panelVisible ? (
                <div className="agent-rail">{resourcePanel}</div>
              ) : null}
            </div>
          </main>

          {/* 紧凑档抽屉：会话导航 */}
          {compact ? (
            <Dialog
              open={navOpen}
              title="会话"
              onClose={() => setNavOpen(false)}
              className="agent-drawer is-left"
              initialFocus={sessionSearchRef}
            >
              {sessionPanel}
            </Dialog>
          ) : null}

          {/* 紧凑档资源面板：始终挂载由 open 控制进出场动画，预览作为子弹窗共用焦点与 Esc 层级。 */}
          {compact ? (
            <Dialog
              open={compactPanelOpen}
              title="资源面板"
              onClose={() => setCompactPanelOpen(false)}
              className="agent-drawer is-right"
            >
              {resourcePanel}
              {compactPanelOpen ? previewDialog : null}
            </Dialog>
          ) : null}
          {(!compact || !compactPanelOpen) ? previewDialog : null}
        </>
      )}
    </div>
  )
}
