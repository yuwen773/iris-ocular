import { readFileSync } from "node:fs"
import { expect, test } from "@playwright/test"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) =>
    route.fulfill({ json: { code: 0, msg: "", data: null } }),
  )
})

test("#185 原生自适应覆盖输入、粘贴、草稿和内部滚动", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("agent_draft", "草稿一\n草稿二\n草稿三"))
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
  await page.goto("/agent?intro=0")
  const input = page.locator(".prompt__input")
  await expect(input).toHaveCSS("field-sizing", "content")
  await expect(input).toHaveValue("草稿一\n草稿二\n草稿三")

  const height = () => input.evaluate((element) => element.getBoundingClientRect().height)
  const draftHeight = await height()
  await input.fill("")
  const emptyHeight = await height()
  expect(emptyHeight).toBeGreaterThanOrEqual(41)
  expect(emptyHeight).toBeLessThan(43)
  expect(draftHeight).toBeGreaterThan(emptyHeight)

  await input.press("a")
  await input.press("Shift+Enter")
  await input.press("b")
  await expect(input).toHaveValue("a\nb")
  await expect.poll(height).toBeGreaterThan(emptyHeight)

  const longText = "粘贴一行\n".repeat(20)
  await page.evaluate((text) => navigator.clipboard.writeText(text), longText)
  await input.press("Control+v")
  await expect(input).toHaveCSS("height", "160px")
  await expect(input).toHaveCSS("overflow-y", "auto")
  expect(await input.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  expect(await input.evaluate((element) => element.style.height)).toBe("")
  await input.fill("")
  await expect.poll(height).toBe(emptyHeight)
})

test("#185 模拟浏览器缺少 field-sizing 时按内容测高", async ({ page }) => {
  await page.addInitScript(() => {
    const original = CSS.supports.bind(CSS)
    CSS.supports = (property: string, value?: string) =>
      property === "field-sizing" ? false : value === undefined ? original(property) : original(property, value)
  })
  await page.goto("/agent?intro=0")
  await page.addStyleTag({ content: ".prompt__input { field-sizing: fixed !important }" })
  const input = page.locator(".prompt__input")
  await input.fill("测试回退\n".repeat(20))
  await expect(input).toHaveJSProperty("value", "测试回退\n".repeat(20))
  expect(await input.evaluate((element) => element.style.height)).toBe("160px")
  await expect(input).toHaveCSS("height", "160px")
  await input.fill("")
  await expect(input).toHaveCSS("height", "42px")
})

const cardStyles = readFileSync(new URL("../src/styles/admin-visual.css", import.meta.url), "utf8")
const bento = `<main class="admin-shell"><div class="admin-bento">${"<article>卡片</article>".repeat(7)}</div></main>`
const delays = ["0.04s", "0.09s", "0.14s", "0.19s", "0.24s", "0.29s", "0s"]

for (const supportsSiblingIndex of [true, false]) {
  test(`#186 ${supportsSiblingIndex ? "原生 sibling-index" : "模拟不支持时的回退"}保留卡片延迟并尊重减少动效`, async ({ page }) => {
    await page.setContent(bento)
    await page.emulateMedia({ reducedMotion: "no-preference" })
    const stylesheet = supportsSiblingIndex
      ? cardStyles
      : cardStyles.replaceAll("calc(sibling-index() * 1ms)", "unsupported-function(1ms)")
    if (supportsSiblingIndex) {
      expect(await page.evaluate(() => CSS.supports("animation-delay: calc(sibling-index() * 1ms)"))).toBe(true)
    }
    await page.addStyleTag({ content: stylesheet })
    const cards = page.locator(".admin-bento > article")
    const getAnimation = () => cards.evaluateAll((nodes) => nodes.map((node) => {
      const style = getComputedStyle(node)
      return { delay: style.animationDelay, name: style.animationName }
    }))
    expect(await getAnimation()).toEqual(delays.map((delay) => ({ delay, name: "admin-rise" })))
    await page.emulateMedia({ reducedMotion: "reduce" })
    expect((await getAnimation()).map(({ name }) => name)).toEqual(Array(7).fill("none"))
  })
}
