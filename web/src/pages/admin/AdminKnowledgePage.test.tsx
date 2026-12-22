// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

import { AdminKnowledgePage } from "./AdminKnowledgePage"
import {
  deleteKnowledge,
  deleteKnowledgeBatch,
  listKnowledge,
  updateKnowledgeTitle,
  uploadKnowledge,
  type KnowledgeDoc,
} from "@/lib/adminApi"

vi.mock("@/lib/adminApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adminApi")>()
  return {
    ...actual,
    listKnowledge: vi.fn(),
    uploadKnowledge: vi.fn(),
    deleteKnowledge: vi.fn(),
    deleteKnowledgeBatch: vi.fn(),
    updateKnowledgeTitle: vi.fn(),
  }
})

afterEach(() => {
  cleanup()
  vi.mocked(listKnowledge).mockReset()
  vi.mocked(uploadKnowledge).mockReset()
  vi.mocked(deleteKnowledge).mockReset()
  vi.mocked(deleteKnowledgeBatch).mockReset()
  vi.mocked(updateKnowledgeTitle).mockReset()
})

const DOC: KnowledgeDoc = {
  id: "555",
  userId: "9",
  title: "指南",
  fileName: "a.pdf",
  fileUrl: "/files/a.pdf",
  fileSize: "1024",
  fileType: "pdf",
  chunkCount: 3,
  status: 0,
  createTime: "2026-11-01T02:00:00.000Z",
  updateTime: "2026-11-01T02:00:00.000Z",
}

function pageOf(records: KnowledgeDoc[]) {
  return { records, total: records.length, current: 1, pageSize: 10 }
}

function renderPage(entry = "/admin/knowledge") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <AdminKnowledgePage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe("AdminKnowledgePage 处理中口径", () => {
  it("上传后如实说只统计当前页，不装全量", async () => {
    vi.mocked(listKnowledge).mockResolvedValue(pageOf([DOC]))
    vi.mocked(uploadKnowledge).mockResolvedValue(["555"])

    renderPage()
    await screen.findAllByText("a.pdf")

    const file = new File(["x"], "a.pdf", { type: "application/pdf" })
    fireEvent.change(screen.getByLabelText("选择知识库文件"), {
      target: { files: [file] },
    })
    fireEvent.click(screen.getByRole("button", { name: /开始上传/ }))

    expect(
      await screen.findByText(/处理中 · 本页 1 个文件正在解析并向量化/),
    ).toBeTruthy()
    expect(
      screen.getByText(/仅统计本次上传、且落在当前页的文件/),
    ).toBeTruthy()
    await waitFor(() =>
      expect(vi.mocked(uploadKnowledge)).toHaveBeenCalledTimes(1),
    )
  })
})

describe("AdminKnowledgePage 空态", () => {
  it("无筛选时说「知识库里还没有文档」", async () => {
    vi.mocked(listKnowledge).mockResolvedValue(pageOf([]))

    renderPage()

    expect(await screen.findByText("知识库里还没有文档")).toBeTruthy()
    expect(screen.queryByText("没有符合筛选条件的文档")).toBeNull()
  })

  it("有筛选时说「没有符合筛选条件的文档」", async () => {
    vi.mocked(listKnowledge).mockResolvedValue(pageOf([]))

    renderPage("/admin/knowledge?fileName=zzz")

    expect(await screen.findByText("没有符合筛选条件的文档")).toBeTruthy()
  })
})
