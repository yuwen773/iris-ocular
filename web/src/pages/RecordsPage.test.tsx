// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { ThemeProvider } from "@/components/theme-provider"
import {
  ApiError,
  type DiagnosisManage,
  type MyDiagnosisStats,
} from "@/lib/api"
import { RecordsPage } from "./RecordsPage"

const sessionState = vi.hoisted(() => ({
  status: "authed" as "authed" | "anon" | "loading",
  user: { id: "u1", userAccount: "u1" } as {
    id?: string
    userAccount?: string
  } | null,
  scope: "u1",
}))

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    status: sessionState.status,
    user: sessionState.user,
    scope: sessionState.scope,
    signIn: vi.fn(),
    signOut: vi.fn(),
    refresh: vi.fn(),
  }),
}))

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return {
    ...actual,
    listMyDiagnoses: vi.fn(),
    getMyStats: vi.fn(),
  }
})

import { getMyStats, listMyDiagnoses } from "@/lib/api"

function record(overrides: Partial<DiagnosisManage> = {}): DiagnosisManage {
  return {
    id: "900000009001",
    result: "青光眼",
    severity: "severe",
    confidence: 0.9,
    classificationProbability: 0.9,
    calibrationStatus: "CALIBRATED",
    patientConclusionAllowed: true,
    reexamineStatus: 0,
    createTime: "2026-12-20 22:28:00",
    requiresReview: true,
    ...overrides,
  }
}

function stats(overrides: Partial<MyDiagnosisStats> = {}): MyDiagnosisStats {
  return {
    total: 128,
    assessed: 112,
    highRisk: 9,
    awaitingReview: 12,
    lastReadAt: "2026-12-20 22:28:00",
    ...overrides,
  }
}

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
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter>
          <RecordsPage />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  sessionState.status = "authed"
  sessionState.user = { id: "u1", userAccount: "u1" }
  sessionState.scope = "u1"
})

afterEach(() => {
  cleanup()
  vi.mocked(listMyDiagnoses).mockReset()
  vi.mocked(getMyStats).mockReset()
})

describe("RecordsPage 统计与服务端筛选", () => {
  it("空档案不渲染统计卡，直接给出第一次判读入口", async () => {
    vi.mocked(listMyDiagnoses).mockResolvedValue({
      records: [],
      total: 0,
      current: 1,
      pages: 0,
    })
    vi.mocked(getMyStats).mockResolvedValue(
      stats({
        total: 0,
        assessed: 0,
        highRisk: 0,
        awaitingReview: 0,
        lastReadAt: null,
      })
    )

    renderPage()

    expect(await screen.findByText("还没有属于你的判读")).toBeTruthy()
    expect(document.querySelector(".records-head__stats")).toBeNull()
  })

  it("服务端统计返回后按全量口径显示三格读数", async () => {
    vi.mocked(listMyDiagnoses).mockResolvedValue({
      records: [record()],
      total: 128,
      current: 1,
      pages: 13,
    })
    vi.mocked(getMyStats).mockResolvedValue(stats())

    renderPage()

    await screen.findAllByText("青光眼")
    const summary =
      document.querySelector(".records-head__stats")?.textContent ?? ""
    expect(summary).toContain("全部记录")
    expect(summary).toContain("128")
    expect(summary).toContain("待人工复核")
    expect(summary).toContain("12")
    expect(summary).toContain("已分级 112 条 · 高风险 9 条")
  })

  it("检索和状态按钮都把真实查询参数传给列表接口", async () => {
    vi.mocked(listMyDiagnoses).mockResolvedValue({
      records: [record()],
      total: 1,
      current: 1,
      pages: 1,
    })
    vi.mocked(getMyStats).mockResolvedValue(stats({ total: 1 }))

    renderPage()
    await screen.findAllByText("青光眼")

    fireEvent.change(screen.getByLabelText("搜索诊断结果"), {
      target: { value: "青光眼" },
    })
    fireEvent.click(screen.getByRole("button", { name: "检索" }))

    await waitFor(() => {
      expect(vi.mocked(listMyDiagnoses).mock.calls.at(-1)?.[0]).toMatchObject({
        current: 1,
        result: "青光眼",
      })
    })

    fireEvent.click(screen.getByRole("button", { name: "待人工复核" }))

    await waitFor(() => {
      expect(vi.mocked(listMyDiagnoses).mock.calls.at(-1)?.[0]).toMatchObject({
        current: 1,
        requiresReview: true,
        result: "青光眼",
      })
    })
  })

  it("筛选无结果时显示可清除的空态", async () => {
    vi.mocked(listMyDiagnoses).mockImplementation((params) =>
      Promise.resolve(
        params?.requiresReview
          ? { records: [], total: 0, current: 1, pages: 0 }
          : { records: [record()], total: 1, current: 1, pages: 1 }
      )
    )
    vi.mocked(getMyStats).mockResolvedValue(stats({ total: 1 }))

    renderPage()
    await screen.findAllByText("青光眼")
    fireEvent.click(screen.getByRole("button", { name: "待人工复核" }))

    expect(await screen.findByText("没有匹配的记录")).toBeTruthy()
    expect(
      screen.getAllByRole("button", { name: "清除筛选" }).length
    ).toBeGreaterThan(0)
  })
})

describe("RecordsPage 台账行", () => {
  it("诊断结果链接到独立报告页，并显示真实记录编号", async () => {
    vi.mocked(listMyDiagnoses).mockResolvedValue({
      records: [record()],
      total: 1,
      current: 1,
      pages: 1,
    })
    vi.mocked(getMyStats).mockResolvedValue(stats({ total: 1 }))

    const { container } = renderPage()
    await screen.findAllByText("青光眼")
    const row = container.querySelector(".records-table__row")
    const link = row?.querySelector<HTMLAnchorElement>(
      "a.records-table__result"
    )

    expect(link?.getAttribute("href")).toBe("/records/900000009001")
    expect(row?.textContent).toContain("#00009001")
  })

  it("拒识记录同时保留 AI 拒识与待人工复核", async () => {
    vi.mocked(listMyDiagnoses).mockResolvedValue({
      records: [
        record({
          id: "9002",
          result: null,
          severity: null,
          confidence: null,
          classificationProbability: null,
          calibrationStatus: null,
          aiRejected: true,
          requiresReview: true,
          abstainReason: "图像质量不足",
        }),
      ],
      total: 1,
      current: 1,
      pages: 1,
    })
    vi.mocked(getMyStats).mockResolvedValue(
      stats({ total: 1, awaitingReview: 1 })
    )

    renderPage()

    expect((await screen.findAllByText("AI 拒识")).length).toBeGreaterThan(0)
    expect(document.querySelector(".records-status")?.textContent).toContain(
      "待人工复核"
    )
    expect(document.querySelector(".records-status")?.textContent).toContain(
      "未申请"
    )
  })

  it("缺少概率字段时写无读数，不冒充模型拒识", async () => {
    vi.mocked(listMyDiagnoses).mockResolvedValue({
      records: [
        record({
          confidence: null,
          classificationProbability: null,
          probability: null,
          calibrationStatus: null,
        }),
      ],
      total: 1,
      current: 1,
      pages: 1,
    })
    vi.mocked(getMyStats).mockResolvedValue(stats({ total: 1 }))

    renderPage()

    expect((await screen.findAllByText("无读数")).length).toBeGreaterThan(0)
    expect(screen.queryByText("AI 拒识")).toBeNull()
  })

  it("更多操作菜单点击后展开，能进入申请复诊", async () => {
    vi.mocked(listMyDiagnoses).mockResolvedValue({
      records: [record()],
      total: 1,
      current: 1,
      pages: 1,
    })
    vi.mocked(getMyStats).mockResolvedValue(stats({ total: 1 }))

    renderPage()
    await screen.findAllByText("青光眼")

    // 列表和卡片视图同时挂载（窄屏固定显示卡片），取表格里的触发器。
    const trigger = screen.getAllByRole("button", {
      name: "更多操作：青光眼",
    })[0]
    fireEvent.click(trigger)

    const menu = await screen.findByRole("menu")
    expect(
      within(menu).getByRole("menuitem", { name: "申请复诊" })
    ).toBeTruthy()
  })

  it("点击日期框会打开原生日期选择器", async () => {
    vi.mocked(listMyDiagnoses).mockResolvedValue({
      records: [record()],
      total: 1,
      current: 1,
      pages: 1,
    })
    vi.mocked(getMyStats).mockResolvedValue(stats({ total: 1 }))

    const showPicker = vi.fn()
    Object.defineProperty(HTMLInputElement.prototype, "showPicker", {
      configurable: true,
      value: showPicker,
    })

    renderPage()
    await screen.findAllByText("青光眼")

    fireEvent.click(screen.getByLabelText("判读开始日期"))
    expect(showPicker).toHaveBeenCalledTimes(1)

    delete (HTMLInputElement.prototype as { showPicker?: () => void })
      .showPicker
  })

  it("有影像时点放大打开预览弹窗", async () => {
    vi.mocked(listMyDiagnoses).mockResolvedValue({
      records: [record({ url: "/fundus-demo.jpg" })],
      total: 1,
      current: 1,
      pages: 1,
    })
    vi.mocked(getMyStats).mockResolvedValue(stats({ total: 1 }))

    renderPage()
    await screen.findAllByText("青光眼")

    fireEvent.click(screen.getByRole("button", { name: "放大查看青光眼影像" }))

    const dialog = await screen.findByRole("dialog", { name: "影像预览" })
    const image = dialog.querySelector("img")
    expect(image?.getAttribute("src")).toBe("/fundus-demo.jpg")
    expect(image?.getAttribute("alt")).toBe("青光眼的眼底影像")
  })
})

describe("RecordsPage 身份闸门", () => {
  it("匿名时不发个人请求，并给出登录入口", async () => {
    sessionState.status = "anon"
    sessionState.user = null
    vi.mocked(getMyStats).mockRejectedValue(new ApiError(401, "未登录"))

    renderPage()

    expect(await screen.findByText("登录后才能查看判读记录")).toBeTruthy()
    expect(listMyDiagnoses).not.toHaveBeenCalled()
    expect(getMyStats).not.toHaveBeenCalled()
  })
})
