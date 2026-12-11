import { expect, test } from "@playwright/test"

/**
 * 资讯引擎 · 浏览器直连 Spring 的非空数据业务联调。
 *
 * 与 `news-workbench.spec.ts` 的区别：那一条用 `page.route` 造响应，验证的是渲染；
 * 这一条不拦任何请求，页面、代理、Spring、PostgreSQL 全是真的，走的是一条真实的编辑链路：
 *
 *   候选证据 → 建稿并提交审核 →（匿名不可见）→ 发布 → 匿名公开读取 → 刊物预览 → 下架 → 匿名消失
 *
 * 它需要一套已启动的栈和一条预置的精选候选（材料修订 + 成功回执 + 冻结证据快照），
 * 预置脚本与操作手册见 `docs/product/news/wp-07-canary.md`「浏览器业务联调」。
 * 因此默认跳过：没有 `IRIS_LIVE_E2E=1` 时不冒充通过，也不拖慢默认套件。
 *
 * 两个容易写成假通过的地方，这里显式守住：
 * 1. 「公开可见」必须在**独立匿名上下文**里读——管理员会话本来就能看到草稿与待审稿，
 *    拿管理员页面断言公开可见，等于什么都没验证。
 * 2. 点完「发布资讯」必须断言**真的变了状态**（回执 + 匿名可见）：精选资讯的发布要填审核意见，
 *    弹层没提交时后端会拒绝，只看「菜单还在」会把一次失败的发布判成成功。
 */
const enabled = process.env.IRIS_LIVE_E2E === "1"

test.describe("资讯引擎 · 真实 Spring 业务链路", () => {
  test.skip(!enabled, "需要 IRIS_LIVE_E2E=1 与一套已预置候选数据的运行栈")

  test("建稿、审核、发布、公开读取、刊物展示与撤回", async ({ page, browser }) => {
    test.setTimeout(180_000)
    const account = process.env.IRIS_LIVE_E2E_ACCOUNT ?? ""
    const password = process.env.IRIS_LIVE_E2E_PASSWORD ?? ""
    const reviewerAccount = process.env.IRIS_LIVE_E2E_REVIEWER_ACCOUNT ?? ""
    const reviewerPassword = process.env.IRIS_LIVE_E2E_REVIEWER_PASSWORD ?? ""
    const title = process.env.IRIS_LIVE_E2E_TITLE ?? ""
    const day = process.env.IRIS_LIVE_E2E_DATE ?? new Date().toISOString().slice(0, 10)
    expect(account, "IRIS_LIVE_E2E_ACCOUNT 未设置").not.toBe("")
    expect(password, "IRIS_LIVE_E2E_PASSWORD 未设置").not.toBe("")
    expect(reviewerAccount, "IRIS_LIVE_E2E_REVIEWER_ACCOUNT 未设置").not.toBe("")
    expect(reviewerPassword, "IRIS_LIVE_E2E_REVIEWER_PASSWORD 未设置").not.toBe("")
    expect(reviewerAccount, "审发人必须与采编人独立").not.toBe(account)
    expect(title, "IRIS_LIVE_E2E_TITLE 未设置").not.toBe("")
    await page.setViewportSize({ width: 1440, height: 960 })

    // —— 登录：真实 Cookie 会话（管理员）——
    await page.goto("/login")
    await page.locator("#account").fill(account)
    await page.locator("#password").fill(password)
    await page.getByRole("button", { name: "登录" }).click()
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20_000 })

    // —— 建稿 + 提交审核：工作台候选证据抽屉 ——
    await page.goto("/admin/news-workbench?tab=candidates")
    const candidate = page.getByRole("row").filter({ has: page.getByText(title, { exact: true }) })
    await expect(candidate).toHaveCount(1, { timeout: 20_000 })
    await candidate.getByRole("button", { name: "查看证据", exact: true }).click()
    await page.getByRole("button", { name: "建稿并提交审核" }).click()
    const draftReceipt = page.getByText(/已从候选 #\d+ 建稿并提交审核，资讯 ID #\d+/)
    await expect(draftReceipt).toBeVisible({ timeout: 20_000 })
    const newsId = (await draftReceipt.innerText()).match(/资讯 ID #(\d+)/)?.[1] ?? ""
    expect(newsId, "建稿回执应返回资讯 ID").not.toBe("")

    // —— 独立匿名上下文：待审稿不可公开（通过条件一）——
    const anonContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
    const anon = await anonContext.newPage()
    const detailPath = "/news/" + newsId
    const articleLink = anon.locator('a[href="' + detailPath + '"]')
    async function openPublicList() {
      const [response] = await Promise.all([
        anon.waitForResponse((res) =>
          new URL(res.url()).pathname === "/api/news/list/page/vo" && res.request().method() === "POST",
        ),
        anon.goto("/news"),
      ])
      expect(response.ok()).toBe(true)
      const payload = await response.json()
      expect(payload.code).toBe(0)
      return payload.data.records.map((row: { id: string | number }) => String(row.id))
    }
    async function expectPublicDetailMissing() {
      const response = await anonContext.request.get("/api/news/get/" + newsId)
      expect(response.ok()).toBe(true)
      expect(await response.json()).toMatchObject({ code: 40400, data: null })
    }
    expect(await openPublicList()).not.toContain(newsId)
    await expect(articleLink).toHaveCount(0)
    await expectPublicDetailMissing()

    const reviewerContext = await browser.newContext({
      baseURL: new URL(page.url()).origin,
      viewport: { width: 1440, height: 960 },
    })
    const reviewerPage = await reviewerContext.newPage()
    await reviewerPage.goto("/login")
    await reviewerPage.locator("#account").fill(reviewerAccount)
    await reviewerPage.locator("#password").fill(reviewerPassword)
    await reviewerPage.getByRole("button", { name: "登录" }).click()
    await reviewerPage.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20_000 })

    // —— 发布：管理端资讯台账行菜单 → 审核意见 → 确认 ——
    await reviewerPage.goto("/admin/news")
    const rowMenu = reviewerPage.locator('[data-news-id="' + newsId + '"]')
      .getByRole("button", { name: /^更多资讯操作：/ })
    await expect(rowMenu).toBeVisible({ timeout: 20_000 })
    await rowMenu.click()
    await reviewerPage.getByRole("menuitem", { name: "发布资讯" }).click()
    // 精选资讯的发布必须当场写审核意见：没有这一栏，发布请求会被后端逐条拒绝。
    const reviewNote = reviewerPage.getByLabel("审核意见（会写进审核留痕，必填）")
    await expect(reviewNote).toBeVisible({ timeout: 10_000 })
    await reviewNote.fill("联调复核：来源、许可、适用范围与结论已逐项核对冻结证据快照，予以发布。")
    await reviewerPage.getByRole("button", { name: "确认发布" }).click()
    // 回执是发布真的生效的证据；只等菜单消失/出现会把失败的发布判成成功。
    await expect(reviewerPage.getByText(/已发布：\d+ 篇已更新/)).toBeVisible({ timeout: 20_000 })

    // —— 公开读取：独立匿名会话（通过条件二）——
    expect(await openPublicList()).toContain(newsId)
    await expect(articleLink.first()).toBeVisible({ timeout: 20_000 })
    // 正文必须是渲染后的富文本：库里存的是 HTML，若候选建稿落了 Markdown 原文，
    // 读者看到的就是字面的「## 证据要点」，所以这里按结构断言，而不是只看标题在不在。
    await articleLink.first().click()
    await anon.waitForURL((url) => url.pathname === detailPath)
    await expect(anon.getByRole("heading", { name: "证据要点" })).toBeVisible({ timeout: 20_000 })
    await expect(anon.getByText("## 证据要点")).toHaveCount(0)
    // WP-08B.2 的确定性建稿模板把原始来源放在「溯源与元数据」里（旧模板的「原始资料索引」已下线）。
    await expect(anon.getByRole("heading", { name: "溯源与元数据" })).toBeVisible()
    await expect(anon.getByText("原始资料", { exact: false })).toBeVisible()

    // —— 刊物展示：只列证据可追溯的已发布资讯 ——
    await reviewerPage.goto("/admin/news-workbench?tab=issue")
    await reviewerPage.getByLabel("开始发布日期").fill(day)
    await reviewerPage.getByLabel("结束发布日期").fill(day)
    await reviewerPage.getByRole("button", { name: "生成预览" }).click()
    const issueSection = reviewerPage.getByRole("region", { name: "资讯刊物预览" })
    await expect(issueSection.getByText(title, { exact: false }).first()).toBeVisible({
      timeout: 20_000,
    })
    await expect(issueSection.getByRole("status").first()).toContainText("篇已发布资讯")

    // —— 撤回：下架并记录原因 ——
    await reviewerPage.goto("/admin/news")
    await rowMenu.click()
    await reviewerPage.getByRole("menuitem", { name: "下架资讯" }).click()
    await reviewerPage.getByLabel("下架原因（会写进审核留痕）").fill("联调收尾：验证撤回链路后下架。")
    await reviewerPage.getByRole("button", { name: "确认下架" }).click()
    // 断言回执而不是「已下架」三个字：筛选下拉里常驻一个同名选项，
    // 直接查文本会让这条断言在什么都没发生时也通过。
    await expect(reviewerPage.getByText(/已下架：\d+ 篇已更新/)).toBeVisible({ timeout: 20_000 })

    // —— 撤回后匿名公开读路径消失（通过条件三：列表、详情两条都要）——
    expect(await openPublicList()).not.toContain(newsId)
    await expect(articleLink).toHaveCount(0)
    await expectPublicDetailMissing()
    await anon.goto(`/news/${newsId}`)
    await expect(anon.getByText(/这条资讯没能读出来|没有这条资讯/)).toBeVisible({ timeout: 20_000 })

    await reviewerContext.close()
    await anonContext.close()
  })
})
