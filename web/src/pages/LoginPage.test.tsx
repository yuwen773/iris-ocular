// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { ThemeProvider } from "@/components/theme-provider"
import { ApiError } from "@/lib/api"

const session = vi.hoisted(() => ({
  status: "anon" as "anon" | "authed" | "loading",
  signIn: vi.fn(),
}))

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    user: null,
    status: session.status,
    scope: "anonymous",
    probeError: null,
    signIn: session.signIn,
    signOut: vi.fn(),
    refresh: vi.fn(),
  }),
}))

import { LoginPage } from "./LoginPage"

beforeEach(() => {
  session.signIn.mockReset()
  session.status = "anon"
})

afterEach(() => {
  cleanup()
})

function renderLogin(
  entry: { pathname: string; search?: string; state?: unknown } = { pathname: "/login" },
) {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/diagnosis" element={<div>判读页</div>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
}

describe("LoginPage", () => {
  it("注册回执：提示「账号已创建」", () => {
    renderLogin({ pathname: "/login", state: { created: true } })

    expect(screen.getByText("账号已创建")).toBeTruthy()
    expect(screen.getByText("请用刚才的账号登录。")).toBeTruthy()
  })

  it("会话过期被送回来时，说明为什么在这里、登录后去哪", () => {
    renderLogin({ pathname: "/login", search: "?redirect=%2Frecords&reason=expired" })

    expect(screen.getByText("登录已过期")).toBeTruthy()
    expect(screen.getByText("登录已过期，请重新登录。登录后会回到刚才的页面。")).toBeTruthy()
  })

  it("没有回执时不显示创建提示", () => {
    renderLogin()

    expect((screen.getByLabelText("账号") as HTMLInputElement).value).toBe("")
    expect(screen.queryByText("账号已创建")).toBeNull()
  })

  it("输错密码时说的是「账号或密码不对」，并把账号留在输入框里", async () => {
    session.signIn.mockRejectedValueOnce(new ApiError(40000, "用户不存在或密码错误"))

    renderLogin()

    fireEvent.change(screen.getByLabelText("账号"), { target: { value: "doctor01" } })
    fireEvent.change(screen.getByLabelText("密码"), { target: { value: "wrongpass" } })
    fireEvent.click(screen.getByRole("button", { name: "登录" }))

    expect(await screen.findByText("账号或密码不对")).toBeTruthy()
    expect((screen.getByLabelText("账号") as HTMLInputElement).value).toBe("doctor01")
    expect(session.signIn).toHaveBeenCalledWith("doctor01", "wrongpass")
  })

  it("不再摆出点不动的「记住我」「忘记密码」", () => {
    renderLogin()

    expect(screen.queryByText(/记住我/)).toBeNull()
    expect(screen.queryByText(/忘记密码/)).toBeNull()
  })

  it("已经登录的人不会停在登录页", () => {
    session.status = "authed"
    renderLogin()

    expect(screen.getByText("判读页")).toBeTruthy()
  })

  it("空账号先给字段级校验，不发请求", async () => {
    renderLogin()

    fireEvent.click(screen.getByRole("button", { name: "登录" }))

    expect(await screen.findByText("请填写账号")).toBeTruthy()
    expect(session.signIn).not.toHaveBeenCalled()
  })
})
