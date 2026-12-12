// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

import { getNews, listNews, type NewsItem } from "@/lib/api"

import { NewsDetailPage } from "./NewsDetailPage"

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return { ...actual, getNews: vi.fn(), listNews: vi.fn() }
})

function item(id = "42", title = "文章标题"): NewsItem {
  return {
    id,
    title,
    author: "编辑部",
    publishTime: "2026-11-02 09:00:00",
    content: "<p>正文</p>",
  }
}

function renderPage(entry = "/news/42", state?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[{ pathname: entry, state }]}>
        <Routes>
          <Route path="/news/:id" element={<NewsDetailPage />} />
          <Route path="/news" element={<p>资讯列表</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  window.sessionStorage.clear()
  vi.mocked(getNews).mockResolvedValue(item())
  vi.mocked(listNews).mockResolvedValue({ records: [item(), item("43", "另一条资讯")] })
})

afterEach(() => {
  cleanup()
  vi.mocked(getNews).mockReset()
  vi.mocked(listNews).mockReset()
})

describe("NewsDetailPage · 回链", () => {
  it("两处回链是同一个说法，并带着进入前的列表状态", async () => {
    window.sessionStorage.setItem("iris:news:list", "/news?q=白内障&sort=ascend&page=2")
    renderPage()

    await screen.findByRole("heading", { name: "文章标题" })

    const links = screen.getAllByRole("link", { name: /返回科研资讯/ })
    expect(links).toHaveLength(2)
    for (const link of links) {
      expect(link.getAttribute("href")).toBe("/news?q=白内障&sort=ascend&page=2")
    }
    // 旧文案不再出现。
    expect(screen.queryByText(/资讯列表/)).toBeNull()
    expect(screen.queryByText(/返回资讯列表/)).toBeNull()
  })

  it("没有列表快照时回默认的 /news", async () => {
    renderPage()

    await screen.findByRole("heading", { name: "文章标题" })

    const links = screen.getAllByRole("link", { name: /返回科研资讯/ })
    expect(links).toHaveLength(2)
    for (const link of links) {
      expect(link.getAttribute("href")).toBe("/news")
    }
  })

  it("路由 state 带来的来源地址优先于快照", async () => {
    window.sessionStorage.setItem("iris:news:list", "/news?q=旧的")
    renderPage("/news/42", { from: "/news?q=新的&page=3" })

    await screen.findByRole("heading", { name: "文章标题" })

    const links = screen.getAllByRole("link", { name: /返回科研资讯/ })
    for (const link of links) {
      expect(link.getAttribute("href")).toBe("/news?q=新的&page=3")
    }
  })
})

describe("NewsDetailPage · 更多资讯", () => {
  it("请求失败时显示可重试的提示，不静默消失", async () => {
    vi.mocked(listNews).mockRejectedValue(new Error("boom"))
    renderPage()

    await screen.findByRole("heading", { name: "文章标题" })

    expect(await screen.findByText("更多资讯没能读出来")).toBeTruthy()
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy()
  })

  it("重试能重新拉取更多资讯", async () => {
    vi.mocked(listNews)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue({ records: [item(), item("43", "另一条资讯")] })
    renderPage()

    await screen.findByText("更多资讯没能读出来")
    fireEvent.click(screen.getByRole("button", { name: "重试" }))

    expect(await screen.findByText("更多资讯")).toBeTruthy()
    expect(await screen.findByRole("heading", { name: "另一条资讯" })).toBeTruthy()
  })

  it("没有更多资讯时整个区块（含标题）不出现", async () => {
    vi.mocked(listNews).mockResolvedValue({ records: [item()] })
    renderPage()

    await screen.findByRole("heading", { name: "文章标题" })
    await waitFor(() => expect(vi.mocked(listNews)).toHaveBeenCalled())

    expect(screen.queryByText("更多资讯")).toBeNull()
  })
})

describe("NewsDetailPage · 正文失败与不存在", () => {
  it("请求失败显示错误与重试，不冒充「没有这条资讯」", async () => {
    vi.mocked(getNews).mockRejectedValue(new Error("boom"))
    renderPage()

    expect(await screen.findByText("这条资讯没能读出来")).toBeTruthy()
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy()
    expect(screen.queryByText("没有这条资讯")).toBeNull()
  })

  it("请求成功但没有正文时才显示「没有这条资讯」", async () => {
    vi.mocked(getNews).mockResolvedValue(null as never)
    renderPage()

    expect(await screen.findByText("没有这条资讯")).toBeTruthy()
  })
})
