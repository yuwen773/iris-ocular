// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { ThemeProvider } from "@/components/theme-provider"
import {
  ApiError,
  generateTitle,
  getChatHistory,
  getSessions,
  type AgentSessionVO,
  type ChatHistoryVO,
} from "@/lib/api"
import { AgentSendError, type SendOutcome } from "@/lib/agentStream"
import { setPendingAgentSend, takePendingAgentSend } from "@/lib/agentPendingSend"
import { AGENT_INTRO_SEEN_KEY } from "@/lib/agentIntro"
import { AgentPage } from "./AgentPage"

const sessionState = vi.hoisted(() => ({
  status: "anon" as string,
  user: null as null | { id: number; userAccount: string },
}))

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    status: sessionState.status,
    user: sessionState.user,
    signIn: vi.fn(),
    signOut: vi.fn(),
    refresh: vi.fn(),
  }),
}))

// 顶栏铃铛有独立用例；本文件不提供 QueryClientProvider。
vi.mock("@/components/NotificationBell", () => ({
  NotificationBell: () => null,
}))

const sendMock = vi.hoisted(() => vi.fn())
// reset 必须整个会话稳定——否则初始化 effect 每次渲染都重跑，历史被反复拉取。
const resetMock = vi.hoisted(() => vi.fn())
const regenerateMock = vi.hoisted(() => vi.fn())
// 让用例在 send 抛错之前往消息表里塞一条「本回合已流出的内容」，
// 用来区分「服务端已受理后失败」与「压根没发出去」两种回滚语义。
const streamControls = vi.hoisted(() => ({ push: (message: unknown) => { void message } }))

vi.mock("@/lib/agentStream", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/agentStream")>()
  const React = await import("react")
  return {
    // 保留 mapHistoryMessage 等真实导出：AgentPage 用它把历史映射成流消息。
    ...actual,
    useAgentStream: () => {
      const [messages, setMessages] = React.useState<unknown[]>([])
      streamControls.push = (message: unknown) => setMessages((prev) => [...prev, message])
      return {
        messages,
        isStreaming: false,
        resources: { images: [], documents: [], links: [] },
        send: sendMock,
        regenerate: regenerateMock,
        abort: vi.fn(),
        pushUser: (message: unknown) => setMessages((prev) => [...prev, message]),
        setMessages,
        reset: resetMock,
      }
    },
  }
})

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return {
    ...actual,
    getSessions: vi.fn().mockResolvedValue([]),
    getChatHistory: vi.fn(),
    generateTitle: vi.fn().mockResolvedValue(true),
  }
})

// 上传器可控：上传耗时是「发送互斥」唯一能观察到的窗口。
const uploadFilesMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/agentUpload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/agentUpload")>()
  return {
    ...actual,
    createAgentUploader: () => ({
      uploadFiles: uploadFilesMock,
      commitSuccess: vi.fn(),
      commitFailure: vi.fn(),
      commitUnknown: vi.fn(),
    }),
  }
})

const originalRandomUUID = globalThis.crypto.randomUUID

beforeEach(() => {
  // 除首次过渡页用例外，页面用例默认直接进入工作区；介绍本身有独立断言。
  localStorage.setItem(AGENT_INTRO_SEEN_KEY, "1")
  // 默认：拿到 2xx 响应头、跑完整条流。`send` 的返回值是 `SendOutcome`，
  // 不是 undefined——页面据它决定要不要写回会话 id、生成标题。
  sendMock.mockReset()
  sendMock.mockResolvedValue({ accepted: true, aborted: false, abortedBy: null })
  regenerateMock.mockReset()
  regenerateMock.mockResolvedValue({ accepted: true, aborted: false, abortedBy: null })
  // 标题生成按用例断言「有没有被触发」，必须逐例清零
  vi.mocked(generateTitle).mockClear()
})

afterEach(() => {
  cleanup()
  sessionState.status = "anon"
  sessionState.user = null
  localStorage.clear()
  // 输入区草稿存在 sessionStorage：不清的话上一条用例的草稿会带进下一条，
  // 输入框一开场就有字，占位符查不到。
  sessionStorage.clear()
  takePendingAgentSend()
  vi.mocked(getSessions).mockResolvedValue([])
  vi.mocked(getChatHistory).mockReset()
  Object.defineProperty(globalThis.crypto, "randomUUID", {
    value: originalRandomUUID,
    configurable: true,
  })
})

/**
 * 当前时间 → 带偏移的 ISO 串（新契约）。
 *
 * <p>旧契约的无偏移串被统一按 UTC 解释，用本地墙上时间去拼会凭空早 8 小时，
 * 核对逻辑里的时间门槛会把「刚刚」判成旧消息。
 */
function nowStamp(): string {
  return new Date().toISOString()
}

/** jsdom 没有 matchMedia——主题探测要用。 */
function stubMatchMedia() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}

describe("AgentPage 未登录", () => {
  it("首次进入先显示过渡页，发出第一句后原地进入工作区", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    localStorage.removeItem(AGENT_INTRO_SEEN_KEY)
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    expect(screen.getByRole("heading", { name: "你好，我是 Iris" })).toBeTruthy()
    expect(screen.getByText("示意 · 非真实患者")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /跳过介绍/ })).toBeNull()

    const textarea = screen.getByPlaceholderText(/Enter 发送/) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "第一句" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText("示意 · 非真实患者")).toBeNull())
    expect(await screen.findByText("第一句")).toBeTruthy()
    expect(localStorage.getItem(AGENT_INTRO_SEEN_KEY)).toBe("1")
  })

  it("先展示界面，不直接把人踢去登录页", () => {
    stubMatchMedia()
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
            <Route path="/login" element={<div>登录页</div>} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )
    // 界面在，欢迎屏可见
    expect(screen.getByRole("heading", { name: "你好，我是 Iris" })).toBeTruthy()
    expect(screen.queryByText("登录页")).toBeNull()
  })

  it("登录回来后把登录前写的第一个问题还给输入框", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    setPendingAgentSend({ text: "登录前写的问题", files: [] })
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    expect(await screen.findByDisplayValue("登录前写的问题")).toBeTruthy()
  })

  it("首次发送时切换会话，旧上传失败不回填到新会话", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    localStorage.removeItem(AGENT_INTRO_SEEN_KEY)
    stubMatchMedia()
    let failUpload!: (reason: Error) => void
    uploadFilesMock.mockReturnValueOnce(new Promise((_, reject) => { failUpload = reject }))

    const { container } = render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const intro = await screen.findByPlaceholderText(/Enter 发送/)
    const file = new File(["x"], "fundus.jpg", { type: "image/jpeg" })
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } })
    fireEvent.change(intro, { target: { value: "旧会话的问题" } })
    fireEvent.keyDown(intro, { key: "Enter" })
    await waitFor(() => expect(container.querySelector(".agent-workspace textarea")).toBeTruthy())
    fireEvent.click(screen.getByRole("button", { name: "新对话" }))
    const composer = container.querySelector<HTMLTextAreaElement>(".agent-workspace textarea")!
    fireEvent.change(composer, { target: { value: "新会话草稿" } })
    await act(async () => failUpload(new Error("fixture upload failure")))

    expect(composer.value).toBe("新会话草稿")
    expect(screen.queryByRole("button", { name: "移除 fundus.jpg" })).toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it("收起会话栏后左栏折叠（常驻 DOM + 宽度动画），对话区不被压窄", () => {
    stubMatchMedia()
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
            <Route path="/login" element={<div>登录页</div>} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )
    fireEvent.click(screen.getByRole("button", { name: "收起会话栏" }))

    const layout = document.querySelector(".agent-workspace")!
    expect(layout.className).toContain("is-nav-collapsed")
    // 会话栏常驻 DOM，只是折叠——移除会让中栏自动排进左列而塌成窄条
    expect(document.querySelector(".agent-nav.is-collapsed")).toBeTruthy()
    expect(document.querySelector(".agent-sessions")).toBeTruthy()
    // 左上角恢复钮组在
    expect(screen.getByRole("button", { name: "展开会话栏" })).toBeTruthy()
    // 再展开，侧栏回来
    fireEvent.click(screen.getByRole("button", { name: "展开会话栏" }))
    expect(document.querySelector(".agent-nav.is-collapsed")).toBeNull()
    expect(document.querySelector(".agent-sessions")).toBeTruthy()
  })

  it("切换会话后旧历史不落到新会话", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    const session = (id: string, title: string): AgentSessionVO => ({
      sessionId: id,
      title,
      lastMessage: "",
      messageCount: 1,
      summaryContent: "",
      createdTime: "2026-11-08 10:00:00",
      updatedTime: "2026-11-08 10:00:00",
    })
    vi.mocked(getSessions).mockResolvedValue([session("A", "会话 A"), session("B", "会话 B")])

    const deferred = () => {
      let resolve!: (value: ChatHistoryVO) => void
      const promise = new Promise<ChatHistoryVO>((r) => {
        resolve = r
      })
      return { promise, resolve }
    }
    const historyA = deferred()
    const historyB = deferred()
    vi.mocked(getChatHistory).mockImplementation((id) =>
      id === "A" ? historyA.promise : historyB.promise,
    )
    const history = (content: string): ChatHistoryVO => ({
      messages: [
        { id: "1", role: "ASSISTANT", subType: "", content, isSummary: false, createdTime: "2026-11-08 10:00:00" },
      ],
      hasMore: false,
      nextCursor: null,
      hasNewer: false,
      newerCursor: null,
    })

    stubMatchMedia()
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    // A 的请求先发出、B 的请求后发出——但 A 晚到，不能覆盖已经显示的 B。
    // 行按钮的可访问名以标题开头；行级操作钮是「会话操作：…」，这里按前缀区分。
    fireEvent.click(await screen.findByRole("button", { name: /^会话 A/ }))
    fireEvent.click(await screen.findByRole("button", { name: /^会话 B/ }))
    await act(async () => historyB.resolve(history("B 的新消息")))
    expect(await screen.findByText("B 的新消息")).toBeTruthy()

    await act(async () => historyA.resolve(history("A 的旧消息")))
    expect(screen.queryByText("A 的旧消息")).toBeNull()
    expect(screen.getByText("B 的新消息")).toBeTruthy()
  })

  it("更早一页有序接到开头，切换会话后丢弃在途的旧页", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    const session = (sessionId: string): AgentSessionVO => ({
      sessionId, title: `会话 ${sessionId}`, lastMessage: "", messageCount: 101,
      summaryContent: "", createdTime: nowStamp(), updatedTime: nowStamp(),
    })
    const page = (id: string, content: string, nextCursor: string | null): ChatHistoryVO => ({
      messages: [{ id, role: "USER", subType: "", content, isSummary: false, createdTime: nowStamp() }],
      hasMore: nextCursor !== null,
      nextCursor,
      hasNewer: false,
      newerCursor: id,
    })
    const latestCursor = "2120565650562129924"
    const olderCursor = "2120565650562129923"
    let resolveOldPage!: (value: ChatHistoryVO) => void
    const inFlight = new Promise<ChatHistoryVO>((resolve) => { resolveOldPage = resolve })
    vi.mocked(getSessions).mockResolvedValue([session("A"), session("B")])
    vi.mocked(getChatHistory)
      .mockResolvedValueOnce(page(latestCursor, "A 最近的消息", latestCursor))
      .mockResolvedValueOnce(page(olderCursor, "A 更早的消息", olderCursor))
      .mockReturnValueOnce(inFlight)
      .mockResolvedValueOnce(page("2120565650562129930", "B 最近的消息", null))

    stubMatchMedia()
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )
    fireEvent.click(await screen.findByRole("button", { name: /^会话 A/ }))
    const recent = await screen.findByText("A 最近的消息")
    fireEvent.click(screen.getByRole("button", { name: "加载更早消息" }))
    const older = await screen.findByText("A 更早的消息")
    expect(older.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(getChatHistory).toHaveBeenLastCalledWith("A", latestCursor, 100)
    expect(screen.queryByText(/条新消息/)).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "加载更早消息" }))
    expect(getChatHistory).toHaveBeenLastCalledWith("A", olderCursor, 100)
    fireEvent.click(screen.getByRole("button", { name: /^会话 B/ }))
    expect(await screen.findByText("B 最近的消息")).toBeTruthy()
    await act(async () => resolveOldPage(page("2120565650562129922", "A 迟到的旧消息", null)))
    expect(screen.queryByText("A 迟到的旧消息")).toBeNull()
    expect(screen.queryByRole("button", { name: "加载更早消息" })).toBeNull()
  })

  it("非安全上下文没有 crypto.randomUUID 时也能发送", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    // 内网 http 部署下 crypto.randomUUID 不存在——发消息不能因此崩掉。
    Object.defineProperty(globalThis.crypto, "randomUUID", {
      value: undefined,
      configurable: true,
    })
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "没有 randomUUID" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
  })

  it("发送失败但没拿到服务端回执：保留气泡并标「送达未确认」", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    // 没有 2xx 响应头 ≠ 服务端没收到：请求可能已经落库，只是响应没回来。
    // 这时撤回气泡会导致「界面没有提问、服务端有记录」，重试还会再写一条。
    sendMock.mockRejectedValueOnce(new Error("boom"))
    vi.mocked(getChatHistory).mockRejectedValueOnce(new Error("network down"))
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "发不出去的话" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // 气泡留在原地
    await waitFor(() =>
      expect(
        screen.queryAllByText("发不出去的话").filter((node) => node.tagName !== "TEXTAREA"),
      ).toHaveLength(1),
    )
    // 并且诚实地说「送达未确认」——不臆断成发出去了，也不假装没发生
    expect(await screen.findByText(/送达未确认/)).toBeTruthy()
    // 未确认不等于没送达：输入框不回填，避免一句话被发两次；
    // 要重发必须先在气泡上「核对后重试」。
    await waitFor(() => expect(textarea.value).toBe(""))
    expect(await screen.findByRole("button", { name: "核对后重试" })).toBeTruthy()
  })

  it("回执未知时用历史接口核对：服务端已有这条就按已受理处理", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    sendMock.mockRejectedValueOnce(new Error("stream interrupted before headers"))
    // 时间取「刚刚」：核对会排除明显更早的同文消息（用户以前问过一模一样的话），
    // 写死的历史时间在测试跑久了之后会被正确排除掉。
    const stamp = nowStamp()
    vi.mocked(getChatHistory).mockResolvedValueOnce({
      messages: [
        {
          id: "99",
          role: "USER",
          subType: "",
          content: "其实已经落库了",
          isSummary: false,
          createdTime: stamp,
        },
      ],
      hasMore: false,
      nextCursor: null,
      hasNewer: false,
      newerCursor: null,
    })
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "其实已经落库了" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // 核对结果：服务端有这条 → 不再显示「送达未确认」
    await waitFor(() => expect(screen.queryByText(/送达未确认/)).toBeNull())
    expect(
      screen.queryAllByText("其实已经落库了").filter((node) => node.tagName !== "TEXTAREA"),
    ).toHaveLength(1)
  })

  it("最新一页还有更早记录时，仍可核对消息送达", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    sendMock.mockRejectedValueOnce(new Error("stream interrupted before headers"))
    vi.mocked(getChatHistory).mockResolvedValueOnce({
      messages: [
        {
          id: "99",
          role: "USER",
          subType: "",
          content: "看着一样的话",
          isSummary: false,
          createdTime: nowStamp(),
        },
      ],
      hasMore: true,
      nextCursor: "cursor-2",
      hasNewer: false,
      newerCursor: null,
    })
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "看着一样的话" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(getChatHistory).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText(/送达未确认/)).toBeNull())
  })

  it("短会话的最新消息时间吻合时，核对升级为已受理", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    sendMock.mockRejectedValueOnce(new Error("stream interrupted before headers"))
    vi.mocked(getChatHistory).mockResolvedValueOnce({
      messages: [
        {
          id: "100",
          role: "USER",
          subType: "",
          content: "真的发上去了",
          isSummary: false,
          createdTime: nowStamp(),
        },
      ],
      hasMore: false,
      nextCursor: null,
      hasNewer: false,
      newerCursor: null,
    })
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "真的发上去了" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText(/送达未确认/)).toBeNull())
  })

  it("切走会话导致的中止：不回填草稿，免得旧会话的原文发到新会话", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    // abortedBy 区分「用户按停止」（草稿留给重试）与「会话被切走」（别把旧原文
    // 倒进新会话的输入框）——两者都是 aborted，界面反应必须相反。
    sendMock.mockResolvedValueOnce({ accepted: false, aborted: true, abortedBy: "superseded" })
    vi.mocked(getChatHistory).mockResolvedValue({
      messages: [],
      hasMore: false,
      nextCursor: null,
      hasNewer: false,
      newerCursor: null,
    })
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "旧会话的问题" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/送达未确认/)).toBeTruthy()
    // 草稿不能回填：回车就会把这句话发到当前这个新会话里
    await waitFor(() => expect(textarea.value).toBe(""))
  })

  it("服务端明确拒绝（未登录）：标「未送达」且不再去核对历史", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    // 页面测试把 hook mock 掉了，所以这里要抛真实的 AgentSendError——
    // rejected 由 agentStream 依据 ApiError 码计算。
    sendMock.mockRejectedValueOnce(
      new AgentSendError(false, "会话标识或用户为空", new ApiError(40100, "会话标识或用户为空")),
    )
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "被拒绝的话" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // 明确被拒：气泡标「未送达」，原文放回输入框，且不再查历史。
    expect(await screen.findByText(/未送达/)).toBeTruthy()
    expect(getChatHistory).not.toHaveBeenCalled()
    await waitFor(() => expect(textarea.value).toBe("被拒绝的话"))
  })

  it("已受理后断流：保留用户气泡与半截回答，不制造「没有提问的回答」", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    // 后端先落库用户消息再开流：只要拿到 2xx 响应头，这条提问在服务端就存在。
    // 这里必须抛**真实的** AgentSendError(accepted=true)——普通 Error 的
    // accepted 是 false，测的其实是「受理状态未知」，两者不是一回事。
    sendMock.mockImplementationOnce(
      async (
        _text: string,
        _threadId: string,
        _urls: string[],
        onAccepted?: () => void,
      ) => {
        onAccepted?.()
        streamControls.push({
          id: "assistant-partial",
          type: "assistant",
          content: "先说一半",
          time: "00:00",
        })
        throw new AgentSendError(true, "stream interrupted")
      },
    )
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "已经发出去的话" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // 提问必须留着：撤回会和服务端已落库的那条对不上，重试还会再写一条。
    await waitFor(() =>
      expect(
        screen.queryAllByText("已经发出去的话").filter((node) => node.tagName !== "TEXTAREA"),
      ).toHaveLength(1),
    )
    // 半截回答也留着，界面上是「提问 + 半截回答 + 失败提示」，而不是一条悬空回答。
    expect(
      screen.queryAllByText("先说一半").filter((node) => node.tagName !== "TEXTAREA"),
    ).toHaveLength(1)
    // 响应头已经拿到：这轮确实受理了，不能因为流断掉就说「送达未确认」
    expect(screen.queryByText(/送达未确认/)).toBeNull()
    // 已受理就不该再去核对历史（核对只服务「不知道」的情况）
    expect(getChatHistory).not.toHaveBeenCalled()
  })

  it("响应头到达前被「停止」：不冒充已受理，不清草稿也不生成标题", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    // fetch-event-source 在被 abort 时是 **resolve**，`await send()` 会正常返回。
    // 若把「没抛异常」当成成功，就会把一次根本没拿到响应头的请求标成已受理。
    sendMock.mockResolvedValueOnce({ accepted: false, aborted: true, abortedBy: "user" })
    vi.mocked(getChatHistory).mockResolvedValue({
      messages: [],
      hasMore: false,
      nextCursor: null,
      hasNewer: false,
      newerCursor: null,
    })
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "发到一半停了" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // 诚实停在「送达未确认」：服务端收没收到我们不知道
    expect(await screen.findByText(/送达未确认/)).toBeTruthy()
    // 草稿留着，用户可以自己决定要不要重发
    expect(textarea.value).toBe("发到一半停了")
    // 首条消息也不该触发生成标题——那等于替用户断言这轮成功了
    expect(generateTitle).not.toHaveBeenCalled()
  })

  it("历史晚到：保留本地回合的助手回复，只丢掉重复的那条用户气泡", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    vi.mocked(getSessions).mockResolvedValue([
      {
        sessionId: "A",
        title: "会话 A",
        lastMessage: "",
        messageCount: 1,
        summaryContent: "",
        createdTime: "2026-11-08 10:00:00",
        updatedTime: "2026-11-08 10:00:00",
      } satisfies AgentSessionVO,
    ])

    let resolveHistory!: (value: ChatHistoryVO) => void
    vi.mocked(getChatHistory).mockReturnValueOnce(
      new Promise<ChatHistoryVO>((resolve) => {
        resolveHistory = resolve
      }),
    )
    // 发送挂住，好让「历史请求还没回来时用户又发了一条」这个窗口稳定出现。
    let finishSend!: (value: SendOutcome) => void
    sendMock.mockReturnValueOnce(
      new Promise<SendOutcome>((resolve) => {
        finishSend = resolve
      }),
    )
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    // 切到会话 A：历史请求发出但挂住不返回
    fireEvent.click(await screen.findByRole("button", { name: /^会话 A/ }))
    await waitFor(() => expect(getChatHistory).toHaveBeenCalledTimes(1))

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: "本地这一问" } })
    fireEvent.keyDown(textarea, { key: "Enter" })
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))

    // 本地回合长出一条助手回复（模拟流式内容）
    act(() => {
      streamControls.push({
        id: "assistant-local",
        type: "assistant",
        content: "本地这半句回答",
        time: "00:01",
      })
    })

    // 历史这时才回来，而且这一页**已经包含**刚发的那条用户消息
    await act(async () => {
      resolveHistory({
        messages: [
          {
            id: "h1",
            role: "USER",
            subType: "",
            content: "更早的一问",
            isSummary: false,
            createdTime: "2026-11-18 00:00:00",
          },
          {
            id: "h2",
            role: "USER",
            subType: "",
            content: "本地这一问",
            isSummary: false,
            // 刚落的库：去重带时间门槛，写死旧时间会被正确地判成「以前问过的话」
            createdTime: nowStamp(),
          },
        ],
        hasMore: false,
        nextCursor: null,
        hasNewer: false,
        newerCursor: null,
      })
    })

    // 历史接进来了
    expect(await screen.findByText("更早的一问")).toBeTruthy()
    // 助手回复不能因为合并而消失（只挑用户气泡的老写法会把它扔掉）
    expect(
      screen.queryAllByText("本地这半句回答").filter((node) => node.tagName !== "TEXTAREA"),
    ).toHaveLength(1)
    // 用户气泡也不重复：本地那条与历史最后一条同文，只留一份
    expect(
      screen.queryAllByText("本地这一问").filter((node) => node.tagName !== "TEXTAREA"),
    ).toHaveLength(1)

    await act(async () => {
      finishSend({ accepted: true, aborted: false, abortedBy: null })
    })
  })
})

describe("AgentPage 窄屏", () => {
  /** matchMedia 可控桩：断点判定由测试推动，模拟旋屏/拖窗口。 */
  function stubMatchMediaControlled(initial: boolean) {
    const listeners = new Set<() => void>()
    const state = { matches: initial }
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        get matches() {
          return state.matches
        },
        media: query,
        onchange: null,
        addEventListener: (_: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
    })
    return {
      setMatches(next: boolean) {
        state.matches = next
        listeners.forEach((listener) => listener())
      },
    }
  }

  it("窄屏会话栏默认收起，首屏留给对话区", () => {
    stubMatchMediaControlled(true)
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )
    // 紧凑档：会话导航不再占一列，改由抽屉承载，首屏整块留给对话
    expect(document.querySelector(".agent-nav")).toBeNull()
    expect(screen.getByRole("button", { name: "打开会话列表" })).toBeTruthy()
  })

  it("宽屏会话栏默认展开", () => {
    stubMatchMediaControlled(false)
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )
    expect(document.querySelector(".agent-nav")).toBeTruthy()
    expect(document.querySelector(".agent-nav.is-collapsed")).toBeNull()
  })

  it("跨过断点时跟上：回宽屏自动展开，进窄屏自动收起", async () => {
    const mq = stubMatchMediaControlled(false)
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )
    expect(document.querySelector(".agent-nav")).toBeTruthy()

    await act(async () => {
      mq.setMatches(true)
    })
    expect(document.querySelector(".agent-nav")).toBeNull()
    expect(screen.getByRole("button", { name: "打开会话列表" })).toBeTruthy()

    await act(async () => {
      mq.setMatches(false)
    })
    expect(document.querySelector(".agent-nav")).toBeTruthy()
  })

  it("用户手动展开后不跨断点保持原状；真跨断点时以断点为准", async () => {
    const mq = stubMatchMediaControlled(true)
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )
    // 紧凑档：手动「打开会话列表」把导航拉成抽屉盖在对话上
    fireEvent.click(screen.getByRole("button", { name: "打开会话列表" }))
    expect(document.querySelector(".agent-drawer.is-left")).toBeTruthy()

    // 手动展开后先去宽屏：侧栏以常驻列回来。
    await act(async () => {
      mq.setMatches(false)
    })
    expect(document.querySelector(".agent-nav")).toBeTruthy()
    expect(document.querySelector(".agent-nav.is-collapsed")).toBeNull()

    // 再回窄屏：列消失、以断点为准，不要求用户再手动收一次。
    await act(async () => {
      mq.setMatches(true)
    })
    expect(document.querySelector(".agent-nav")).toBeNull()
  })
})

describe("AgentPage 发送互斥", () => {
  it("上传进行中再触发发送不会并发上传，也不会推第二条用户消息", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    sendMock.mockClear()
    uploadFilesMock.mockClear()

    let resolveUpload!: (value: { urls: string[] }) => void
    uploadFilesMock.mockReturnValueOnce(
      new Promise<{ urls: string[] }>((resolve) => {
        resolveUpload = resolve
      }),
    )
    sendMock.mockResolvedValueOnce({ accepted: true, aborted: false, abortedBy: null })
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const textarea = (await screen.findByPlaceholderText(
      /Enter 发送/,
    )) as HTMLTextAreaElement
    const file = new File(["x"], "fundus.jpg", { type: "image/jpeg" })
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [file] } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(uploadFilesMock).toHaveBeenCalledTimes(1))

    // 上传还没回来：用户消息尚未推入，欢迎屏还在。这时从欢迎屏点一个
    // 引导入口，不能并发再发一条（否则会出现两次上传、两条用户气泡）。
    fireEvent.click(screen.getByRole("button", { name: /描述症状/ }))

    expect(uploadFilesMock).toHaveBeenCalledTimes(1)
    expect(sendMock).not.toHaveBeenCalled()

    await act(async () => {
      resolveUpload({ urls: ["https://cos.example/fundus.jpg"] })
    })

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // 只发了一条，且带的是这一次上传的图片。
    expect(sendMock.mock.calls[0][2]).toEqual(["https://cos.example/fundus.jpg"])
  })

  it("重新生成连点只发一条流：同步闸门挡住第二次", async () => {
    sessionState.status = "authed"
    sessionState.user = { id: 1, userAccount: "tester" }
    // 页面只按本地保存的会话 id 恢复历史（没有就停在欢迎屏）。
    localStorage.setItem("agent_current_thread_id:1", "s-regen")
    // 有一个已保存的会话，页面才会去读它的历史（否则停在欢迎屏）。
    vi.mocked(getSessions).mockResolvedValue([
      {
        sessionId: "s-regen",
        title: "关于版本的会话",
        lastMessage: "上一轮的回答",
        messageCount: 2,
        summaryContent: "",
        createdTime: "2026-11-19 10:00:00",
        updatedTime: "2026-11-19 10:00:01",
      },
    ])
    vi.mocked(getChatHistory).mockResolvedValue({
      messages: [
        {
          id: "11",
          role: "USER",
          subType: "",
          content: "上一轮的问题",
          isSummary: false,
          createdTime: nowStamp(),
          selectedVariantId: "v1",
        },
        {
          id: "12",
          role: "ASSISTANT",
          subType: "text",
          content: "上一轮的回答",
          isSummary: false,
          createdTime: nowStamp(),
          replyToId: "11",
          variantId: "v1",
        },
      ],
      hasMore: false,
      nextCursor: null,
      hasNewer: false,
      newerCursor: null,
    })
    // 第一条流挂起不返回，模拟「已受理、还在生成」的窗口
    let release: (value: unknown) => void = () => {}
    regenerateMock.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    stubMatchMedia()

    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={["/agent"]}>
          <Routes>
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )

    const button = await screen.findByText("重新生成")
    fireEvent.click(button)
    fireEvent.click(button)
    // isStreaming 还是 false 的窗口里，第二次点击也必须被同步闸门挡住：
    // 否则服务端会留下两份版本，正文交错追加。
    expect(regenerateMock).toHaveBeenCalledTimes(1)

    await act(async () => {
      release({ accepted: true, aborted: false, abortedBy: null })
    })
    await waitFor(() => expect(getChatHistory).toHaveBeenCalled())
  })
})
