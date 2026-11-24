// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"

import { BUILTIN_BRAND, fetchPublicBrand, normalizePublicBrand } from "./brandApi"

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubFetch(payload: unknown) {
  const calls: string[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url: RequestInfo | URL) => {
      calls.push(String(url))
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }),
  )
  return calls
}

describe("normalizePublicBrand", () => {
  it("把线上字符串型数字归一化，并保留未知字段之外的展示值", () => {
    const brand = normalizePublicBrand({
      siteName: "  云眼科  ",
      shortName: "云眼",
      logo: { light: "/brand/a.png", dark: "/brand/b.png" },
      favicon: { light: "/brand/f.ico", dark: "/brand/f.ico" },
      releaseVersion: "12",
      source: "PUBLISHED",
      updatedAt: "2026-11-24T10:00:00+08:00",
    })

    expect(brand.siteName).toBe("云眼科")
    expect(brand.shortName).toBe("云眼")
    expect(brand.releaseVersion).toBe(12)
    expect(brand.source).toBe("PUBLISHED")
    expect(brand.updatedAt).toBe("2026-11-24T10:00:00+08:00")
  })

  it("BUILTIN 时丢弃版本号，缺失字段回落到内置值", () => {
    const brand = normalizePublicBrand({
      siteName: "",
      releaseVersion: "9",
      source: "BUILTIN",
    })

    expect(brand.siteName).toBe(BUILTIN_BRAND.siteName)
    expect(brand.shortName).toBe(BUILTIN_BRAND.shortName)
    expect(brand.logo).toEqual(BUILTIN_BRAND.logo)
    expect(brand.releaseVersion).toBeNull()
    expect(brand.updatedAt).toBeNull()
  })

  it("空响应也返回完整的内置品牌，而不是半份数据", () => {
    expect(normalizePublicBrand(null)).toEqual(BUILTIN_BRAND)
  })
})

describe("fetchPublicBrand", () => {
  it("请求公开端点并解包统一信封", async () => {
    const calls = stubFetch({
      code: 0,
      data: { siteName: "Acme", shortName: "A", source: "PUBLISHED", releaseVersion: "3" },
      msg: "ok",
    })

    const brand = await fetchPublicBrand()

    expect(calls).toEqual(["/api/system/brand"])
    expect(brand.siteName).toBe("Acme")
    expect(brand.releaseVersion).toBe(3)
  })
})
