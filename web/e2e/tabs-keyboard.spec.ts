import { expect, test, type Locator, type Page } from "@playwright/test"
import workbench from "./fixtures/news-workbench.json" with { type: "json" }

test.describe.configure({ mode: "parallel" })

const emptyPage = { records: [], current: 1, size: 20, total: 0, pages: 1 }
const doc = {
  id: "49",
  fileName: "合成文档.md",
  title: "合成文档",
  fileType: "md",
  status: 1,
  chunkCount: 1,
  fileSize: "256",
  createTime: "2026-11-29T10:00:00Z",
}

test.beforeEach(async ({ page }) => {
  // 键盘用例直接进入工作区；首次过渡页由 Agent 自己的用例覆盖。
  await page.addInitScript(() => localStorage.setItem("iris_agent_intro_seen", "1"))
  const data: Record<string, unknown> = {
    "/api/user/get/login": workbench.session,
    "/api/notifications": emptyPage,
    "/api/notifications/unread-count": 0,
    "/api/admin/feedback/pending-count": 0,
    "/api/agent/sessions": [],
    "/api/admin/news-workbench/overview": workbench.overview,
    "/api/admin/news-workbench/candidates": emptyPage,
    "/api/admin/news-workbench/materials": emptyPage,
    "/api/admin/news-workbench/tasks": emptyPage,
    "/api/knowledge/list/page": { ...emptyPage, records: [doc], total: 1 },
    "/api/knowledge/get/49": {
      ...doc,
      previewKind: "text",
      chunksReadable: true,
      chunks: [{ index: 0, text: "这是切片内容", chars: 6 }],
    },
  }
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === "/api/knowledge/49/content") {
      return route.fulfill({ contentType: "text/markdown; charset=utf-8", body: "这是原文内容" })
    }
    return route.fulfill({ json: { code: 0, msg: "ok", data: data[path] ?? null } })
  })
})

async function expectActivePanel(page: Page, tab: Locator, name: string | RegExp) {
  const panel = page.getByRole("tabpanel", { name, exact: typeof name === "string" })
  await expect(tab).toHaveAttribute("aria-selected", "true")
  await expect(tab).toHaveAttribute("tabindex", "0")
  await expect(panel).toBeVisible()
  const panelId = await panel.getAttribute("id")
  expect(panelId).toBeTruthy()
  await expect(tab).toHaveAttribute("aria-controls", panelId!)
  await expect(page.getByRole("tabpanel")).toHaveCount(1)
  return panel
}

test("通知范围可用键盘操作，并将当前筛选状态暴露给辅助技术", async ({ page }) => {
  await page.goto("/notifications")
  const scope = page.getByRole("group", { name: "通知范围" })
  const unread = scope.getByRole("button", { name: "未读", pressed: true })
  const all = scope.getByRole("button", { name: "全部", pressed: false })
  await unread.focus()
  await page.keyboard.press("Tab")
  await expect(all).toBeFocused()
  const response = page.waitForRequest((request) => {
    const url = new URL(request.url())
    return url.pathname === "/api/notifications" && !url.searchParams.has("unreadOnly")
  })
  await page.keyboard.press("Space")
  await response
  await expect(scope.getByRole("button", { name: "全部", pressed: true })).toBeFocused()
  await expect(scope.getByRole("button", { name: "未读", pressed: false })).toBeVisible()
})

test("Agent 资源面板支持方向键和 Home/End，并命名当前面板", async ({ page }) => {
  await page.goto("/agent")
  const toggle = page.getByRole("button", { name: "资源面板", exact: true })
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  const group = page.getByRole("radiogroup", { name: "资源面板视图" })
  const evidence = group.getByRole("radio", { name: "证据与资源" })
  const summary = group.getByRole("radio", { name: "对话摘要" })

  await expect(evidence).toBeChecked()
  await evidence.focus()
  await page.keyboard.press("ArrowRight")
  await expect(summary).toBeFocused()
  await expect(summary).toBeChecked()
  await expect(page.getByRole("heading", { name: "本次对话摘要" })).toBeVisible()
  await page.keyboard.press("Home")
  await expect(evidence).toBeFocused()
  await expect(evidence).toBeChecked()
})

test("资讯工作台用方向键浏览，显式激活后才加载目标面板", async ({ page }) => {
  const requests = { materials: 0, tasks: 0 }
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (path === "/api/admin/news-workbench/materials") requests.materials++
    if (path === "/api/admin/news-workbench/tasks") requests.tasks++
  })
  await page.goto("/admin/news-workbench")
  const tabs = page.getByRole("tablist", { name: "资讯引擎工作台视图" })
  const candidates = tabs.getByRole("tab", { name: "精选候选" })
  const curation = tabs.getByRole("tab", { name: "AI 精选" })
  const tasks = tabs.getByRole("tab", { name: "采集任务" })
  const panel = await expectActivePanel(page, candidates, "精选候选")
  await candidates.focus()
  await page.keyboard.press("ArrowRight")
  await expect(curation).toBeFocused()
  await expect(candidates).toHaveAttribute("aria-selected", "true")
  expect(requests).toEqual({ materials: 0, tasks: 0 })
  await page.keyboard.press("Tab")
  await expect(panel).toBeFocused()
  await page.keyboard.press("Shift+Tab")
  await expect(candidates).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(curation).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\?tab=curation$/)
  await expectActivePanel(page, curation, "AI 精选")
  await expect.poll(() => requests.materials).toBe(1)
  expect(requests.tasks).toBe(0)
  await page.keyboard.press("ArrowRight")
  await expect(tasks).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\?tab=tasks$/)
  await expectActivePanel(page, tasks, "采集任务")
  await expect.poll(() => requests.tasks).toBe(1)
})

test("资讯编辑可用键盘切到预览并返回，保留已填写内容", async ({ page }) => {
  await page.goto("/admin/news/new/edit")
  const title = page.getByRole("textbox", { name: "标题", exact: true })
  await title.fill("待预览的合成资讯")
  const tabs = page.getByRole("tablist", { name: "编辑视图" })
  const edit = tabs.getByRole("tab", { name: "编辑" })
  const preview = tabs.getByRole("tab", { name: "预览" })
  await expectActivePanel(page, edit, "编辑")
  await edit.focus()
  await page.keyboard.press("ArrowRight")
  await expect(preview).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(page.getByRole("button", { name: "创建", exact: true })).toBeFocused()
  await page.keyboard.press("Shift+Tab")
  await expect(edit).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(preview).toBeFocused()
  await page.keyboard.press("Enter")
  const panel = await expectActivePanel(page, preview, "预览")
  await expect(panel.getByRole("heading", { name: "待预览的合成资讯" })).toBeVisible()
  await page.keyboard.press("ArrowLeft")
  await expect(edit).toBeFocused()
  await page.keyboard.press("Space")
  await expectActivePanel(page, edit, "编辑")
  await expect(title).toHaveValue("待预览的合成资讯")
})

test("窄屏知识库在原文和切片之间切换，面板由各自页签命名", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/admin/knowledge")
  await page.getByRole("button", { name: `预览文档：${doc.fileName}` }).press("Enter")
  const tabs = page.getByRole("tablist", { name: "文档视图" })
  const reader = tabs.getByRole("tab", { name: "原文" })
  const chunks = tabs.getByRole("tab", { name: /^切片/ })
  const readerPanel = await expectActivePanel(page, reader, "原文")
  await expect(readerPanel.getByText("这是原文内容")).toBeVisible()

  await page.getByRole("button", { name: "关闭文档工作区" }).focus()
  await page.keyboard.press("Tab")
  await expect(reader).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(chunks).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(readerPanel).toBeFocused()
  await page.keyboard.press("Shift+Tab")
  await expect(reader).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(chunks).toBeFocused()
  await page.keyboard.press("Enter")
  const chunksPanel = await expectActivePanel(page, chunks, /^切片/)
  await expect(chunksPanel.getByText("这是切片内容")).toBeVisible()
})
