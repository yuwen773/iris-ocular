// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

import { AdminDiagnosisPage } from "./AdminDiagnosisPage"
import {
  deleteDiagnosis,
  deleteDiagnoses,
  getDiagnosis,
  listDiagnoses,
  type AdminDiagnosis,
} from "@/lib/adminApi"

vi.mock("@/lib/adminApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adminApi")>()
  return {
    ...actual,
    listDiagnoses: vi.fn(),
    getDiagnosis: vi.fn(),
    deleteDiagnosis: vi.fn(),
    deleteDiagnoses: vi.fn(),
  }
})

afterEach(() => {
  cleanup()
  vi.mocked(listDiagnoses).mockReset()
  vi.mocked(getDiagnosis).mockReset()
  vi.mocked(deleteDiagnosis).mockReset()
  vi.mocked(deleteDiagnoses).mockReset()
})

const ROW: AdminDiagnosis = {
  id: "987654321",
  username: "张三",
  result: "cataract",
  createTime: "2026-11-01T02:00:00.000Z",
}

function pageOf(records: AdminDiagnosis[]) {
  return { records, total: records.length, current: 1, pageSize: 10 }
}

function renderPage(entry = "/admin/diagnosis") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <AdminDiagnosisPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe("AdminDiagnosisPage 筛选未应用提示", () => {
  it("查询后「未应用」提示立刻消失（草稿与 URL 同空间比较）", async () => {
    vi.mocked(listDiagnoses).mockResolvedValue(pageOf([ROW]))

    renderPage()
    await screen.findByText("张三")

    // 「糖尿病视网膜病变」是规范名，库内标签是「糖尿病」——旧版拿草稿原文
    // 跟换算后的标签比，查完还报「未应用」。
    fireEvent.change(screen.getByLabelText("疾病名"), {
      target: { value: "糖尿病视网膜病变" },
    })
    expect(screen.getByRole("status").textContent).toContain("未应用")

    fireEvent.click(screen.getByRole("button", { name: "查询" }))

    await waitFor(() => expect(screen.queryByRole("status")).toBeNull())
    // 请求参数里换算成库内标签，URL 里存的是用户输入本身。
    expect(vi.mocked(listDiagnoses)).toHaveBeenCalledWith(
      expect.objectContaining({ result: "糖尿病" }),
    )
  })

  it("URL 里的复核状态直接落到对应筛选（仪表盘下钻不丢）", async () => {
    vi.mocked(listDiagnoses).mockResolvedValue(pageOf([ROW]))

    renderPage("/admin/diagnosis?review=aiRejected")

    await screen.findByText("张三")
    const chip = screen.getByRole("button", { name: "AI 拒识" })
    expect(chip.getAttribute("aria-pressed")).toBe("true")
    expect(vi.mocked(listDiagnoses)).toHaveBeenCalledWith(
      expect.objectContaining({ aiRejected: true }),
    )
  })
})

describe("AdminDiagnosisPage 删除", () => {
  it("删除确认说清是谁、什么时间的记录，不只报一个内部 id", async () => {
    vi.mocked(listDiagnoses).mockResolvedValue(pageOf([ROW]))

    renderPage()
    await screen.findByText("张三")

    fireEvent.click(screen.getByRole("button", { name: /更多判读操作：张三/ }))
    // 已关闭的人工复核不再摆一个点不动的禁用项。
    expect(await screen.findByRole("menuitem", { name: /删除记录/ })).toBeTruthy()
    expect(screen.queryByRole("menuitem", { name: /人工复核/ })).toBeNull()

    fireEvent.click(screen.getByRole("menuitem", { name: /删除记录/ }))

    expect(await screen.findByRole("heading", { name: "删除判读记录" })).toBeTruthy()
    const text = screen.getByText(/确定删除/).textContent ?? ""
    expect(text).toContain("张三")
    expect(text).not.toContain("987654321")
  })

  it("单条删除成功后回执可见，并带上次页面的刷新说明", async () => {
    vi.mocked(listDiagnoses).mockResolvedValue(pageOf([ROW]))
    vi.mocked(deleteDiagnosis).mockResolvedValue(true)

    renderPage()
    await screen.findByText("张三")

    fireEvent.click(screen.getByRole("button", { name: /更多判读操作：张三/ }))
    fireEvent.click(await screen.findByRole("menuitem", { name: /删除记录/ }))
    fireEvent.click(await screen.findByRole("button", { name: "确认删除" }))

    await waitFor(() =>
      expect(vi.mocked(deleteDiagnosis)).toHaveBeenCalledWith("987654321"),
    )
    expect(await screen.findByText(/已删除 张三.*的判读记录，列表已刷新/)).toBeTruthy()
  })
})
