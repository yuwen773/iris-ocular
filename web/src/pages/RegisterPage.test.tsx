// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { ThemeProvider } from "@/components/theme-provider"
import { ApiError } from "@/lib/api"

const api = vi.hoisted(() => ({
  register: vi.fn(),
}))

const session = vi.hoisted(() => ({
  signIn: vi.fn(),
}))

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return { ...actual, register: api.register }
})

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    user: null,
    status: "anon",
    scope: "anonymous",
    probeError: null,
    signIn: session.signIn,
    signOut: vi.fn(),
    refresh: vi.fn(),
  }),
}))

import { RegisterPage } from "./RegisterPage"

beforeEach(() => {
  api.register.mockReset()
  session.signIn.mockReset()
})

afterEach(() => {
  cleanup()
})

/** 登录页替身：只读取跳转带来的回执。 */
function LoginProbe() {
  const location = useLocation()
  const state = location.state as { created?: boolean } | null
  return <div data-testid="login-probe">{state?.created ? "created" : "none"}</div>
}

function renderRegister(entry = "/register") {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/login" element={<LoginProbe />} />
          <Route path="/diagnosis" element={<div>判读页</div>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
}

function fill(account: string, password: string) {
  fireEvent.change(screen.getByLabelText("账号"), { target: { value: account } })
  fireEvent.change(screen.getByLabelText("密码"), { target: { value: password } })
}

describe("RegisterPage", () => {
  it("注册成功后直接用刚提交的凭据登录，并去到原本要去的页面", async () => {
    api.register.mockResolvedValueOnce(undefined)
    session.signIn.mockResolvedValueOnce(undefined)

    renderRegister("/register?redirect=%2Fdiagnosis")
    fill("doctor01", "password123")
    fireEvent.click(screen.getByRole("button", { name: "创建账号" }))

    expect(await screen.findByText("判读页")).toBeTruthy()
    expect(session.signIn).toHaveBeenCalledWith("doctor01", "password123")
  })

  it("自动登录没成时回登录页，账号已建好这一点要说出来", async () => {
    api.register.mockResolvedValueOnce(undefined)
    session.signIn.mockRejectedValueOnce(new ApiError(50000, "服务暂时不可用"))

    renderRegister()
    fill("doctor01", "password123")
    fireEvent.click(screen.getByRole("button", { name: "创建账号" }))

    const probe = await screen.findByTestId("login-probe")
    expect(probe.textContent).toBe("created")
  })

  it("账号重复时说的是「已经注册过了」，不是「条件不对」", async () => {
    api.register.mockRejectedValueOnce(new ApiError(40000, "账号重复"))

    renderRegister()
    fill("doctor01", "password123")
    fireEvent.click(screen.getByRole("button", { name: "创建账号" }))

    expect(await screen.findByText("这个账号已经注册过了")).toBeTruthy()
    expect(screen.queryByText("这次请求的条件不对")).toBeNull()
  })

  it("密码不足 8 位时停在字段校验，不发请求", async () => {
    renderRegister()
    fill("doctor01", "short")
    fireEvent.click(screen.getByRole("button", { name: "创建账号" }))

    expect(await screen.findByText("密码至少 8 位")).toBeTruthy()
    expect(api.register).not.toHaveBeenCalled()
  })
})
