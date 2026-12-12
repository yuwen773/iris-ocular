// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ThemeProvider } from "@/components/theme-provider"
import { LandingPage } from "./LandingPage"

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    status: "anon",
    user: null,
    signIn: vi.fn(),
    signOut: vi.fn(),
    refresh: vi.fn(),
  }),
}))

// 顶栏铃铛有独立用例；本文件不替它打个人接口。
vi.mock("@/components/NotificationBell", () => ({
  NotificationBell: () => null,
}))

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  listNews: vi.fn(),
}))

import { listNews } from "@/lib/api"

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

function renderPage() {
  stubMatchMedia()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter initialEntries={["/"]}>
          <LandingPage />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.mocked(listNews).mockReset()
})

afterEach(cleanup)

describe("LandingPage · 首页长页结构", () => {
  it("首屏、三张任务卡、科研资讯、信任条与判读边界都在", async () => {
    vi.mocked(listNews).mockResolvedValue({ records: [] })
    const { container } = renderPage()

    expect(screen.getByRole("heading", { name: "更清晰地理解眼科影像" })).toBeTruthy()
    // 协作入口受 VITE_COLLABORATION_ENABLED 控制：开与关都是合法配置。
    expect(container.querySelectorAll(".home-task").length).toBeGreaterThanOrEqual(2)
    expect(container.querySelector('.home-task[href="/diagnosis"]')).toBeTruthy()
    expect(container.querySelector('.home-task[href="/agent"]')).toBeTruthy()
    // 资讯区的名字与顶栏一致：科研资讯。
    expect(screen.getByRole("heading", { name: /科研资讯/ })).toBeTruthy()
    expect(screen.getByText("影像保真")).toBeTruthy()
    expect(screen.getByText("证据可追溯")).toBeTruthy()
    // 信任条与判读记录纸都会出现这个词，断的是「至少一处」。
    expect(screen.getAllByText("人工复核").length).toBeGreaterThan(0)
    expect(screen.getByText("隐私与权限")).toBeTruthy()
    expect(screen.getByRole("heading", { name: /当 AI 说不确定/ })).toBeTruthy()
    expect(await screen.findByText(/资讯库里还没有条目/)).toBeTruthy()
  })

  it("示意图与示例记录都标明是示意，不冒充真实结果", async () => {
    vi.mocked(listNews).mockResolvedValue({ records: [] })
    renderPage()
    expect(screen.getByText("示例影像 · 非真实患者")).toBeTruthy()
    expect(screen.getByText(/结构示意/)).toBeTruthy()
    expect(screen.getByText("流程示意 · 非实时结果")).toBeTruthy()
    expect((await screen.findAllByText(/示例 · 非真实患者 · 不构成诊断结论/)).length).toBeGreaterThan(0)
  })
})

describe("LandingPage · 长页章节", () => {
  it("章节按叙事顺序排列：任务 → 输入 → 结构 → 怎么用 → 记录 → Agent → 资讯 → 信任 → 边界 → 开始", async () => {
    vi.mocked(listNews).mockResolvedValue({ records: [] })
    const { container } = renderPage()

    const order = [...container.querySelectorAll("main section[id]")].map((el) => el.id)
    expect(order).toEqual([
      "tasks",
      "input",
      "specimen",
      "how",
      "record",
      "agent",
      "news",
      "trust",
      "bounds",
      "start",
    ])
  })

  it("三段结构、四步流程与八类覆盖都来自真实数据", async () => {
    vi.mocked(listNews).mockResolvedValue({ records: [] })
    const { container } = renderPage()

    expect(container.querySelectorAll(".home-specimen__open")).toHaveLength(3)
    expect(container.querySelectorAll(".home-steps__item")).toHaveLength(4)
    expect(container.querySelectorAll(".home-classes__row")).toHaveLength(8)
    // 段落里的示例读数必须标明不是真实患者。
    expect(container.querySelector(".home-specimen__hint")).toBeTruthy()
    expect(screen.getByRole("heading", { name: "先读一张片子试试" })).toBeTruthy()
  })
})

describe("LandingPage · 资讯区三种状态", () => {
  it("加载中给出可读屏的等待提示", async () => {
    vi.mocked(listNews).mockReturnValue(new Promise(() => {}) as never)
    renderPage()
    expect(await screen.findByText("加载中…")).toBeTruthy()
  })

  it("空列表说清「还没有条目」，不显示一个假的列表", async () => {
    vi.mocked(listNews).mockResolvedValue({ records: [], total: 0 })
    renderPage()
    expect(await screen.findByText(/资讯库里还没有条目/)).toBeTruthy()
  })

  it("失败时给出错误面板与重试入口", async () => {
    vi.mocked(listNews).mockRejectedValue(new Error("boom"))
    renderPage()
    expect(await screen.findByText("资讯没能读出来")).toBeTruthy()
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy()
  })

  it("最多只展示三条真实条目", async () => {
    vi.mocked(listNews).mockResolvedValue({
      records: Array.from({ length: 5 }, (_, index) => ({
        id: String(index + 1),
        title: `第 ${index + 1} 条`,
        publishTime: "2026-12-01 10:00:00",
        content: "<p>正文</p>",
      })),
      total: 5,
    })
    const { container } = renderPage()
    await screen.findByText("第 1 条")
    expect(container.querySelectorAll(".home-news__item")).toHaveLength(3)
    expect(screen.queryByText("第 4 条")).toBeNull()
  })
})
