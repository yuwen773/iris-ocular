// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MemoryRouter } from "react-router-dom"

import { AuthShell } from "./AuthShell"
import { ThemeProvider } from "@/components/theme-provider"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderShell() {
  return render(
    <ThemeProvider>
      <MemoryRouter>
        <AuthShell mode="login" redirect="/">
          <div />
        </AuthShell>
      </MemoryRouter>
    </ThemeProvider>,
  )
}

describe("AuthShell 装饰层", () => {
  it("光学背景是纯 CSS 资产，整层 aria-hidden，不挂 WebGL 画布", () => {
    const { container } = renderShell()

    const atmosphere = container.querySelector(".auth-atmosphere")
    expect(atmosphere).not.toBeNull()
    expect(atmosphere?.getAttribute("aria-hidden")).toBe("true")
    expect(container.querySelector("canvas")).toBeNull()
  })

  it("示意台与信任说明是静态结构，不承载业务状态", () => {
    const { container } = renderShell()

    const scene = container.querySelector(".auth-demo__scene")
    expect(scene).not.toBeNull()
    expect(scene?.getAttribute("aria-hidden")).toBe("true")
    expect(container.querySelectorAll(".auth-trust__item")).toHaveLength(3)
  })
})
