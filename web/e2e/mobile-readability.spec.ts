import { expect, test, type Locator } from "@playwright/test"
import workbench from "./fixtures/news-workbench.json" with { type: "json" }

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" })

const documentRow = {
  id: "49", fileName: "合成文档.md", title: "合成文档", status: 1, fileType: "md",
  fileSize: "256", chunkCount: 1, createTime: "2026-11-29T10:00:00Z",
}

async function expectReadable(locator: Locator, surface: string, minSize: number) {
  await expect(locator).toBeVisible()
  const sample = await locator.evaluate((text, surfaceSelector) => {
    const background = text.closest(surfaceSelector)
    if (!background) throw new Error("文字缺少对比度检测的背景")
    const style = getComputedStyle(text)
    return {
      size: parseFloat(style.fontSize),
      foreground: style.color,
      background: getComputedStyle(background).backgroundColor,
    }
  }, surface)
  function luminance(color: string) {
    const rgb = color.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/)
    if (!rgb) throw new Error(`需要实色 RGB，实际为 ${color}`)
    return rgb.slice(1).map((channel) => {
      const value = Number(channel) / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
  }
  const [dark, light] = [luminance(sample.foreground), luminance(sample.background)].sort((a, b) => a - b)
  expect(sample.size).toBeGreaterThanOrEqual(minSize)
  expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5)
}

async function expectTouchSize(controls: Locator) {
  const sizes = await controls.evaluateAll((elements) =>
    elements.map((element) => {
      const { width, height } = element.getBoundingClientRect()
      return { width, height, name: element.getAttribute("aria-label") ?? element.textContent?.trim() }
    }),
  )
  expect(sizes.length).toBeGreaterThan(0)
  for (const { width, height, name } of sizes) {
    expect(width, `${name} 的触控宽度`).toBeGreaterThanOrEqual(44)
    expect(height, `${name} 的触控高度`).toBeGreaterThanOrEqual(44)
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`#132 390px ${theme}：中文小字可读且主要触控目标至少 44px`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === "/api/knowledge/49/content") {
        return route.fulfill({ contentType: "text/markdown; charset=utf-8", body: "合成原文" })
      }
      const responses: Record<string, unknown> = {
        "/api/user/get/login": workbench.session,
        "/api/admin/feedback/pending-count": 0,
        "/api/notifications/unread-count": 0,
        "/api/knowledge/list/page": { records: [documentRow], total: 1, current: 1, size: 20, pages: 1 },
        "/api/knowledge/get/49": { ...documentRow, chunksReadable: true, chunks: [] },
      }
      return route.fulfill({ json: { code: 0, msg: "", data: responses[path] ?? null } })
    })

    await page.goto("/")
    await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`))
    await expectReadable(page.locator(".brand-foot__stamp"), ".brand-foot", 11)
    await expectTouchSize(
      page.locator(".home-hero__cta .lg-button, .home-chip, .brand-foot__link, .brand-foot__top"),
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

    const expand = page.getByRole("button", { name: "查看示例记录" })
    await expectTouchSize(expand)
    await expand.tap()
    const close = page.getByRole("button", { name: "关闭示例记录" })
    await expect(close).toBeVisible()
    await expectTouchSize(close)
    await close.tap()
    await expect(close).toBeHidden()

    await page.goto("/admin/knowledge")
    await page.getByRole("button", { name: `预览文档：${documentRow.fileName}` }).tap()
    const note = page.getByRole("tabpanel", { name: "原文" }).getByText("只读", { exact: true })
    await expectReadable(note, ".admin-doc__pane-head", 12)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })
}
