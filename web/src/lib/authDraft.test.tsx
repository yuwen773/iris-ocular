// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes, Link } from "react-router-dom"
import { ThemeProvider } from "@/components/theme-provider"
import { AuthDraftProvider } from "@/lib/authDraft"

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return { ...actual, register: vi.fn() }
})

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    user: null,
    status: "anon",
    scope: "anonymous",
    probeError: null,
    signIn: vi.fn(),
    signOut: vi.fn(),
    refresh: vi.fn(),
  }),
}))

import { LoginPage } from "@/pages/LoginPage"
import { RegisterPage } from "@/pages/RegisterPage"

afterEach(cleanup)

describe("登录 / 注册共享草稿", () => {
  it("在登录页打了一半，切去注册页再回来，输入还在", () => {
    render(
      <ThemeProvider>
        <AuthDraftProvider>
          <MemoryRouter initialEntries={["/login"]}>
            <Routes>
              <Route path="/login" element={<><LoginPage /><Link to="/register">去注册</Link></>} />
              <Route path="/register" element={<><RegisterPage /><Link to="/login">去登录</Link></>} />
            </Routes>
          </MemoryRouter>
        </AuthDraftProvider>
      </ThemeProvider>,
    )

    fireEvent.change(screen.getByLabelText("账号"), { target: { value: "doctor01" } })
    fireEvent.change(screen.getByLabelText("密码"), { target: { value: "password123" } })

    fireEvent.click(screen.getByRole("link", { name: "去注册" }))
    expect((screen.getByLabelText("账号") as HTMLInputElement).value).toBe("doctor01")
    expect((screen.getByLabelText("密码") as HTMLInputElement).value).toBe("password123")

    fireEvent.click(screen.getByRole("link", { name: "去登录" }))
    expect((screen.getByLabelText("账号") as HTMLInputElement).value).toBe("doctor01")
    expect((screen.getByLabelText("密码") as HTMLInputElement).value).toBe("password123")
  })
})
