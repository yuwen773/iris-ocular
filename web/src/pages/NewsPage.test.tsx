// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

import { listNews, type NewsItem } from "@/lib/api"
import { ThemeProvider } from "@/components/theme-provider"

import { NewsPage } from "./NewsPage"

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    status: "anon",
    user: null,
    signIn: vi.fn(),
    signOut: vi.fn(),
    refresh: vi.fn(),
  }),
}))

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return { ...actual, listNews: vi.fn() }
})

function record(index: number, prefix = "文章"): NewsItem {
  return {
    id: `${prefix}-${index}`,
    title: `${prefix} ${index}`,
    author: "编辑部",
    publishTime: "2026-11-02 09:00:00",
    content: "<p>正文</p>",
  }
}

function pageOf(current: number) {
  return {
    records: Array.from({ length: 9 }, (_, i) => record((current - 1) * 9 + i + 1)),
    total: 27,
    pages: 3,
  }
}

/** 把地址栏的查询串摊给用例：URL 是筛选条件的真源，测试直接看它。 */
function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location-search">{location.search}</span>
}

function currentParams() {
  return new URLSearchParams(screen.getByTestId("location-search").textContent ?? "")
}

function renderPage(entry = "/news") {
  // 每个用例一份新的缓存：否则上一个用例的结果会被当命中，翻页不会重新请求。
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[entry]}>
          <NewsPage />
          <LocationProbe />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

let scrolled: string[] = []

beforeEach(() => {
  scrolled = []
  window.sessionStorage.clear()
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function scrollIntoView(
    this: Element,
  ) {
    scrolled.push(this.className)
  })
  vi.mocked(listNews).mockImplementation(async (query) => pageOf(query?.current ?? 1))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.mocked(listNews).mockReset()
})

describe("NewsPage 换页落点", () => {
  it("点翻页之后回到列表开头——新一页的第一行不该停在屏幕外", async () => {
    renderPage()
    await screen.findByText(/文章 1$/)

    fireEvent.click(screen.getByRole("button", { name: /下一页/ }))
    await screen.findByRole("heading", { name: "文章 10" })

    expect(scrolled).toContain("wrap news")
  })

  it("在第 2 页检索不会把刚用过的检索框滚出视口", async () => {
    renderPage()
    await screen.findByText(/文章 1$/)

    fireEvent.click(screen.getByRole("button", { name: /下一页/ }))
    await screen.findByRole("heading", { name: "文章 10" })
    scrolled.length = 0

    // 检索会把页码重置回第 1 页——但这是检索动作，不是翻页动作，
    // 不能顺手滚一下把检索框推走。
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "白内障" } })
    fireEvent.submit(screen.getByRole("search"))

    await waitFor(() =>
      expect(vi.mocked(listNews).mock.calls.at(-1)?.[0]).toMatchObject({
        current: 1,
        title: "白内障",
      }),
    )
    expect(scrolled).toEqual([])
    expect(currentParams().get("page")).toBeNull()
  })

  it("在第 2 页清除检索同样不滚", async () => {
    renderPage()
    await screen.findByText(/文章 1$/)

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "白内障" } })
    fireEvent.submit(screen.getByRole("search"))
    await waitFor(() => expect(vi.mocked(listNews).mock.calls.at(-1)?.[0]).toMatchObject({ title: "白内障" }))

    // 检索期间分页器会暂时消失（加载态），等它回来再点。
    fireEvent.click(await screen.findByRole("button", { name: /下一页/ }))
    await screen.findByRole("heading", { name: "文章 10" })
    scrolled.length = 0

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } })

    await waitFor(() =>
      expect(vi.mocked(listNews).mock.calls.at(-1)?.[0]).toMatchObject({ current: 1 }),
    )
    expect(scrolled).toEqual([])
    // 清空输入立即回到全部：URL 里不再留检索词与页码。
    expect(currentParams().get("q")).toBeNull()
    expect(currentParams().get("page")).toBeNull()
  })
})

describe("NewsPage 列表状态进 URL", () => {
  it("刷新 / 返回时从 URL 恢复搜索词、排序与页码", async () => {
    renderPage("/news?q=白内障&sort=ascend&page=2")

    await screen.findByRole("heading", { name: "文章 10" })

    expect(vi.mocked(listNews)).toHaveBeenCalledWith(
      expect.objectContaining({ current: 2, sortOrder: "ascend", title: "白内障" }),
    )
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("白内障")
  })

  it("翻页把页码写进 URL", async () => {
    renderPage()
    await screen.findByText(/文章 1$/)

    fireEvent.click(screen.getByRole("button", { name: /下一页/ }))
    await screen.findByRole("heading", { name: "文章 10" })

    expect(currentParams().get("page")).toBe("2")
    expect(vi.mocked(listNews).mock.calls.at(-1)?.[0]).toMatchObject({ current: 2 })
  })

  it("切换排序把排序写进 URL，并回到第 1 页", async () => {
    renderPage("/news?page=2")
    await screen.findByRole("heading", { name: "文章 10" })

    fireEvent.click(screen.getByRole("radio", { name: "最早" }))

    await waitFor(() =>
      expect(vi.mocked(listNews).mock.calls.at(-1)?.[0]).toMatchObject({
        current: 1,
        sortOrder: "ascend",
      }),
    )
    expect(currentParams().get("sort")).toBe("ascend")
    expect(currentParams().get("page")).toBeNull()
  })

  it("输入停顿后自动检索，页码回到第 1 页", async () => {
    renderPage("/news?page=2")
    await screen.findByRole("heading", { name: "文章 10" })

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "白内障" } })

    // 不用提交：停顿后自动查询。默认 waitFor 超时 1s，防抖 300ms。
    await waitFor(
      () =>
        expect(vi.mocked(listNews).mock.calls.at(-1)?.[0]).toMatchObject({
          current: 1,
          title: "白内障",
        }),
      { timeout: 2000 },
    )
    await waitFor(() => expect(currentParams().get("q")).toBe("白内障"))
    expect(currentParams().get("page")).toBeNull()
  })

  it("把当前列表地址留给详情页的回链", async () => {
    renderPage("/news?q=白内障&page=2")
    await screen.findByRole("heading", { name: "文章 10" })

    await waitFor(() =>
      expect(window.sessionStorage.getItem("iris:news:list")).toBe("/news?q=白内障&page=2"),
    )
  })
})

describe("NewsPage 失败与空态", () => {
  it("请求失败显示错误与重试入口，不渲染成「没有资讯」", async () => {
    vi.mocked(listNews).mockRejectedValue(new Error("boom"))
    renderPage()

    expect(await screen.findByText("资讯没能读出来")).toBeTruthy()
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy()
    expect(screen.queryByText("暂无资讯")).toBeNull()
    expect(screen.queryByText(/资讯库里还没有条目/)).toBeNull()
  })

  it("请求成功但没有条目时才显示空态", async () => {
    vi.mocked(listNews).mockResolvedValue({ records: [], total: 0, pages: 0 })
    renderPage()

    expect(await screen.findByText("暂无资讯")).toBeTruthy()
  })
})
