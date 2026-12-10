import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "glisse"
import { Link, NavLink, useLocation } from "react-router-dom"

import { AccountMenu } from "@/components/AccountMenu"
import { GlassCard } from "@/components/liquid-glass/glass-card"
import { MobileNav } from "@/components/MobileNav"
import { NotificationBell } from "@/components/NotificationBell"
import { useTheme } from "@/components/theme-provider"
import { prefersReducedMotion } from "@/lib/motion"
import { useSession } from "@/lib/session"
import { useMediaQuery } from "@/lib/useMediaQuery"
import { visibleNavLinks } from "./navLinks"
import { Wordmark } from "./Wordmark"

/**
 * 公开路由共享的产品顶栏（R2.5，DESIGN.md §1.6）。
 *
 * <p>**这才是唯一实现。** R2 阶段的 `BrandHeader` / `SiteHeader` 两套顶栏
 * 在这条分支上收敛成一个组件：结构、导航数据、主题切换、账号菜单、
 * 移动抽屉全部只写一遍。
 *
 * <p>**动效与开销（The Measured Motion Budget Rule）**：
 * - 顶栏在页面滚动期间显示静态玻璃，停稳后绘制当前背景，空闲时停止绘制。
 * - 减弱动效或减弱透明偏好下直接禁用 WebGL 折射层，退回 CSS 静态玻璃，
 *   所有控件照常可用。
 * - `key={location.pathname}` 只挂在 `.product-head__actions` 上复位下拉/抽屉，
 *   不再在每次换页时拆掉整条玻璃 dock；并跨路由记住上一激活项几何位置，
 *   让钴蓝胶囊沿顶栏平滑滑移到新落点。
 */
export type ProductScene = "brand" | "editorial" | "clinical" | "intelligence"

type NavPillRect = { left: number; width: number }

const DOCK_OPTICS_BASE = {
  bendMode: "bezel" as const,
  bevel: 1,
  refraction: 1.6,
  dispersion: 0.8,
  saturation: 1.7,
  rimShine: 0.9,
  light: 0.55,
  borderWidth: 1,
  tintColor: "var(--dock-tint)",
  borderColor: "var(--dock-border)",
  outlineColor: "var(--dock-outline)",
}

export function ProductHeader({ scene = "brand" }: { scene?: ProductScene }) {
  const location = useLocation()
  const { resolvedTheme, setTheme } = useTheme()
  const { status } = useSession()
  const links = visibleNavLinks(status === "authed")

  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  const reducedTransparency = useMediaQuery("(prefers-reduced-transparency: reduce)")
  const disableWebglDock = reducedMotion || reducedTransparency

  // 引擎绘制时解析令牌，此时主题类已提交到 DOM。
  const optics = useMemo(() => ({
    ...DOCK_OPTICS_BASE,
    borderAlpha: resolvedTheme === "dark" ? 0.2 : 0.7,
    outlineAlpha: resolvedTheme === "dark" ? 0.4 : 0.12,
  }), [resolvedTheme])

  const navRef = useRef<HTMLElement | null>(null)
  const lastNavPillRect = useRef<NavPillRect | null>(null)
  const [pill, setPill] = useState<{ rect: NavPillRect | null; animate: boolean }>({
    rect: null,
    animate: false,
  })

  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return

    const measure = (allowAnimate: boolean) => {
      const active = nav.querySelector<HTMLElement>('.product-head__link[aria-current="page"]')
      if (!active) {
        lastNavPillRect.current = null
        setPill({ rect: null, animate: false })
        return
      }
      const nBox = nav.getBoundingClientRect()
      const aBox = active.getBoundingClientRect()
      if (aBox.width <= 0) {
        setPill({ rect: null, animate: false })
        return
      }
      const next: NavPillRect = {
        left: aBox.left - nBox.left,
        width: aBox.width,
      }
      const prev = lastNavPillRect.current
      lastNavPillRect.current = next

      const moved = prev !== null && (Math.abs(prev.left - next.left) > 1 || Math.abs(prev.width - next.width) > 1)
      if (allowAnimate && moved && !prefersReducedMotion()) {
        // 先在旧胶囊位置落一帧，再在下一帧开启过渡滑到新位置。
        setPill({ rect: prev, animate: false })
        const raf = requestAnimationFrame(() => {
          setPill({ rect: next, animate: true })
        })
        return () => cancelAnimationFrame(raf)
      }
      setPill({ rect: next, animate: false })
      return undefined
    }

    const cancelAnim = measure(true)
    const onResize = () => {
      measure(false)
    }
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(onResize)
      ro.observe(nav)
    }
    window.addEventListener("resize", onResize, { passive: true })
    return () => {
      cancelAnim?.()
      ro?.disconnect()
      window.removeEventListener("resize", onResize)
    }
  }, [location.pathname, links.length])

  const pillActive = pill.rect !== null

  return (
    <header
      className="product-head no-print"
      data-product-head
      data-scene={scene}
      data-site-head
    >
      <GlassCard
        disabled={disableWebglDock}
        pauseOnPageScroll
        tint={resolvedTheme === "dark" ? 0.75 : 0.8}
        blur={18}
        except=".product-head"
        optics={optics}
        className="product-head__inner"
      >
        <Link to="/" aria-label="Iris 首页" className="product-head__brand">
          <Wordmark />
        </Link>

        <nav
          ref={navRef}
          className="product-head__nav"
          data-pill-ready={pillActive ? "true" : "false"}
          aria-label="主导航"
        >
          {pill.rect ? (
            <span
              className="product-head__pill"
              data-animate={pill.animate ? "true" : "false"}
              aria-hidden="true"
              style={{
                width: `${pill.rect.width}px`,
                transform: `translate3d(${pill.rect.left}px, 0, 0)`,
              }}
            />
          ) : null}
          {links.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === "/agent"} className="product-head__link">
              <item.icon className="product-head__icon" size={15} strokeWidth={1.75} aria-hidden="true" />
              {item.label}
            </NavLink>
          ))}
        </nav>

        {/* 换路由只复位右侧交互菜单与抽屉状态，不再重建整块玻璃 dock。 */}
        <div key={location.pathname} className="product-head__actions">
          {/* 主题切换：首批统一控件（Glisse 按钮）。图标仍是品牌验收过的半满读数环，切主题时 180° 平滑旋位。 */}
          <Button
            className="product-head__toggle"
            icon={
              <svg
                viewBox="0 0 16 16"
                className="product-head__toggle-icon"
                data-dark={resolvedTheme === "dark" ? "true" : "false"}
                aria-hidden="true"
              >
                <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" strokeWidth="1" />
                <path d="M8 1.6 A6.4 6.4 0 0 0 8 14.4 Z" fill="currentColor" />
              </svg>
            }
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
            aria-label={resolvedTheme === "dark" ? "切换到浅色主题" : "切换到暗色主题"}
            title={resolvedTheme === "dark" ? "切换到浅色" : "切换到暗色"}
          />

          <AccountMenu />

          {/* 通知铃铛：登录后才出现（组件内部读会话）。 */}
          <NotificationBell />

          <MobileNav />
        </div>
      </GlassCard>
    </header>
  )
}
