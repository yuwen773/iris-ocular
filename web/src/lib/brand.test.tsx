// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, waitFor } from "@testing-library/react"

import { BrandProvider, useBrand } from "./brand"

function Probe() {
  const { brand, loaded, failed } = useBrand()
  return (
    <>
      <span data-testid="brand-name">{brand.siteName}</span>
      <span data-testid="brand-short">{brand.shortName}</span>
      <span data-testid="brand-state">{!loaded ? "pending" : failed ? "failed" : "loaded"}</span>
    </>
  )
}

function stubFetch(payload: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.title = "Iris · 眼底影像判读"
})

describe("BrandProvider", () => {
  it("先用内置品牌渲染，配置到达后替换，并改写浏览器标题", async () => {
    stubFetch({
      code: 0,
      data: { siteName: "Acme 眼科", shortName: "Acme", source: "PUBLISHED", releaseVersion: "2" },
    })

    render(
      <BrandProvider>
        <Probe />
      </BrandProvider>,
    )

    // 首帧必须是内置品牌：公开接口不是首屏的阻断依赖。
    expect(screen.getByTestId("brand-name").textContent).toBe("Iris")
    expect(screen.getByTestId("brand-state").textContent).toBe("pending")

    await waitFor(() => expect(screen.getByTestId("brand-name").textContent).toBe("Acme 眼科"))
    expect(screen.getByTestId("brand-short").textContent).toBe("Acme")
    expect(document.title).toBe("Acme 眼科 · 眼底影像判读")
  })

  it("公开接口不可用时保留内置品牌，页面不进入错误态", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => {
        throw new Error("network down")
      }),
    )

    render(
      <BrandProvider>
        <Probe />
      </BrandProvider>,
    )

    await waitFor(() => expect(screen.getByTestId("brand-state").textContent).toBe("failed"))
    expect(screen.getByTestId("brand-name").textContent).toBe("Iris")
    expect(document.title).toBe("Iris · 眼底影像判读")
  })

  it("Provider 之外使用 useBrand 时返回内置品牌，视觉原子可以独立挂载", () => {
    render(<Probe />)
    expect(screen.getByTestId("brand-name").textContent).toBe("Iris")
    expect(screen.getByTestId("brand-state").textContent).toBe("pending")
  })
})
