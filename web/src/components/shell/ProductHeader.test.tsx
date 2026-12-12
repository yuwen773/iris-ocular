// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { ThemeProvider } from "@/components/theme-provider"
import { ProductHeader, type ProductScene } from "./ProductHeader"

const sessionState = vi.hoisted(() => ({
  status: "anon" as "anon" | "authed" | "loading",
  user: null as null | { id: string; userRole: string },
}))

vi.mock("@/lib/session", () => ({
  useSession: () => ({
    status: sessionState.status,
    user: sessionState.user,
    signIn: vi.fn(),
    signOut: vi.fn(),
    refresh: vi.fn(),
  }),
}))

// 顶栏铃铛有独立用例（NotificationBell.test.tsx）；本文件不提供 QueryClientProvider。
vi.mock("@/components/NotificationBell", () => ({
  NotificationBell: () => null,
}))

function renderAt(path: string, scene: ProductScene = "brand") {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <ProductHeader scene={scene} />
      </MemoryRouter>
    </ThemeProvider>,
  )
}

afterEach(cleanup)

afterEach(() => {
  sessionState.status = "anon"
  sessionState.user = null
})

describe("ProductHeader · 共享产品外壳", () => {
  it.each<ProductScene>(["brand", "editorial", "clinical", "intelligence"])(
    "%s 场景共用同一个 .product-head 结构，不再有 .site-head / .brand-head 两套",
    (scene) => {
      const { container } = renderAt("/", scene)
      const header = container.querySelector("header")
      expect(header).not.toBeNull()
      expect(header!.classList.contains("product-head")).toBe(true)
      expect(header!.classList.contains("site-head")).toBe(false)
      expect(header!.classList.contains("brand-head")).toBe(false)
      expect(header!.getAttribute("data-scene")).toBe(scene)
      expect(header!.hasAttribute("data-site-head")).toBe(true)
      // ScrollExpand 靠这个标记量顶栏高度。
      expect(header!.hasAttribute("data-product-head")).toBe(true)
    },
  )

  it("三个跨产品目的地都在胶囊里，且指向真实路由", () => {
    renderAt("/")
    const nav = screen.getByRole("navigation", { name: "主导航" })
    const links = Array.from(nav.querySelectorAll("a")).map((a) => a.getAttribute("href"))
    expect(links).toEqual(["/diagnosis", "/agent", "/news"])
  })

  it("当前路由是高亮胶囊（aria-current=page），其余不是", () => {
    const { container } = renderAt("/news", "editorial")
    const current = container.querySelectorAll('.product-head__link[aria-current="page"]')
    expect(current).toHaveLength(1)
    expect(current[0].getAttribute("href")).toBe("/news")
  })

  it("首页没有匹配的导航项时，不给任何一项伪造当前态", () => {
    const { container } = renderAt("/")
    expect(container.querySelectorAll('.product-head__link[aria-current="page"]')).toHaveLength(0)
  })

  it("右侧功能区有可访问名称：主题、账号；顶栏不再放主 CTA", () => {
    renderAt("/")
    expect(screen.getByRole("button", { name: /^主题：/ })).toBeTruthy()
    expect(screen.getByRole("link", { name: "登录" })).toBeTruthy()
    // 母版把「开始判读」放在首页首屏与判读页任务条上，顶栏右侧只有主题切换 / 通知 / 账号。
    expect(screen.queryByRole("link", { name: /开始判读/ })).toBeNull()
  })

  it("判读页顶栏同样没有主 CTA（任务条上才有）", () => {
    renderAt("/diagnosis", "clinical")
    expect(screen.queryByRole("link", { name: /开始判读/ })).toBeNull()
    // 当前路由仍然高亮，导航身份没有因为去掉 CTA 而变化。
    const current = document.querySelectorAll('.product-head__link[aria-current="page"]')
    expect(current).toHaveLength(1)
    expect(current[0].getAttribute("href")).toBe("/diagnosis")
  })

  it("导航链接带 lucide 图标，读屏只读一次标签", () => {
    renderAt("/")
    const nav = screen.getByRole("navigation", { name: "主导航" })
    const first = nav.querySelector("a")!
    expect(first.textContent).toContain("判读")
    expect(first.querySelector(".product-head__icon")?.getAttribute("aria-hidden")).toBe("true")
  })

  it("主题菜单能回到「跟随系统」，不是一去不回的二选一", async () => {
    renderAt("/")
    const trigger = screen.getByRole("button", { name: /^主题：/ })
    fireEvent.click(trigger)

    expect(await screen.findByRole("menuitem", { name: /跟随系统/ })).toBeTruthy()
    expect(screen.getByRole("menuitem", { name: /浅色/ })).toBeTruthy()
    fireEvent.click(screen.getByRole("menuitem", { name: /深色/ }))
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true))

    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole("menuitem", { name: /跟随系统/ }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^主题：跟随系统/ }),
      ).toBeTruthy(),
    )
  })

  it("会话核对期间也不藏「记录」：已登录的人刷新不该看到入口闪一下", () => {
    sessionState.status = "loading"
    const { container } = renderAt("/")
    expect(
      Array.from(container.querySelectorAll(".product-head__nav a")).map((a) =>
        a.getAttribute("href"),
      ),
    ).toEqual(["/diagnosis", "/agent", "/news", "/records"])
  })

  it("登录后多出「记录」入口，未登录不显示它", () => {
    const { container, unmount } = renderAt("/")
    expect(
      Array.from(container.querySelectorAll(".product-head__nav a")).map((a) =>
        a.getAttribute("href"),
      ),
    ).toEqual(["/diagnosis", "/agent", "/news"])
    unmount()

    sessionState.status = "authed"
    sessionState.user = { id: "1", userRole: "user" }
    const authed = renderAt("/")
    expect(
      Array.from(authed.container.querySelectorAll(".product-head__nav a")).map((a) =>
        a.getAttribute("href"),
      ),
    ).toEqual(["/diagnosis", "/agent", "/news", "/records"])
  })

  // U2（DESIGN.md §2.1.2）：scene 变体只允许改画布与密度，不允许换导航设计语言。
  // 四个场景共用同一块胶囊导航、同一套链接形态与当前态类名；
  // 旧版 clinical 纸面胶囊 / 橙色底线、intelligence 冰青底线没有独立 DOM 形态。
  it.each<ProductScene>(["brand", "editorial", "clinical", "intelligence"])(
    "%s 场景的导航胶囊与链接结构逐字节一致（U2 统一导航身份）",
    (scene) => {
      const { container } = renderAt("/news", scene)
      const nav = container.querySelector(".product-head__nav")!
      expect(nav.classList.contains("product-head__nav")).toBe(true)
      const links = nav.querySelectorAll(".product-head__link")
      expect(links).toHaveLength(3)
      // 当前态统一是 aria-current + product-head__link，场景不再有独立当前态结构
      const current = nav.querySelectorAll('.product-head__link[aria-current="page"]')
      expect(current).toHaveLength(1)
      expect(current[0].getAttribute("href")).toBe("/news")
    },
  )
})
