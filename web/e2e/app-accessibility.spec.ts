import { expect, test } from "@playwright/test"
import workbench from "./fixtures/news-workbench.json" with { type: "json" }

const emptyPage = { records: [], current: 1, size: 20, total: 0, pages: 1 }

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname
    const data: Record<string, unknown> = {
      "/api/user/get/login": workbench.session,
      "/api/user/list/page/vo": emptyPage,
      "/api/notifications": emptyPage,
      "/api/notifications/unread-count": 0,
      "/api/admin/feedback/pending-count": 0,
      "/api/agent/sessions": [],
    }
    return route.fulfill({ json: { code: 0, msg: "", data: data[path] ?? null } })
  })
})

test("#130 登录凭据错误显示可操作的提示", async ({ page }) => {
  await page.route("**/api/user/login", (route) => route.fulfill({
    json: { code: 40000, msg: "用户不存在或密码错误", data: null },
  }))
  await page.goto("/login")
  await page.locator("#account").fill("synthetic-user")
  await page.locator("#password").fill("Synthetic-wrong-2026!")
  await page.getByRole("button", { name: "登录", exact: true }).click()
  await expect(page.getByText("账号或密码不对", { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/login$/)
})

test("#131 显示和筛选现有专业角色，保存资料时保留角色", async ({ page }) => {
  const users = [
    { id: "23", userAccount: "synthetic-doctor", userName: "合成医生", userRole: "doctor" },
    { id: "24", userAccount: "synthetic-reviewer", userName: "合成审核员", userRole: "evidence_reviewer" },
  ]
  await page.route("**/api/user/list/page/vo", (route) => {
    const { userRole } = route.request().postDataJSON()
    const records = userRole ? users.filter((user) => user.userRole === userRole) : users
    return route.fulfill({ json: { code: 0, msg: "", data: { ...emptyPage, records, total: records.length } } })
  })
  await page.route("**/api/user/update", (route) =>
    route.fulfill({ json: { code: 0, msg: "", data: true } }),
  )

  await page.goto("/admin/users")
  const doctor = page.getByRole("row").filter({ hasText: "synthetic-doctor" })
  const reviewer = page.getByRole("row").filter({ hasText: "synthetic-reviewer" })
  await expect(doctor.getByText("医生", { exact: true })).toBeVisible()
  await expect(reviewer.getByText("领域审核人员", { exact: true })).toBeVisible()

  const scope = page.getByRole("group", { name: "角色 · ROLE" })
  const filter = scope.getByRole("button", { name: "医生", exact: true })
  const filteredRequest = page.waitForRequest((request) =>
    new URL(request.url()).pathname === "/api/user/list/page/vo"
    && request.postDataJSON().userRole === "doctor",
  )
  await filter.press("Enter")
  await filteredRequest
  await expect(filter).toHaveAttribute("aria-pressed", "true")
  await expect(reviewer).toHaveCount(0)

  await doctor.getByRole("button", { name: "编辑用户：synthetic-doctor" }).click()
  const edit = page.getByRole("dialog", { name: "编辑用户" })
  const role = edit.getByRole("combobox", { name: "角色" })
  await expect(role).toHaveValue("doctor")
  await expect(role).toHaveAccessibleDescription("医生与领域审核人员角色需由运维开通。")
  await edit.getByRole("textbox", { name: "用户名" }).fill("更新的医生昵称")
  const request = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/user/update")
  await edit.getByRole("button", { name: "保存" }).click()
  const body = (await request).postDataJSON()
  expect(body).toMatchObject({ id: "23", userName: "更新的医生昵称" })
  expect(body).not.toHaveProperty("userRole")
  await expect(edit).toBeHidden()
})

test("#181 原生密码和日期控件同步系统主题、手动切换和刷新", async ({ page }) => {
  const root = page.locator("html")
  const scheme = page.locator('meta[name="color-scheme"]')
  await page.emulateMedia({ colorScheme: "light" })
  await page.goto("/login")
  const password = page.locator("#password")
  await expect(password).toHaveCSS("color-scheme", "light")
  await expect(scheme).toHaveAttribute("content", "light dark")

  await page.emulateMedia({ colorScheme: "dark" })
  await expect(root).toHaveClass(/\bdark\b/)
  await expect(password).toHaveCSS("color-scheme", "dark")
  await page.emulateMedia({ colorScheme: "light" })
  await expect(password).toHaveCSS("color-scheme", "light")

  await page.goto("/admin/users")
  const date = page.getByLabel("注册时间起")
  await expect(date).toHaveCSS("color-scheme", "light")
  await page.getByRole("button", { name: "切换到深色主题" }).click()
  await expect(date).toHaveCSS("color-scheme", "dark")
  await expect(scheme).toHaveAttribute("content", "dark")
  await page.reload()
  await expect(date).toHaveCSS("color-scheme", "dark")

  await page.emulateMedia({ colorScheme: "dark" })
  await page.getByRole("button", { name: "切换到浅色主题" }).click()
  await expect(date).toHaveCSS("color-scheme", "light")
  await expect(scheme).toHaveAttribute("content", "light")
  await page.goto("/login")
  await expect(password).toHaveCSS("color-scheme", "light")
  await page.reload()
  await expect(password).toHaveCSS("color-scheme", "light")
})

test("#181 应用入口脚本加载前就应用已保存的主题", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" })
  await page.addInitScript(() => localStorage.setItem("theme", "dark"))
  await page.route(/(?:\/src\/main\.tsx|\/assets\/index[^/]*\.js)(?:\?|$)/, (route) => route.abort())
  await page.goto("/login")
  await expect(page.locator("#root")).toBeEmpty()
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark")
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", "dark")
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#0b1425")
})

test("#182 单按 D 不切换主题，主题按钮仍可通过键盘切换并记住选择", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" })
  await page.goto("/login")
  const main = page.getByRole("main")
  await expect(page.locator("#password")).toBeVisible()
  await main.focus()
  await page.keyboard.press("d")
  await page.keyboard.press("D")
  await expect(page.locator("html")).toHaveClass(/\blight\b/)
  expect(await page.evaluate(() => localStorage.getItem("theme"))).toBeNull()

  await page.goto("/admin/users")
  const toggle = page.getByRole("button", { name: "切换到深色主题" })
  await toggle.press("Space")
  await expect(toggle).toHaveAttribute("aria-pressed", "true")
  await page.reload()
  await expect(toggle).toHaveAttribute("aria-pressed", "true")
})

test("#183 主要路由可用标题区分，站内导航和历史记录同步更新", async ({ page }) => {
  for (const [path, title] of [
    ["/", "Iris · 眼底影像判读"],
    ["/login", "登录 · Iris"],
    ["/notifications", "通知 · Iris"],
    ["/admin/users", "用户管理 · Iris"],
    ["/not-a-product-route", "页面未找到 · Iris"],
  ]) {
    await page.goto(path)
    await expect(page).toHaveTitle(title)
  }

  await page.goto("/diagnosis")
  await expect(page).toHaveTitle("眼底影像判读 · Iris")
  const nav = page.getByRole("navigation", { name: "主导航" })
  await nav.getByRole("link", { name: "诊断 Agent" }).click()
  await expect(page).toHaveTitle("诊断 Agent · Iris")
  await page.goBack()
  await expect(page).toHaveTitle("眼底影像判读 · Iris")
  await page.goForward()
  await expect(page).toHaveTitle("诊断 Agent · Iris")
  await page.reload()
  await expect(page).toHaveTitle("诊断 Agent · Iris")
})

test("#184 初始密码标为新密码，并保留验证、服务端错误和提交行为", async ({ page }) => {
  let attempts = 0
  await page.route("**/api/user/add", (route) => {
    attempts++
    return route.fulfill({
      json: attempts === 1
        ? { code: 40000, msg: "合成校验错误", data: null }
        : { code: 0, msg: "", data: "123" },
    })
  })
  await page.goto("/admin/users")
  await page.getByRole("button", { name: "新建用户", exact: true }).first().click()
  const dialog = page.getByRole("dialog", { name: "新建用户" })
  const password = dialog.getByLabel("初始密码")
  const create = dialog.getByRole("button", { name: "创建" })
  await expect(password).toHaveAttribute("type", "password")
  await expect(password).toHaveAttribute("autocomplete", "new-password")
  await dialog.getByLabel("账号", { exact: true }).fill("synthetic-user")
  await create.click()
  await expect(dialog.getByText("必须提供初始密码")).toBeVisible()
  expect(attempts).toBe(0)

  await password.fill("Synthetic-only-2026!")
  await create.click()
  await expect(dialog.getByText("这次请求的条件不对，换个条件再试。")).toBeVisible()
  const request = page.waitForRequest((req) => new URL(req.url()).pathname === "/api/user/add")
  await create.click()
  expect((await request).postDataJSON()).toMatchObject({
    userAccount: "synthetic-user",
    userPassword: "Synthetic-only-2026!",
  })
  await expect(dialog).toBeHidden()
  await expect(page.getByText("已新建用户")).toBeVisible()
})
