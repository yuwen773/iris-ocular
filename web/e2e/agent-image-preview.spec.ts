import { expect, test } from "@playwright/test"

const sessionId = "preview-thread"
const sessionTitle = "带附件的合成会话"
const imagePath = "/api/agent/image/view/synthetic-preview.png"
const timestamp = "2026-11-29T10:00:00"

test.beforeEach(async ({ page }) => {
  // 本文件验证工作区里的图片预览，不重复走首次过渡页。
  await page.addInitScript(() => localStorage.setItem("iris_agent_intro_seen", "1"))
  const apiData: Record<string, unknown> = {
    "/api/user/get/login": {
      id: "9",
      userName: "合成用户",
      userAccount: "synthetic",
      userRole: "user",
    },
    "/api/agent/sessions": [{ sessionId, title: sessionTitle, updatedTime: timestamp }],
    [`/api/agent/history/${sessionId}`]: {
      messages: [{
        id: "9001",
        role: "USER",
        content: "合成影像附件",
        createdTime: timestamp,
        images: [imagePath],
      }],
      hasMore: false,
      nextCursor: null,
      hasNewer: false,
      newerCursor: null,
    },
  }

  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === imagePath) {
      return route.fulfill({ path: "e2e/fixtures/collaboration-synthetic.png" })
    }
    return route.fulfill({ json: { code: 0, msg: "ok", data: apiData[path] ?? null } })
  })
})

for (const entry of ["消息缩略图", "窄屏消息缩略图", "桌面资源面板", "窄屏资源抽屉"] as const) {
  test(`${entry}的图片预览锁定焦点，关闭后还给触发按钮`, async ({ page }) => {
    const compact = entry.startsWith("窄屏")
    const fromMessage = entry.endsWith("消息缩略图")
    await page.setViewportSize({ width: compact ? 390 : 1440, height: 900 })
    await page.emulateMedia({ colorScheme: compact ? "dark" : "light" })
    await page.goto("/agent")
    if (compact) {
      await page.getByRole("button", { name: "打开会话列表" }).press("Enter")
    }
    await page.getByRole("button", { name: new RegExp(`^${sessionTitle}`) }).click()

    const inlinePreview = page.getByRole("button", { name: "查看图片", exact: true })
    await expect(inlinePreview).toBeVisible()
    const resourceToggle = page.getByRole("button", { name: "资源面板", exact: true })
    if (
      !fromMessage &&
      (await resourceToggle.getAttribute("aria-expanded")) !== "true"
    ) {
      await resourceToggle.press("Enter")
    }
    if (compact && fromMessage) await expect(resourceToggle).toHaveAttribute("aria-expanded", "false")
    const resources = page.getByRole("complementary", { name: "会话资源" })
    if (!fromMessage) {
      const images = resources.locator("details").filter({ hasText: "会话影像" })
      await expect(images.locator("summary")).toBeVisible()
      if (await images.getAttribute("open") === null) await images.locator("summary").click()
    }
    const trigger = fromMessage
      ? inlinePreview
      : resources.getByRole("button", { name: "上传的影像" })
    await trigger.press("Enter")

    const preview = page.getByRole("dialog", { name: "图片预览" })
    const close = preview.getByRole("button", { name: "关闭预览" })
    const original = preview.getByRole("link", { name: /原图/ })
    await expect(close).toBeFocused()
    const image = preview.getByRole("img", { name: "预览" })
    await expect(image).toBeVisible()
    await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0)
    await expect(original).toHaveAttribute("href", imagePath)

    await page.keyboard.press("Shift+Tab")
    await expect(original).toBeFocused()
    await page.keyboard.press("Shift+Tab")
    await expect(close).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(original).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(close).toBeFocused()

    await page.keyboard.press("Escape")
    await expect(preview).toBeHidden()
    await expect(trigger).toBeFocused()

    await trigger.press("Enter")
    await close.click()
    await expect(preview).toBeHidden()
    await expect(trigger).toBeFocused()

    if (entry === "消息缩略图") {
      const bounds = await resourceToggle.boundingBox()
      if (!bounds) throw new Error("资源面板按钮不可见")
      await trigger.press("Enter")
      await expect(close).toBeFocused()
      await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      await expect(preview).toBeHidden()
      await expect(resourceToggle).toHaveAttribute("aria-expanded", "false")
      await expect(trigger).toBeFocused()
    }
  })
}
