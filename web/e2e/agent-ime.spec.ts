import { expect, test } from "@playwright/test"

const sessionId = "synthetic-thread"
const originalTitle = "原会话标题"
const renamePath = `/api/agent/sessions/${sessionId}/title`
const chatPath = "/api/agent/chat/stream"

test.beforeEach(async ({ page }) => {
  let title = originalTitle
  const envelope = (data: unknown) => ({ json: { code: 0, msg: "ok", data } })

  await page.route("**/api/**", async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname

    if (path === "/api/user/get/login") {
      return route.fulfill(envelope({
        id: "9",
        userName: "合成用户",
        userAccount: "synthetic",
        userRole: "user",
      }))
    }
    if (path === "/api/agent/sessions" && request.method() === "GET") {
      return route.fulfill(envelope([{ sessionId, title, updatedTime: "2026-11-29T10:00:00" }]))
    }
    if (path === renamePath && request.method() === "PUT") {
      title = request.postDataJSON().title
      return route.fulfill(envelope(true))
    }
    if (path === chatPath && request.method() === "POST") {
      return route.fulfill({ contentType: "text/event-stream", body: "event: done\ndata: {}\n\n" })
    }
    return route.fulfill(envelope(null))
  })

  await page.goto("/agent?intro=0")
})

const compositionEvents = [
  { key: "Enter", isComposing: true, keyCode: 13 },
  { key: "Enter", isComposing: false, keyCode: 229 },
]

for (const signal of compositionEvents) {
  const name = signal.isComposing ? "isComposing" : "keyCode 229"

  test(`组字确认 Enter（${name}）后，只有普通 Enter 保存会话标题`, async ({ page }) => {
    const titles: string[] = []
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === renamePath && request.method() === "PUT") {
        titles.push(request.postDataJSON().title)
      }
    })

    await page.getByRole("button", { name: `会话操作：${originalTitle}` }).click()
    await page.getByRole("menuitem", { name: "重命名" }).click()
    const input = page.getByRole("textbox", { name: "会话标题" })
    await input.fill("正在组字的标题")
    await input.dispatchEvent("keydown", signal)
    await expect(input).toBeEditable()
    await expect(input).toHaveValue("正在组字的标题")
    expect(titles).toEqual([])

    await input.fill("确认后的标题")
    await input.press("Enter")

    await expect(page.getByRole("button", { name: "会话操作：确认后的标题" })).toBeVisible()
    expect(titles).toEqual(["确认后的标题"])
  })

  test(`组字确认 Enter（${name}）和 Shift+Enter 不发送聊天消息`, async ({ page }) => {
    const messages: string[] = []
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === chatPath && request.method() === "POST") {
        messages.push(request.postDataJSON().message)
      }
    })

    const input = page.locator(".prompt__input")
    await input.fill("正在组字的消息")
    await input.dispatchEvent("keydown", signal)
    await expect(input).toBeEditable()
    await expect(input).toHaveValue("正在组字的消息")

    await input.press("End")
    await input.press("Shift+Enter")
    await expect(input).toHaveValue("正在组字的消息\n")
    expect(messages).toEqual([])

    await page.keyboard.insertText("第二行")
    await input.press("Enter")

    await expect.poll(() => messages).toEqual(["正在组字的消息\n第二行"])
  })
}
