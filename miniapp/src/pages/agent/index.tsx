import { Button, Image, Input, ScrollView, Text, View } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getAgentHistory,
  listAgentSessions,
  listMyDiagnoses,
  type AgentSession,
  type DiagnosisSummary,
  type ResourceRef,
} from '@/lib/api'
import {
  collectHistoryCitations,
  prependHistoryItems,
  toChatItems,
  type ChatItem as HistoryItem,
} from '@/lib/agentHistory'
import { ensureLogin } from '@/lib/auth'
import { LoginRequiredState } from '@/components/Feedback'
import { documentCitationMap, renderCitationText } from '@/lib/citations'
import { streamAgentChat, type AgentStreamHandle } from '@/lib/agentStream'
import { recordHeadline, severityRisk } from '@/lib/domain'
import { dayLabel, splitCreateTime } from '@/lib/recordFormat'
import './index.scss'

const THREAD_KEY = 'iris.miniapp.threadId'
const PREVIEW_SESSION_COUNT = 2

interface ChatItem extends HistoryItem {
  pending?: boolean
  /** 患者手动停了生成：已出的半截不是完整回答。 */
  stopped?: boolean
  /** 流式中断/出错：已出的半截不是完整回答，需要标明并给「重新回答」。 */
  interrupted?: boolean
  /** 本条回答对应的用户问题（中断后重新回答要重发它）。 */
  question?: string
  /** 本条回答可核验的证据：证据键 → 文档标题。 */
  citations?: Map<string, string>
}

const NO_CITATIONS: Map<string, string> = new Map()

/** 首屏的建议问题：点一下只是把问题放进输入框，不替患者发出去。 */
const CHIPS: { label: string; question: string }[] = [
  { label: '结果怎么看', question: '这次判读的结果应该怎么看？' },
  { label: '多久复查', question: '这种情况多久需要复查一次？' },
  { label: '要注意什么', question: '平时需要特别注意什么？' },
]

function newThreadId(): string {
  return `mp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function ensureThreadId(): string {
  const stored = Taro.getStorageSync<string>(THREAD_KEY)
  if (typeof stored === 'string' && stored) return stored
  const created = newThreadId()
  Taro.setStorageSync(THREAD_KEY, created)
  return created
}

function mergeCitations(
  base: Map<string, string> | undefined,
  next: Map<string, string>,
): Map<string, string> {
  const merged = new Map(base ?? NO_CITATIONS)
  for (const [key, title] of next) merged.set(key, title)
  return merged
}

export default function AgentPage() {
  const [messages, setMessages] = useState<ChatItem[]>([])
  const [sessions, setSessions] = useState<AgentSession[]>([])
  const [showAllSessions, setShowAllSessions] = useState(false)
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [fault, setFault] = useState('')
  // 「请重试」必须有真能用的重试控件：历史读失败的重试入口单独存着。
  const [faultRetry, setFaultRetry] = useState<(() => void) | null>(null)
  // 登录态失效：共享文案 + 「重新登录」，不给注定失败的「重试」。
  const [loginRequired, setLoginRequired] = useState(false)
  // 最近一次判读：首屏的上下文卡（问的就是这一条）。
  const [latest, setLatest] = useState<DiagnosisSummary | null>(null)
  // 历史分页：'latest' = 首屏读当前会话；'older' = 往前翻一页。
  const [historyLoading, setHistoryLoading] = useState<'latest' | 'older' | null>(null)
  const [olderHistory, setOlderHistory] = useState<{ threadId: string; cursor: string } | null>(null)
  const [olderFault, setOlderFault] = useState('')
  const handleRef = useRef<AgentStreamHandle | null>(null)
  // 历史请求序号：晚到的旧会话历史不能盖掉当前会话（与 web 端同一口径）。
  const historySeq = useRef(0)

  /**
   * 读一段历史。
   *
   * @param beforeId 给了就是往前翻一页（游标），不给就是读当前会话的最新一段。
   */
  const loadHistory = useCallback(async (threadId: string, beforeId?: string, restoring = false) => {
    const seq = ++historySeq.current
    const isCurrent = () => seq === historySeq.current && Taro.getStorageSync<string>(THREAD_KEY) === threadId
    setHistoryLoading(beforeId ? 'older' : 'latest')
    setOlderFault('')
    try {
      let cursor = beforeId
      let history = await getAgentHistory(threadId, cursor)
      let items = toChatItems(history)
      // 一整页可能只有推理、工具事件或摘要。继续找患者可见的问答。
      while (isCurrent() && items.length === 0 && history.hasMore && history.nextCursor
        && history.nextCursor !== cursor) {
        cursor = history.nextCursor
        history = await getAgentHistory(threadId, cursor)
        items = toChatItems(history)
      }
      if (!isCurrent()) return
      const citations = collectHistoryCitations(history)
      const withCitations = items.map((item) => ({ ...item, citations: citations.get(item.id) }))
      setOlderHistory(history.hasMore && history.nextCursor ? { threadId, cursor: history.nextCursor } : null)
      if (beforeId) {
        setMessages((current) => prependHistoryItems(current, withCitations))
      } else {
        setMessages(withCitations)
        setFaultRetry(null)
      }
      if (history.uncommittedTerminal) setFault('有消息尚未保存，这段历史可能不完整')
    } catch {
      if (!isCurrent()) return
      if (beforeId) setOlderFault('更早消息加载失败，请重试')
      else if (!restoring) {
        setFault('历史对话加载失败，请重试')
        setFaultRetry(() => void loadHistory(threadId))
      }
    } finally {
      if (seq === historySeq.current) setHistoryLoading(null)
    }
  }, [])

  useEffect(() => {
    let alive = true
    const restore = async () => {
      const stored = Taro.getStorageSync<string>(THREAD_KEY)
      if (typeof stored !== 'string' || !stored) return
      await loadHistory(stored, undefined, true)
    }
    const loadSessions = async () => {
      try {
        const list = await listAgentSessions()
        if (!alive) return
        setSessions(list)
      } catch {
        // 历史列表拿不到不影响当前对话，静默跳过。
      }
    }
    void restore()
    void loadSessions()
    return () => {
      alive = false
      historySeq.current++
      handleRef.current?.abort()
    }
  }, [loadHistory])

  // 最近一次判读：进页面读一条，用来铺首屏的上下文卡。
  const latestSeq = useRef(0)
  useDidShow(() => {
    const seq = ++latestSeq.current
    void listMyDiagnoses(1, 1)
      .then((page) => {
        if (seq !== latestSeq.current) return
        setLatest(page.records[0] ?? null)
      })
      .catch(() => {
        // 读不到最近判读就不铺这张卡，不影响提问。
      })
  })

  async function refreshSessions() {
    try {
      setSessions(await listAgentSessions())
    } catch {
      // 列表刷新失败不影响当前对话。
    }
  }

  function startNewSession() {
    handleRef.current?.abort()
    handleRef.current = null
    // 让在途的历史请求作废：否则它回来后会把上一个会话的消息写进新会话。
    historySeq.current++
    setHistoryLoading(null)
    setOlderHistory(null)
    setOlderFault('')
    setStreaming(false)
    setFault('')
    setFaultRetry(null)
    setLoginRequired(false)
    setMessages([])
    setShowAllSessions(false)
    Taro.setStorageSync(THREAD_KEY, newThreadId())
  }

  /** 从历史列表切到某个会话：换 threadId 并恢复它的消息。 */
  async function openSession(sessionId: string) {
    if (streaming) return
    handleRef.current?.abort()
    handleRef.current = null
    historySeq.current++
    setFault('')
    setFaultRetry(null)
    setLoginRequired(false)
    setOlderHistory(null)
    setMessages([])
    Taro.setStorageSync(THREAD_KEY, sessionId)
    await loadHistory(sessionId)
  }

  /** 把一条流挂到某条助手气泡上：分片追加正文、证据并入、结束/出错各归各的位。 */
  function startStream(assistantId: string, question: string) {
    handleRef.current = streamAgentChat(
      { message: question, threadId: ensureThreadId() },
      {
        onChunk: (chunk) => {
          if (!chunk.content) return
          setMessages((prev) =>
            prev.map((item) =>
              item.id === assistantId ? { ...item, content: item.content + chunk.content } : item,
            ),
          )
        },
        // 检索到的证据挂在这一条回答上：核验得出来的引用才画得出角标。
        onResources: (resources: ResourceRef[]) => {
          const map = documentCitationMap(resources)
          if (map.size === 0) return
          setMessages((prev) =>
            prev.map((item) =>
              item.id === assistantId ? { ...item, citations: mergeCitations(item.citations, map) } : item,
            ),
          )
        },
        onDone: () => {
          setStreaming(false)
          setMessages((prev) => prev.map((item) => (item.id === assistantId ? { ...item, pending: false } : item)))
          void refreshSessions()
        },
        onError: (errorMessage, kind) => {
          setStreaming(false)
          // 断流/出错的半截不是完整回答：标明「中断」，并给「重新回答」——
          // 登录失效是例外，那种状态下重新回答注定失败，只给「重新登录」。
          setMessages((prev) =>
            prev.map((item) =>
              item.id === assistantId ? { ...item, pending: false, interrupted: true } : item,
            ),
          )
          if (kind === 'auth') {
            setLoginRequired(true)
            setFault('')
            setFaultRetry(null)
          } else {
            setFault(errorMessage)
            setFaultRetry(() => void resend(assistantId))
          }
        },
      },
    )
  }

  async function send() {
    const text = input.trim()
    if (!text || streaming || historyLoading === 'latest') return
    setFault('')
    setFaultRetry(null)
    setLoginRequired(false)

    // 流式请求不经过 request.ts：首启时令牌可能还没换到，先在这里补一次静默登录。
    // 登录没成不清空输入：用户的问题先留在框里，登录回来还能接着发。
    try {
      await ensureLogin()
    } catch {
      setLoginRequired(true)
      return
    }
    // 气泡已加入对话才清空输入；登录失败时上面的分支已经原样保留了草稿。
    setInput('')

    const assistantId = `a-${Date.now()}`
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', content: text },
      { id: assistantId, role: 'assistant', content: '', pending: true, question: text, citations: new Map() },
    ])
    setStreaming(true)
    startStream(assistantId, text)
  }

  /**
   * 中断后重新回答：把同一条问题重发一遍，残缺气泡原地重写。
   * 登录失效时不重发——那只会再撞一次登录墙，走共享的「重新登录」。
   */
  async function resend(assistantId: string) {
    if (streaming || historyLoading === 'latest') return
    const target = messages.find((item) => item.id === assistantId)
    const question = target?.question
    if (!question) return
    setFault('')
    setFaultRetry(null)
    setLoginRequired(false)
    try {
      await ensureLogin()
    } catch {
      setLoginRequired(true)
      return
    }
    setMessages((prev) =>
      prev.map((item) =>
        item.id === assistantId
          ? { ...item, content: '', pending: true, interrupted: false, stopped: false, citations: new Map() }
          : item,
      ),
    )
    setStreaming(true)
    startStream(assistantId, question)
  }

  /** 停止生成：断掉流，已出的半截留下，并如实标成「已停止」。 */
  function stop() {
    handleRef.current?.abort()
    handleRef.current = null
    setStreaming(false)
    setMessages((prev) => prev.map((item) => (item.pending ? { ...item, pending: false, stopped: true } : item)))
  }

  const inThread = messages.length > 0
  const lastId = inThread ? messages[messages.length - 1].id : ''
  const visibleSessions = showAllSessions ? sessions : sessions.slice(0, PREVIEW_SESSION_COUNT)
  const canSend = !streaming && input.trim().length > 0

  return (
    <View className="agent-page">
      <View className="agent-top">
        <View className="dochead">
          <Text className="dochead__title">
            {inThread ? `咨询 · ${messages.length} 条消息` : '咨询 · 眼底问答'}
          </Text>
          {inThread ? (
            <View className="dochead__act" onClick={startNewSession}>
              <Text>新对话</Text>
            </View>
          ) : (
            <Text className="dochead__meta">体验版</Text>
          )}
        </View>
      </View>

      <ScrollView className="agent-scroll" scrollY scrollIntoView={lastId ? `msg-${lastId}` : ''} scrollWithAnimation>
        <View className="agent-inner">
          {historyLoading === 'latest' ? <Text className="mp-note agent-older__note">正在读取历史对话…</Text> : null}

          {olderHistory ? (
            <View className="agent-older">
              <Button
                className="agent-older__btn"
                disabled={historyLoading !== null}
                onClick={() => void loadHistory(olderHistory.threadId, olderHistory.cursor)}
              >
                {historyLoading === 'older' ? '正在加载…' : '加载更早消息'}
              </Button>
              {olderFault ? <View className="mp-fault">{olderFault}</View> : null}
            </View>
          ) : null}

          {!inThread ? (
            <View className="agent-hero">
              <Text className="h-page">可以问我眼科的问题</Text>
              <Text className="lede">AI 回答只能作参考，诊断请听眼科医生的。</Text>

              {latest ? (
                <ContextCard record={latest} onAsk={(question) => setInput(question)} />
              ) : null}

              <View className="chips">
                {CHIPS.map((chip) => (
                  <View className="chip" key={chip.label} onClick={() => setInput(chip.question)}>
                    <Text className="chip__text">{chip.label}</Text>
                  </View>
                ))}
              </View>

              <View className="sect">
                <Text>最近的对话</Text>
                <Text className="sect-n">{sessions.length} 个</Text>
              </View>

              {sessions.length > 0 ? (
                <View className="conv-panel">
                  {visibleSessions.map((session) => (
                    <View
                      className="conv"
                      key={session.sessionId}
                      onClick={() => void openSession(session.sessionId)}
                    >
                      <View className="conv__main">
                        <View className="conv__t">
                          <Text className="conv__title">{session.title || '未命名对话'}</Text>
                          <Text className="conv__n">
                            {dayLabel(session.updatedTime)}
                            {typeof session.messageCount === 'number' ? ` · ${session.messageCount} 条消息` : ''}
                          </Text>
                        </View>
                        {session.lastMessage ? <Text className="conv__s">{session.lastMessage}</Text> : null}
                      </View>
                      <View className="conv__chevron" />
                    </View>
                  ))}

                  {sessions.length > PREVIEW_SESSION_COUNT ? (
                    <View className="conv-toggle" onClick={() => setShowAllSessions((v) => !v)}>
                      <Text>
                        {showAllSessions ? '收起对话列表' : `查看全部 ${sessions.length} 个对话`}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : (
                <View className="conv-empty">
                  <Text>还没有历史对话，直接在下方输入你的问题即可开始。</Text>
                </View>
              )}
            </View>
          ) : (
            <View className="thread-list">
              {messages.map((item) => (
                <Bubble
                  key={item.id}
                  item={item}
                  onRetry={() => void resend(item.id)}
                  retryDisabled={streaming || loginRequired}
                />
              ))}
            </View>
          )}

          {loginRequired ? (
            <View className="agent-fault">
              <LoginRequiredState
                onRetry={() => {
                  setLoginRequired(false)
                  if (input.trim()) void send()
                }}
              />
            </View>
          ) : fault ? (
            <View className="mp-stack agent-fault">
              <View className="mp-fault">{fault}</View>
              {faultRetry ? (
                <Button className="mp-btn mp-btn--ghost" onClick={faultRetry}>
                  重试
                </Button>
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>

      <View className="agent-bar">
        <Input
          className="agent-input"
          value={input}
          placeholder={inThread ? '接着问…' : '描述你的问题…'}
          placeholderClass="agent-input__ph"
          confirmType="send"
          disabled={streaming || historyLoading === 'latest'}
          onInput={(event) => setInput(event.detail.value)}
          onConfirm={() => void send()}
        />
        {streaming ? (
          <Button className="agent-send agent-send--stop" onClick={stop}>
            <View className="agent-send__sq" />
            <Text>停止</Text>
          </Button>
        ) : (
          <Button
            className={`agent-send${canSend ? ' agent-send--ready' : ' agent-send--idle'}`}
            disabled={!canSend || historyLoading === 'latest'}
            onClick={() => void send()}
          >
            发送
          </Button>
        )}
      </View>
    </View>
  )
}

/** 首屏的上下文卡：最近一次判读。点一下就把相关问题放进输入框。 */
function ContextCard(props: { record: DiagnosisSummary; onAsk: (question: string) => void }) {
  const headline = recordHeadline(props.record)
  const time = splitCreateTime(props.record.createTime)
  const risk = severityRisk(props.record.severity)
  const showSeverity = Boolean(
    headline.outcome === 'classified' &&
      headline.className &&
      headline.severity &&
      headline.severity !== headline.className,
  )
  const question =
    headline.outcome === 'classified'
      ? `我这次的结果是${headline.title}，严重吗？`
      : '我这次的结果没有给出结论，是什么原因？'

  return (
    <View className="ctx" onClick={() => props.onAsk(question)}>
      <View className="ctx-top">
        {props.record.url ? (
          <View className="ctx-img-wrap">
            <Image className="ctx-img" src={props.record.url} mode="aspectFit" />
          </View>
        ) : (
          <View className="ctx-img-wrap ctx-img-wrap--none" />
        )}
        <View className="ctx-m">
          <Text className="ctx-d">
            最近一次判读 · {time ? `${time.md} ${time.hm}`.trim() : '日期未知'}
          </Text>
          <View className="ctx-r">
            <Text className="ctx-r__name">{headline.className ?? headline.title}</Text>
            {showSeverity ? (
              <Text className={`ctx-r__sev is-${risk}`}>{headline.severity}</Text>
            ) : null}
          </View>
          {headline.detail ? <Text className="ctx-sub">{headline.detail}</Text> : null}
        </View>
      </View>
      <View className="ctx-go">
        <Text>就这次结果提问</Text>
        <View className="ctx-arrow" />
      </View>
    </View>
  )
}

/** 一问一答：用户消息靠右收紧，AI 回答以临床单据卡呈现在左侧并内嵌引用与声明。 */
function Bubble(props: { item: ChatItem; onRetry?: () => void; retryDisabled?: boolean }) {
  if (props.item.role === 'user') {
    return (
      <View className="bub bub--user" id={`msg-${props.item.id}`}>
        <View className="user-pill">
          <Text className="user-pill__text">{props.item.content ?? ''}</Text>
        </View>
      </View>
    )
  }

  // 只有 AI 回答才做引用标注：患者自己打的字原样显示，不替他改写。
  const rendered = renderCitationText(props.item.content ?? '', props.item.citations ?? NO_CITATIONS)
  const hasText = rendered.text.trim().length > 0
  const interrupted = Boolean(props.item.interrupted)
  const hasFooter =
    rendered.refs.length > 0 || rendered.unverified > 0 || Boolean(props.item.stopped) || interrupted

  return (
    <View className="bub bub--assistant" id={`msg-${props.item.id}`}>
      <View className="ai-card">
        <View className="ai-card__head">
          <View className="ai-card__id">
            <View className={`ai-card__dot${props.item.pending ? ' is-live' : ''}`} />
            <Text className="ai-card__name">IRIS 助理</Text>
          </View>
          {props.item.pending ? (
            <Text className="ai-card__status is-live">正在回答</Text>
          ) : props.item.stopped ? (
            <Text className="ai-card__status">已停止</Text>
          ) : interrupted ? (
            <Text className="ai-card__status">回答中断</Text>
          ) : hasText ? (
            <Text className="ai-card__status">AI 生成 · 仅供参考</Text>
          ) : null}
        </View>

        <View className="ai-card__body">
          <Text className="ai-card__text">
            {hasText ? rendered.text : props.item.pending ? '正在思考…' : '（没有返回内容）'}
            {props.item.pending ? <Text className="caret" /> : null}
          </Text>
        </View>

        {hasFooter ? (
          <View className="ai-card__foot">
            {rendered.refs.length > 0 ? (
              <View className="refs">
                {rendered.refs.map((ref) => (
                  // 正文里的 [n] 与这里的编号一一对应。
                  <View className="refs__i" key={ref.key}>
                    <Text className="refs__idx">[{ref.n}]</Text>
                    <Text className="refs__t">{ref.title}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            {rendered.unverified > 0 ? (
              <Text className="refs__unv">有 {rendered.unverified} 处引用没能核验</Text>
            ) : null}

            {props.item.stopped ? (
              <Text className="stopped">已停止生成，以上内容未完整输出</Text>
            ) : null}

            {interrupted && !props.item.stopped ? (
              <View className="agent-retry">
                <Text className="stopped">回答中断，以上内容可能不完整</Text>
                {/* 登录失效时这一键必然再撞登录墙：禁用它，只留上方的「重新登录」。 */}
                <Button
                  className="agent-retry__btn"
                  disabled={props.retryDisabled}
                  onClick={props.onRetry}
                >
                  重新回答
                </Button>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  )
}
