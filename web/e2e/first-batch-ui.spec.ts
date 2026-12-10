import { expect, test, type Page, type Route } from "@playwright/test"

/**
 * 首批 UI 改版（DS-00 母版）· 浏览器夹具验收。
 *
 * 覆盖：1440px 与 390px × 浅色与深色；顶栏当前态；手机抽屉键盘与焦点返回；
 * 首页资讯三态（加载 / 空 / 失败）与最多三条；判读页上传、等待、成功、拒识、错误；
 * 触控尺寸、窄屏溢出、无 WebGL 时的基本操作。
 *
 * 全部接口走 `page.route` 合成夹具：**没有真实患者数据，也没有真实后端**。
 * 真实服务联调另记（见 e2e/README.md 的口径），不在本文件里冒充。
 */

const SHOTS = process.env.FIRST_BATCH_SHOTS ?? "test-results/first-batch-ui"

/** 仓库自带的非患者示例影像（138 KB，远低于 2 MB 上限）。 */
const SAMPLE_IMAGE = "public/fundus-demo.jpg"

const NEWS_RECORDS = [
  {
    id: "901",
    title: "合成资讯一：眼底影像与随访",
    publishTime: "2026-12-01 10:00:00",
    content: "<p>这是合成正文，用来验证首页资讯区只显示真实接口字段。</p>",
  },
  {
    id: "902",
    title: "合成资讯二：证据与溯源",
    publishTime: "2026-11-28 09:00:00",
    content: "<p>合成正文第二篇。</p>",
  },
  {
    id: "903",
    title: "合成资讯三：人工复核队列",
    publishTime: "2026-11-25 09:00:00",
    content: "<p>合成正文第三篇。</p>",
  },
]

type NewsMode = "ok" | "empty" | "error" | "pending"
type DiagnosisMode = "ok" | "rejected" | "error" | "gate"

const CLASSIFIED = {
  id: "42",
  url: "https://cdn.example/synthetic.jpg",
  result: "正常",
  confidence: 0.9,
  probability: 0.9,
  modelVersion: "v0.0.0-synthetic",
  requiresReview: false,
}

const REJECTED = {
  id: "43",
  url: "https://cdn.example/synthetic.jpg",
  aiRejected: true,
  requiresReview: true,
  abstainReason: "QUALITY_FAIL",
}

function envelope(data: unknown) {
  return { code: 0, msg: "", data }
}

async function mockApi(
  page: Page,
  options: {
    news?: NewsMode
    diagnosis?: DiagnosisMode
    gate?: Promise<void>
    agentUploadFailure?: Promise<void>
  } = {},
) {
  const news = options.news ?? "ok"
  const diagnosis = options.diagnosis ?? "ok"

  await page.route("**/api/**", async (route: Route) => {
    const path = new URL(route.request().url()).pathname

    if (path.endsWith("/user/get/login")) {
      const user = options.agentUploadFailure
        ? { id: "9", userName: "合成用户", userAccount: "synthetic", userRole: "user" }
        : null
      return route.fulfill({ json: envelope(user) })
    }
    if (path.endsWith("/agent/image/upload") && options.agentUploadFailure) {
      await options.agentUploadFailure
      return route.fulfill({ status: 400, json: { code: 40000, msg: "合成上传错误", data: null } })
    }
    if (path.endsWith("/notifications/unread-count")) {
      return route.fulfill({ json: envelope(0) })
    }
    if (path.endsWith("/news/list/page/vo")) {
      if (news === "pending") {
        await new Promise(() => {})
      }
      if (news === "error") {
        return route.fulfill({
          status: 500,
          json: { code: 50000, msg: "合成服务错误", data: null },
        })
      }
      const records = news === "empty" ? [] : NEWS_RECORDS
      return route.fulfill({
        json: envelope({ records, total: records.length, current: 1, size: 3, pages: 1 }),
      })
    }
    if (path.endsWith("/diagnosis/diagnosis")) {
      if (diagnosis === "gate") {
        await options.gate
      }
      if (diagnosis === "error") {
        return route.fulfill({
          status: 500,
          json: { code: 50000, msg: "合成服务错误", data: null },
        })
      }
      return route.fulfill({ json: envelope(diagnosis === "rejected" ? REJECTED : CLASSIFIED) })
    }
    if (path.includes("/diagnosis/cancel/")) {
      return route.fulfill({ json: envelope({ runId: "synthetic", outcome: "CANCELLED" }) })
    }
    return route.fulfill({ json: envelope(null) })
  })
}

async function expectTouchTargets(page: Page, selector: string) {
  const targets = page.locator(selector).and(page.locator(":not([inert])"))
  await expect(targets.first()).toBeVisible()
  for (const target of await targets.all()) {
    const name = await target.getAttribute("aria-label") ?? (await target.textContent())?.trim()
    await expect.poll(() => target.evaluate((el) => {
      const { width, height } = el.getBoundingClientRect()
      return Math.min(width, height)
    }), { message: `${name || selector} 的触控目标宽高均应至少为 44px` }).toBeGreaterThanOrEqual(44)
  }
}

async function expectNoHorizontalOverflow(page: Page, width: number) {
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(scrollWidth, `${width}px 不应横向溢出`).toBeLessThanOrEqual(width)
}

const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900, mobile: false },
  { name: "390", width: 390, height: 844, mobile: true },
] as const

for (const viewport of VIEWPORTS) {
  for (const theme of ["light", "dark"] as const) {
    test(`首页 · ${viewport.name}px · ${theme} · 长页结构与顶栏当前态`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.emulateMedia({ colorScheme: theme })
      await mockApi(page, { news: "ok" })
      await page.goto("/")

      // 主题同步到 data-theme（Glisse 按它取色）。
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme)

      await expect(page.getByRole("heading", { name: "更清晰地理解眼科影像" })).toBeVisible()
      await expect(page.locator(".home-task").first()).toBeVisible()
      await expect(page.getByRole("heading", { name: /研究与动态/ })).toBeVisible()
      await expect(page.locator(".home-trust__item")).toHaveCount(4)
      // 长页章节：01–05 五个 chapter，加上末尾的「开始判读」。
      await expect(page.locator(".home-chapter")).toHaveCount(5)
      await expect(page.getByRole("heading", { name: "模型读的是这些结构" })).toBeVisible()
      await expect(page.getByRole("heading", { name: "先读一张片子试试" })).toBeVisible()

      // 资讯区最多三条，且都是接口给的字段。
      await expect(page.locator(".home-news__item")).toHaveCount(3)
      await expect(page.getByText("合成资讯一：眼底影像与随访")).toBeVisible()

      // 顶栏：首页没有匹配的导航项，不伪造当前态；也没有主 CTA。
      await expect(page.locator('.product-head__link[aria-current="page"]')).toHaveCount(0)
      await expect(page.locator(".product-head__cta")).toHaveCount(0)
      await expect(page.getByRole("button", { name: /切换到(浅色|暗色)主题/ })).toBeVisible()

      await expectNoHorizontalOverflow(page, viewport.width)
      if (viewport.mobile) {
        await expectTouchTargets(page, ".home-hero__cta .lg-button, .home-chip")
      }

      await page.screenshot({
        path: `${SHOTS}/home-${viewport.name}-${theme}.png`,
        fullPage: true,
      })
    })

    test(`判读 · ${viewport.name}px · ${theme} · 任务条 + 观片框 + 两个分段`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.emulateMedia({ colorScheme: theme })
      await mockApi(page, { diagnosis: "ok" })
      await page.goto("/diagnosis")

      await expect(page.getByRole("region", { name: "当前影像任务" })).toBeVisible()
      await expect(page.getByRole("radio", { name: "判读摘要" })).toBeVisible()
      await expect(page.getByRole("radio", { name: "任务信息" })).toBeVisible()
      // 当前路由高亮在判读入口上。
      await expect(
        page.locator('.product-head__link[aria-current="page"][href="/diagnosis"]'),
      ).toHaveCount(1)

      await page.screenshot({
        path: `${SHOTS}/diagnosis-empty-${viewport.name}-${theme}.png`,
        fullPage: true,
      })

      // 上传 → 任务条显示文件名 → 观片框出现原图。
      await page.locator('input[type="file"]').setInputFiles(SAMPLE_IMAGE)
      await expect(page.getByText("fundus-demo.jpg").first()).toBeVisible()
      const image = page.locator(".dx-viewer__img")
      await expect(image).toBeVisible()
      // 原图保持原色：没有滤镜。
      await expect(image).toHaveCSS("filter", "none")

      // 缩放 / 重置可用。
      const before = await image.boundingBox()
      await page.getByRole("button", { name: "放大" }).click()
      const zoomed = await image.boundingBox()
      expect(zoomed!.width).toBeGreaterThan(before!.width)
      await page.getByRole("button", { name: "重置" }).click()
      const reset = await image.boundingBox()
      expect(Math.round(reset!.width)).toBe(Math.round(before!.width))

      // 分段切换。
      await page.getByRole("radio", { name: "任务信息" }).click()
      await expect(page.getByRole("heading", { name: "任务信息" })).toBeVisible()
      await page.getByRole("radio", { name: "判读摘要" }).click()

      // 开始判读 → 成功。
      await page.getByRole("button", { name: "开始判读" }).click()
      await expect(page.getByText("已给出分类")).toBeVisible()
      await expect(page.getByRole("link", { name: "查看完整报告" })).toHaveAttribute(
        "href",
        "/records/42",
      )

      await page.screenshot({
        path: `${SHOTS}/diagnosis-done-${viewport.name}-${theme}.png`,
        fullPage: true,
      })

      await expectNoHorizontalOverflow(page, viewport.width)
      if (viewport.mobile) {
        await expectTouchTargets(
          page,
          ".dx-bar__actions .lg-button, .lg-toolbar-item, .lg-segmented .lg-tab",
        )
      }
    })
  }
}

test("首页样本局部：灯箱能翻页，Esc 关闭", async ({ page }) => {
  await mockApi(page, { news: "ok" })
  await page.goto("/")

  await page.locator(".home-specimen__open").first().click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole("heading", { name: "血管弓" })).toBeVisible()

  // 上一轮这里被 backdrop 盖住点不动：断言的是能真的点进去。
  await dialog.getByRole("button", { name: "下一张" }).click()
  await expect(dialog.getByRole("heading", { name: "黄斑" })).toBeVisible()

  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
})

test("首页资讯三态：加载 / 空列表 / 失败", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })

  await mockApi(page, { news: "pending" })
  await page.goto("/")
  await expect(page.getByText("正在加载资讯…")).toBeAttached()
  await page.screenshot({ path: `${SHOTS}/home-news-loading.png`, fullPage: false })

  await page.unrouteAll({ behavior: "ignoreErrors" })
  await mockApi(page, { news: "empty" })
  await page.goto("/")
  await expect(page.getByText(/资讯库里还没有条目/)).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/home-news-empty.png`, fullPage: false })

  await page.unrouteAll({ behavior: "ignoreErrors" })
  await mockApi(page, { news: "error" })
  await page.goto("/")
  await expect(page.getByText("资讯没能读出来")).toBeVisible()
  await expect(page.getByRole("button", { name: "重试" })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/home-news-error.png`, fullPage: false })
})

test("判读 · 等待提示单独成层，成功后消失", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await mockApi(page, { diagnosis: "gate", gate })
  await page.goto("/diagnosis")
  await page.locator('input[type="file"]').setInputFiles(SAMPLE_IMAGE)
  await page.getByRole("button", { name: "开始判读" }).click()

  const waiting = page.getByRole("status")
  await expect(waiting).toBeVisible()
  await expect(waiting).toContainText("正在判读 · 已等待")
  // 等待提示是独立的一层，不改影像本身的颜色。
  await expect(page.locator(".dx-viewer__img")).toHaveCSS("filter", "none")
  await page.screenshot({ path: `${SHOTS}/diagnosis-waiting-1440.png`, fullPage: false })

  release()
  await expect(page.getByText("已给出分类")).toBeVisible()
  await expect(page.getByRole("status")).toHaveCount(0)
})

test("判读 · 拒识与失败各自如实呈现", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })

  await mockApi(page, { diagnosis: "rejected" })
  await page.goto("/diagnosis")
  await page.locator('input[type="file"]').setInputFiles(SAMPLE_IMAGE)
  await page.getByRole("button", { name: "开始判读" }).click()
  await expect(page.getByText("模型未给出结论")).toBeVisible()
  await expect(page.getByText(/已转入人工复核队列/)).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/diagnosis-rejected-1440.png`, fullPage: false })

  await page.unrouteAll({ behavior: "ignoreErrors" })
  await mockApi(page, { diagnosis: "error" })
  await page.goto("/diagnosis")
  await page.locator('input[type="file"]').setInputFiles(SAMPLE_IMAGE)
  await page.getByRole("button", { name: "开始判读" }).click()
  // 失败不冒充结果：给出故障提示与重试入口，且不显示任何分类结论。
  await expect(page.locator(".dx__fault")).toBeVisible()
  await expect(page.getByText("已给出分类")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "重试" })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/diagnosis-error-1440.png`, fullPage: false })
})

test("手机抽屉：焦点进入、Escape 关闭、焦点回到汉堡", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockApi(page)
  await page.goto("/")

  const burger = page.getByRole("button", { name: "打开导航" })
  await expect(burger).toBeVisible()
  await burger.click()
  const drawer = page.getByRole("dialog", { name: "主导航" })
  await expect(drawer).toBeVisible()

  const close = drawer.getByRole("button", { name: "关闭导航" })
  await expect(close).toBeFocused()
  await expect(page.locator("#root")).toHaveAttribute("inert", "")
  await page.locator(".skip-link").evaluate((link: HTMLAnchorElement) => link.focus())
  await expect(close).toBeFocused()
  await page.keyboard.press("Shift+Tab")
  await expect(drawer.getByRole("link", { name: "登录" })).toBeFocused()

  await page.keyboard.press("Escape")
  await expect(drawer).toBeHidden()
  await expect(page.locator("#root")).not.toHaveAttribute("inert", "")
  await expect(burger).toBeFocused()
})

test("无 WebGL：判读流程仍可上传、等待、出结果", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // 把所有 WebGL 上下文掐掉：Glisse 的折射玻璃与任何 GPU 渲染器都必须能降级。
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function patched(
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      if (String(type).includes("webgl")) return null
      return (original as unknown as (...args: unknown[]) => unknown).apply(this, [type, ...rest])
    } as typeof HTMLCanvasElement.prototype.getContext
  })
  await mockApi(page, { diagnosis: "ok" })
  await page.goto("/diagnosis")

  await page.locator('input[type="file"]').setInputFiles(SAMPLE_IMAGE)
  await page.getByRole("button", { name: "开始判读" }).click()
  await expect(page.getByText("已给出分类")).toBeVisible()
  // 控件没有被降级成不可用。
  await expect(page.getByRole("button", { name: "放大" })).toBeEnabled()
  await expect(page.getByRole("radio", { name: "任务信息" })).toBeEnabled()
  await page.screenshot({ path: `${SHOTS}/diagnosis-no-webgl-1440.png`, fullPage: false })
})

test("无 WebGL + 390px：移动抽屉不被玻璃顶栏截断，关闭按钮收回焦点", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function patched(
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      if (String(type).includes("webgl")) return null
      return (original as unknown as (...args: unknown[]) => unknown).apply(this, [type, ...rest])
    } as typeof HTMLCanvasElement.prototype.getContext
  })
  await mockApi(page)
  await page.goto("/")

  const burger = page.getByRole("button", { name: "打开导航" })
  await burger.click()
  const drawer = page.getByRole("dialog", { name: "主导航" })
  await expect(drawer).toBeVisible()
  const box = await drawer.boundingBox()
  expect(box).not.toBeNull()
  // Portal 到 body 后抽屉必须铺满整个视口高度，不能被 64px 顶栏胶囊夹住。
  expect(box!.height).toBeGreaterThanOrEqual(800)

  await page.getByRole("button", { name: "关闭导航" }).click()
  await expect(drawer).toBeHidden()
  await expect(burger).toBeFocused()
})

test("窄屏 Agent（<1280px）：资源面板抽屉内关闭按钮真正关闭抽屉", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 })
  await page.addInitScript(() => {
    window.localStorage.setItem("iris_agent_intro_seen", "1")
  })
  await mockApi(page)
  await page.goto("/agent")

  const toggle = page.getByRole("button", { name: "资源面板" })
  await toggle.click()
  const dialog = page.getByRole("dialog", { name: "资源面板" })
  await expect(dialog).toBeVisible()

  await dialog.getByRole("button", { name: "关闭资源面板" }).click()
  await expect(dialog).toBeHidden()
})

test("窄屏 Agent：快捷键打开会话抽屉并聚焦搜索框", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 })
  await mockApi(page)
  await page.goto("/agent?intro=0")

  const drawer = page.getByRole("dialog", { name: "会话", exact: true })
  await expect(page.getByRole("button", { name: "打开会话列表" })).toBeVisible()
  await expect(drawer).toBeHidden()
  await page.keyboard.press("ControlOrMeta+k")
  await expect(drawer.getByLabel("搜索会话")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(drawer).toBeHidden()
})

test("Agent 首次上传失败：原文、原附件和等待期间的新草稿都保留", async ({ page }) => {
  let rejectUpload!: () => void
  const agentUploadFailure = new Promise<void>((resolve) => { rejectUpload = resolve })
  await mockApi(page, { agentUploadFailure })
  await page.goto("/agent?intro=1")
  try {
    const intro = page.locator(".agent-page.is-intro textarea")
    await intro.fill("第一条问题")
    await page.locator('input[type="file"]').setInputFiles(SAMPLE_IMAGE)
    await intro.press("Enter")

    const workspace = page.locator(".agent-workspace textarea")
    await workspace.fill("等待时输入的新草稿")
    rejectUpload()
    await expect(workspace).toHaveValue("第一条问题\n等待时输入的新草稿")
    await expect(page.getByRole("button", { name: "移除 fundus-demo.jpg" })).toBeVisible()
  } finally {
    rejectUpload()
  }
})

test("Agent 首次发送遇到登录：回跳地址和草稿随登录页保留", async ({ page }) => {
  await mockApi(page)
  await page.route("**/api/user/login", (route) => route.fulfill({
    json: envelope({ id: "9", userName: "合成用户", userAccount: "synthetic", userRole: "user" }),
  }))
  await page.goto("/agent?intro=1")
  const input = page.locator(".agent-page.is-intro textarea")
  await input.fill("登录后继续这条问题")
  await input.press("Enter")
  await expect(page).toHaveURL(/\/login\?redirect=/)
  expect(new URL(page.url()).searchParams.get("redirect")).toBe("/agent?intro=1")

  await page.getByPlaceholder("useraccount").fill("synthetic")
  await page.locator('input[type="password"]').fill("synthetic-password")
  await page.getByRole("button", { name: "登录", exact: true }).click()
  await expect(page).toHaveURL(/\/agent\?intro=1$/)
  await expect(page.locator(".agent-page.is-intro textarea")).toHaveValue("登录后继续这条问题")
})

test("判读全屏：等待提示、缩放读数和退出按钮在全屏内", async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  await mockApi(page, { diagnosis: "gate", gate })
  await page.goto("/diagnosis")
  try {
    await page.locator('input[type="file"]').setInputFiles(SAMPLE_IMAGE)
    await page.getByRole("button", { name: "放大" }).click()
    await page.getByRole("button", { name: "开始判读" }).click()
    await page.getByRole("button", { name: "全屏", exact: true }).click()

    const fullscreen = page.locator(":fullscreen")
    await expect(fullscreen.getByRole("status")).toContainText("正在判读")
    await expect(fullscreen.getByText("150%")).toBeVisible()
    await fullscreen.getByRole("button", { name: "退出全屏" }).click()
    await expect(fullscreen).toHaveCount(0)
    await expect(page.getByRole("button", { name: "全屏", exact: true })).toBeVisible()
  } finally {
    release()
  }
})

test("懒加载页面的骨架保持静态，页面到达后移除", async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  await mockApi(page)
  await page.route(/\/(?:assets\/DiagnosisPage-[^/]+\.js|src\/pages\/DiagnosisPage\.tsx)(?:\?.*)?$/, async (route) => {
    await gate
    await route.continue()
  })
  await page.goto("/diagnosis", { waitUntil: "commit" })
  const bars = page.locator(".iris-page-loading__skeleton span")
  try {
    await expect(bars).toHaveCount(3)
    for (const bar of await bars.all()) await expect(bar).toHaveCSS("animation-name", "none")
  } finally {
    release()
  }
  await expect(page.getByRole("heading", { name: "当前影像任务" })).toBeVisible()
  await expect(bars).toHaveCount(0)
})

test("判读放大观片：左上角不裁切、显示缩放读数、支持直接拖拽平移", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApi(page)
  await page.goto("/diagnosis")

  await page.locator('input[type="file"]').setInputFiles(SAMPLE_IMAGE)
  await page.getByRole("button", { name: "放大" }).click()
  await page.getByRole("button", { name: "放大" }).click()

  await expect(page.locator(".dx-viewer__zoom")).toHaveText("200%")

  const stage = page.locator(".dx-viewer__stage")
  const img = page.locator(".dx-viewer__img")
  const stageBox = (await stage.boundingBox())!
  const imgBox = (await img.boundingBox())!
  // 放大后图片左上角不应落到负坐标不可滚区。
  expect(imgBox.x).toBeGreaterThanOrEqual(stageBox.x - 2)
  expect(imgBox.y).toBeGreaterThanOrEqual(stageBox.y - 2)

  // 拖拽平移：直接跟手改变 scrollLeft/scrollTop。
  const cx = stageBox.x + stageBox.width / 2
  const cy = stageBox.y + stageBox.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx - 120, cy - 80, { steps: 6 })
  await page.mouse.up()

  const scrolled = await stage.evaluate((el) => ({
    left: el.scrollLeft,
    top: el.scrollTop,
  }))
  expect(scrolled.left).toBeGreaterThan(20)
})

declare global {
  interface Window {
    irisReviewLayoutShift: number
    irisReviewWebglDraws: number
  }
}

test("首页连续滚动暂停玻璃绘制，停止后恢复折射", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    window.irisReviewWebglDraws = 0
    const drawArrays = WebGL2RenderingContext.prototype.drawArrays
    WebGL2RenderingContext.prototype.drawArrays = function (...args) {
      window.irisReviewWebglDraws++
      drawArrays.apply(this, args)
    }
  })
  await mockApi(page)
  await page.goto("/")
  const dock = page.locator(".product-head__inner")
  await expect(dock).toHaveAttribute("data-glass-ready", "")
  const during = await dock.evaluate(async (el) => {
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    window.scrollTo({ top: 20, behavior: "instant" })
    await nextFrame()
    await nextFrame()
    const initialDraws = window.irisReviewWebglDraws
    for (let top = 40; top <= 400; top += 20) {
      window.scrollTo({ top, behavior: "instant" })
      await nextFrame()
    }
    return {
      draws: window.irisReviewWebglDraws - initialDraws,
      filter: getComputedStyle(el).backdropFilter,
      canvasVisibility: getComputedStyle(el.querySelector("canvas")!).visibility,
      totalDraws: window.irisReviewWebglDraws,
    }
  })
  expect(during.draws).toBe(0)
  expect(during.filter).toBe("none")
  expect(during.canvasVisibility).toBe("hidden")
  await expect.poll(() => page.evaluate(() => window.irisReviewWebglDraws)).toBeGreaterThan(during.totalDraws)
  await expect(dock.locator("canvas")).toHaveCSS("visibility", "visible")
  await expect(page.getByRole("button", { name: /切换到.*主题/ })).toBeEnabled()
})

test("首页滚动帧预算、布局偏移、实时减弱动效与超宽屏", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApi(page)
  await page.addInitScript(() => {
    window.irisReviewLayoutShift = 0
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { hadRecentInput: boolean; value: number }
        if (!shift.hadRecentInput) window.irisReviewLayoutShift += shift.value
      }
    }).observe({ type: "layout-shift", buffered: true })
  })
  await page.goto("/")
  await expect(page.locator(".home-news__item")).toHaveCount(3)
  await page.locator(".route-stage").evaluate(async (stage) => {
    await document.fonts.ready
    await Promise.all(stage.getAnimations().map((animation) => animation.finished))
  })

  const measureScroll = () => page.evaluate(async () => {
    const frames: number[] = []
    const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
    window.scrollTo({ top: 0, behavior: "instant" })
    await nextFrame()
    const start = await nextFrame()
    let last = start
    const distance = Math.min(800, document.documentElement.scrollHeight - innerHeight)
    for (let i = 1; i <= 48; i++) {
      window.scrollTo({ top: distance * i / 48, behavior: "instant" })
      const now = await nextFrame()
      frames.push(now - last)
      last = now
    }
    frames.sort((a, b) => a - b)
    const median = frames[Math.floor(frames.length / 2)] ?? 0
    const p95 = frames[Math.floor(frames.length * 0.95)] ?? 0
    await nextFrame()
    return { fps: frames.length * 1000 / (last - start), median, p95, layoutShift: window.irisReviewLayoutShift }
  })
  const firstScroll = await measureScroll()
  const warmScroll = await measureScroll()
  await testInfo.attach("home-scroll-metrics", {
    body: JSON.stringify({ firstScroll, warmScroll }),
    contentType: "application/json",
  })
  // 分别记录首轮与预热后的帧预算，保留共享 CI 的调度余量。
  expect(firstScroll.median).toBeLessThan(34)
  expect(warmScroll.median).toBeLessThan(25)
  expect(warmScroll.p95).toBeLessThan(80)
  expect(warmScroll.layoutShift).toBeLessThan(0.1)

  await page.emulateMedia({ reducedMotion: "reduce" })
  await expect(page.locator(".route-stage")).toHaveCSS("animation-name", "none")
  await expect.poll(() => page.locator(".reveal").evaluateAll((elements) =>
    elements.filter((el) => Number(getComputedStyle(el).opacity) < 0.9).length,
  )).toBe(0)

  await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "判读" }).click()
  await expect(page).toHaveURL(/\/diagnosis/)
  await page.setViewportSize({ width: 2240, height: 1080 })
  const overflowWide = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  )
  expect(overflowWide).toBe(false)
})

test("玻璃顶栏实时跟随双主题、跨页保留，空闲停绘并响应减弱动效", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" })
  await page.addInitScript(() => {
    window.irisReviewWebglDraws = 0
    const drawArrays = WebGL2RenderingContext.prototype.drawArrays
    WebGL2RenderingContext.prototype.drawArrays = function (...args) {
      window.irisReviewWebglDraws++
      drawArrays.apply(this, args)
    }
  })
  await mockApi(page)
  await page.goto("/diagnosis")
  const dock = page.locator(".product-head__inner")
  await expect(dock).toHaveAttribute("data-glass-tone", "light")
  await expect(dock).toHaveAttribute("data-glass-ready", "")
  const originalDock = await dock.elementHandle()
  const originalCanvas = await dock.locator("canvas").elementHandle()

  await page.getByRole("button", { name: "切换到暗色主题" }).click()
  await expect(dock).toHaveAttribute("data-glass-tone", "dark")
  await page.getByRole("button", { name: "切换到浅色主题" }).click()
  await expect(dock).toHaveAttribute("data-glass-tone", "light")

  await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "资讯" }).click()
  await expect(page).toHaveURL(/\/news$/)
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  expect(await dock.evaluate((el, initial) => el === initial, originalDock)).toBe(true)
  expect(await dock.locator("canvas").evaluate((el, initial) => el === initial, originalCanvas)).toBe(true)
  await page.mouse.move(5, 500)

  // 等待路由与导航胶囊收尾，再测 350ms 内实际的 WebGL drawArrays 次数。
  await expect.poll(async () => page.evaluate(async () => {
    const start = window.irisReviewWebglDraws
    await new Promise((resolve) => setTimeout(resolve, 350))
    return window.irisReviewWebglDraws - start
  })).toBe(0)
  expect(await page.evaluate(() => window.irisReviewWebglDraws)).toBeGreaterThan(0)
  await testInfo.attach("dock-idle-draws", { body: "0 draws in 350 ms", contentType: "text/plain" })

  await page.emulateMedia({ reducedMotion: "reduce" })
  await expect(dock.locator("canvas")).toHaveCount(0)
  await expect(dock).not.toHaveAttribute("data-glass-ready", "")
  await expect(page.getByRole("button", { name: "切换到暗色主题" })).toBeEnabled()
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await expect(dock).toHaveAttribute("data-glass-ready", "")

  // 404 也是产品路由，页面组件由同一个外壳提供顶栏。
  await page.goto("/iris-review-missing-page")
  await expect(page.getByRole("heading", { level: 1, name: "这个地址不在 Iris 里" })).toBeVisible()
  await expect(page.getByRole("banner")).toHaveCount(1)
})
