// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

import { AdminUsersPage } from "./AdminUsersPage"
import {
  createUser,
  deleteUser,
  deleteUsers,
  listUsers,
  updateUser,
  updateUserRole,
  type AdminUser,
} from "@/lib/adminApi"

vi.mock("@/lib/adminApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adminApi")>()
  return {
    ...actual,
    listUsers: vi.fn(),
    createUser: vi.fn(),
    updateUser: vi.fn(),
    deleteUser: vi.fn(),
    deleteUsers: vi.fn(),
    updateUserRole: vi.fn(),
  }
})

afterEach(() => {
  cleanup()
  vi.mocked(listUsers).mockReset()
  vi.mocked(createUser).mockReset()
  vi.mocked(updateUser).mockReset()
  vi.mocked(deleteUser).mockReset()
  vi.mocked(deleteUsers).mockReset()
  vi.mocked(updateUserRole).mockReset()
})

const USERS: AdminUser[] = [
  { id: "1", userAccount: "zhangsan", userName: "张三", userRole: "user", createTime: "2026-11-01T02:00:00.000Z" },
  { id: "2", userAccount: "lisi", userName: "李四", userRole: "user", createTime: "2026-11-02T02:00:00.000Z" },
]

function pageOf(records: AdminUser[], total = records.length) {
  return { records, total, current: 1, pageSize: 10 }
}

function renderPage(entry = "/admin/users") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <AdminUsersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe("AdminUsersPage 封禁确认", () => {
  it("批量封禁先确认（写明影响谁），确认后才调用接口", async () => {
    vi.mocked(listUsers).mockResolvedValue(pageOf(USERS))
    vi.mocked(updateUserRole).mockResolvedValue({ succeeded: 1, failed: 0 })

    renderPage()
    await screen.findByText("张三")

    fireEvent.click(screen.getByRole("checkbox", { name: /选择 张三/ }))
    fireEvent.click(screen.getByRole("button", { name: "批量封禁" }))

    // 确认弹层在位并说清对象（表格里也有一个「张三」，弹层里再确认一次）；没点确认前接口不被调用。
    expect(await screen.findByRole("heading", { name: "封禁账号" })).toBeTruthy()
    expect(screen.getAllByText("张三").length).toBeGreaterThan(1)
    expect(vi.mocked(updateUserRole)).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "确认封禁" }))

    await waitFor(() => expect(vi.mocked(updateUserRole)).toHaveBeenCalledWith(["1"], "ban"))
    expect(await screen.findByText(/已封禁账号 张三/)).toBeTruthy()
  })

  it("单行也能封禁：行菜单里有入口，同样先确认", async () => {
    vi.mocked(listUsers).mockResolvedValue(pageOf(USERS))
    vi.mocked(updateUserRole).mockResolvedValue({ succeeded: 1, failed: 0 })

    renderPage()
    await screen.findByText("张三")

    fireEvent.click(screen.getByRole("button", { name: /更多用户操作：zhangsan/ }))
    fireEvent.click(await screen.findByRole("menuitem", { name: /封禁账号/ }))

    expect(await screen.findByRole("heading", { name: "封禁账号" })).toBeTruthy()
    expect(vi.mocked(updateUserRole)).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "确认封禁" }))
    await waitFor(() => expect(vi.mocked(updateUserRole)).toHaveBeenCalledWith(["1"], "ban"))
  })

  it("批量操作部分失败时回执写明成败，成功的取消选中、失败的留着", async () => {
    vi.mocked(listUsers).mockResolvedValue(pageOf(USERS))
    vi.mocked(updateUserRole).mockResolvedValue({
      succeeded: 1,
      failed: 1,
      failedIds: ["2"],
      message: "李四的角色不允许修改",
    })

    renderPage()
    await screen.findByText("张三")

    fireEvent.click(screen.getByRole("checkbox", { name: /选择 张三/ }))
    fireEvent.click(screen.getByRole("checkbox", { name: /选择 李四/ }))
    fireEvent.click(screen.getByRole("button", { name: "批量封禁" }))
    fireEvent.click(await screen.findByRole("button", { name: "确认封禁" }))

    expect(await screen.findByText(/成功 1 个，失败 1 个/)).toBeTruthy()
    expect(screen.getByText(/已成功的账号已取消选中/)).toBeTruthy()

    // 成功行取消选中、失败行仍选中。
    await waitFor(() => {
      expect((screen.getByRole("checkbox", { name: /选择 张三/ }) as HTMLInputElement).checked).toBe(false)
      expect((screen.getByRole("checkbox", { name: /选择 李四/ }) as HTMLInputElement).checked).toBe(true)
    })
  })
})

describe("AdminUsersPage 空态与草稿", () => {
  it("无筛选时空态说「还没有用户」，不冒充「没有匹配」", async () => {
    vi.mocked(listUsers).mockResolvedValue(pageOf([]))

    renderPage()

    expect(await screen.findByText("还没有用户")).toBeTruthy()
    expect(screen.queryByText("没有符合筛选条件的用户")).toBeNull()
    // 页眉工具栏的「清空筛选」常驻（FilterActions），不变式在空态标题口径上。
  })

  it("有筛选时空态说「没有符合筛选条件的用户」并给清空筛选出口", async () => {
    vi.mocked(listUsers).mockResolvedValue(pageOf([]))

    renderPage("/admin/users?userAccount=nobody")

    expect(await screen.findByText("没有符合筛选条件的用户")).toBeTruthy()
    // 工具栏与空态各有一个「清空筛选」，至少有一个可达出口。
    expect(screen.getAllByRole("button", { name: "清空筛选" }).length).toBeGreaterThan(0)
  })

  it("新建用户弹窗重开时不带上次未提交的草稿", async () => {
    vi.mocked(listUsers).mockResolvedValue(pageOf(USERS))

    renderPage()
    await screen.findByText("张三")

    fireEvent.click(screen.getByRole("button", { name: /新建用户/ }))
    // 筛选区也有「账号」label，只在弹层内找表单账号框。
    const dialog = await screen.findByRole("dialog")
    const account = within(dialog).getByLabelText("账号")
    fireEvent.change(account, { target: { value: "leftover" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }))

    fireEvent.click(screen.getByRole("button", { name: /新建用户/ }))
    const reopenedDialog = await screen.findByRole("dialog")
    const reopened = within(reopenedDialog).getByLabelText("账号")
    expect((reopened as HTMLInputElement).value).toBe("")
  })
})

describe("AdminUsersPage URL 状态", () => {
  it("筛选与页码从 URL 读，刷新回来不丢", async () => {
    vi.mocked(listUsers).mockResolvedValue({ ...pageOf(USERS, 25), current: 2 })

    renderPage("/admin/users?userAccount=abc&current=2")

    await screen.findByText("张三")
    expect(vi.mocked(listUsers)).toHaveBeenCalledWith(
      expect.objectContaining({ userAccount: "abc", current: 2, pageSize: 10 }),
    )
    expect((screen.getByLabelText("账号") as HTMLInputElement).value).toBe("abc")
  })
})
