// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

import { ThemeProvider } from "@/components/theme-provider"
import { AdminNewsPage } from "./AdminNewsPage"
import { changeNewsStatusBatch, listAdminNews } from "@/lib/adminApi"

vi.mock("@/lib/adminApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adminApi")>()
  return {
    ...actual,
    listAdminNews: vi.fn(),
    changeNewsStatusBatch: vi.fn(),
    deleteNews: vi.fn(),
    deleteNewsBatch: vi.fn(),
  }
})

afterEach(() => {
  cleanup()
  vi.mocked(listAdminNews).mockReset()
  vi.mocked(changeNewsStatusBatch).mockReset()
})

function renderPage(initialEntry = "/admin/news") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <AdminNewsPage />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

function serveRows(records: Array<Record<string, unknown>>) {
  vi.mocked(listAdminNews).mockResolvedValue({
    records,
    total: records.length,
    current: 1,
    size: 20,
  })
}

function openRowMenu(title: string) {
  fireEvent.click(screen.getByRole("button", { name: `更多资讯操作：${title}` }))
}

describe("AdminNewsPage 状态迁移入口", () => {
  it("候选草稿不提供「发布资讯」——那条路后端必然拒绝，只留「提交审核」", async () => {
    serveRows([
      {
        id: "9001",
        title: "候选草稿标题",
        status: 0,
        curationCandidateId: "7001",
      },
    ])
    renderPage()
    await screen.findByText("候选草稿标题")

    openRowMenu("候选草稿标题")
    // 精选候选的发布要求「先经待审核并当场写审核意见」：草稿直发是死路，菜单里不该有它。
    expect(screen.queryByRole("menuitem", { name: "发布资讯" })).toBeNull()
    expect(screen.getByRole("menuitem", { name: "提交审核" })).toBeTruthy()
  })

  it("手工撰写的草稿仍可直接发布", async () => {
    serveRows([{ id: "9002", title: "手写草稿标题", status: 0, curationCandidateId: null }])
    renderPage()
    await screen.findByText("手写草稿标题")

    openRowMenu("手写草稿标题")
    expect(screen.getByRole("menuitem", { name: "发布资讯" })).toBeTruthy()
  })

  it("待审核的候选资讯发布：必须当场写审核意见，空意见时确认按钮禁用", async () => {
    serveRows([
      { id: "9003", title: "待审资讯标题", status: 3, curationCandidateId: "7003", currentRevisionNo: 4 },
    ])
    vi.mocked(changeNewsStatusBatch).mockResolvedValue({
      requested: 1,
      succeeded: 1,
      failed: 0,
      failedIds: [],
    })
    renderPage()
    await screen.findByText("待审资讯标题")

    openRowMenu("待审资讯标题")
    fireEvent.click(screen.getByRole("menuitem", { name: "发布资讯" }))

    const note = await screen.findByLabelText("审核意见（会写进审核留痕，必填）")
    const confirm = screen.getByRole("button", { name: "确认发布" })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(note, { target: { value: "已核对来源、许可与证据快照，予以发布。" } })
    expect((confirm as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(confirm)

    await waitFor(() =>
      expect(changeNewsStatusBatch).toHaveBeenCalledWith(
        ["9003"],
        1,
        "已核对来源、许可与证据快照，予以发布。",
        { "9003": 4 },
      ),
    )
    // 回执是发布真的生效的证据；只看弹层收起会把失败判成成功。
    expect(await screen.findByText("已发布：1 篇已更新。")).toBeTruthy()
  })

  it("下架仍走确认弹层，原因写进 note", async () => {
    serveRows([{ id: "9004", title: "已发布资讯标题", status: 1, curationCandidateId: null }])
    vi.mocked(changeNewsStatusBatch).mockResolvedValue({
      requested: 1,
      succeeded: 1,
      failed: 0,
      failedIds: [],
    })
    renderPage()
    await screen.findByText("已发布资讯标题")

    openRowMenu("已发布资讯标题")
    fireEvent.click(screen.getByRole("menuitem", { name: "下架资讯" }))
    fireEvent.change(await screen.findByLabelText("下架原因（会写进审核留痕）"), {
      target: { value: "来源许可待复核，先下架。" },
    })
    fireEvent.click(screen.getByRole("button", { name: "确认下架" }))

    await waitFor(() =>
      expect(changeNewsStatusBatch).toHaveBeenCalledWith(["9004"], 2, "来源许可待复核，先下架。"),
    )
  })
})

describe("AdminNewsPage 筛选与批量", () => {
  it("URL 里的筛选条件是已应用条件：打开即按它查询", async () => {
    serveRows([{ id: "9005", title: "待审资讯标题", status: 3, curationCandidateId: null }])
    renderPage("/admin/news?status=3")

    await screen.findByText("待审资讯标题")
    await waitFor(() =>
      expect(listAdminNews).toHaveBeenCalledWith(expect.objectContaining({ status: 3 })),
    )
    expect(
      screen.getByRole("button", { name: "待审核" }).getAttribute("aria-pressed"),
    ).toBe("true")
  })

  it("批量发布排除候选草稿，回执里说明处理几篇、跳过几篇与原因", async () => {
    serveRows([
      { id: "9001", title: "候选草稿标题", status: 0, curationCandidateId: "7001" },
      { id: "9002", title: "手写草稿标题", status: 0, curationCandidateId: null },
    ])
    vi.mocked(changeNewsStatusBatch).mockResolvedValue({
      requested: 1,
      succeeded: 1,
      failed: 0,
      failedIds: [],
    })
    renderPage()
    await screen.findByText("候选草稿标题")

    fireEvent.click(screen.getByRole("checkbox", { name: "选择该行 9001" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "选择该行 9002" }))
    fireEvent.click(screen.getByRole("button", { name: "批量发布" }))

    // 候选草稿直发必然被后端逐条拒绝：请求里只应有手写草稿。
    await waitFor(() =>
      expect(changeNewsStatusBatch).toHaveBeenCalledWith(["9002"], 1),
    )
    expect(await screen.findByText(/批量发布：成功 1 篇，跳过 1 篇/)).toBeTruthy()
    expect(
      screen.getByText(/精选候选草稿需先「提交审核」，不能直接「已发布」/),
    ).toBeTruthy()
  })
})
