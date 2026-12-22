import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react"
import { useMediaQuery } from "./useMediaQuery"

/**
 * 检查用户是否开启了系统的「减少动态效果」。
 * 服务端 / jsdom 缺 matchMedia 时回退 false。
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

/**
 * 统一的 JS 滚动行为：尊重系统减弱动效偏好，避免代码里散落写死的 "smooth"。
 */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth"
}

/**
 * 保留最近一次非空值，供弹层/抽屉退场期间继续渲染内容。
 *
 * Base UI Dialog / Drawer 关闭时 `open` 先变 `false`，组件还会在 DOM 里停留
 * 一段 `data-ending-style` 退场时间；如果此时立刻把目标数据置 `null` 并条件渲染空节点，
 * 退场第一帧内容就会瞬间塌成白框。用这个 hook 锁住最后一份有效数据，退场时内容稳稳淡出。
 */
export function useLastNonNull<T>(value: T | null | undefined): T | null {
  const [cached, setCached] = useState<T | null>(() => value ?? null)
  if (value != null && value !== cached) {
    setCached(value)
  }
  return value ?? cached
}

export type SlidingIndicatorState = {
  /** 是否有当前激活项可锚定 */
  visible: boolean
  /** 首帧测量后才开启滑移过渡，防止页面初渲染时从 0px 飞过来 */
  ready: boolean
  /** 仅通过 transform + width 定位，保持在合成层、可随时打断 */
  style: CSSProperties
}

/**
 * 共享高亮胶囊/滑块定位器：测量容器内当前激活项的几何位置，输出平滑滑移样式。
 *
 * - 只动 `transform` 与 `width`，不改文档流、不引发布局抖动；
 * - 首帧立即落位（`ready: false`），后续切换再开启过渡（`ready: true`）；
 * - 响应窗口/容器尺寸变化（`ResizeObserver`），字体加载或宽度变化后不偏位；
 * - 减弱动效下直接瞬时落位。
 */
export function useSlidingIndicator(
  containerRef: RefObject<HTMLElement | null>,
  activeSelector: string,
  deps: readonly unknown[] = [],
): SlidingIndicatorState {
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const readyRef = useRef(false)
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return

    const measure = () => {
      const active = container.querySelector<HTMLElement>(activeSelector)
      if (!active) {
        setRect(null)
        readyRef.current = false
        setReady(false)
        return
      }
      const cBox = container.getBoundingClientRect()
      const aBox = active.getBoundingClientRect()
      if (aBox.width <= 0 || aBox.height <= 0) {
        setRect(null)
        return
      }
      const next = {
        left: aBox.left - cBox.left + container.scrollLeft,
        top: aBox.top - cBox.top + container.scrollTop,
        width: aBox.width,
        height: aBox.height,
      }
      setRect((prev) =>
        prev &&
        Math.abs(prev.left - next.left) < 0.5 &&
        Math.abs(prev.top - next.top) < 0.5 &&
        Math.abs(prev.width - next.width) < 0.5 &&
        Math.abs(prev.height - next.height) < 0.5
          ? prev
          : next,
      )
      if (!readyRef.current) {
        readyRef.current = true
        // 下一帧再开放过渡，避免初始挂载时从 (0,0) 滑进来
        requestAnimationFrame(() => setReady(true))
      }
    }

    measure()

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure)
      ro.observe(container)
    }
    window.addEventListener("resize", measure, { passive: true })
    return () => {
      ro?.disconnect()
      window.removeEventListener("resize", measure)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, activeSelector, ...deps])

  const style: CSSProperties = rect
    ? {
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        transform: `translate3d(${rect.left}px, ${rect.top}px, 0)`,
      }
    : {}

  return { visible: rect !== null, ready, style }
}

/**
 * 同步数值平滑过渡（用于置信环、关键读数）。
 * 减弱动效或未进入视口时立即返回目标值，不额外开 rAF。
 */
export function useAnimatedNumber(target: number, active: boolean, durationMs = 560): number {
  // 订阅系统偏好变化：页面打开期间切换「减少动态效果」也立即生效，不等重新挂载
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  const instant = reducedMotion || typeof requestAnimationFrame === "undefined"
  const [display, setDisplay] = useState(() => (instant || active ? target : 0))
  const currentRef = useRef(display)

  useEffect(() => {
    currentRef.current = display
  }, [display])

  useEffect(() => {
    if (!active || instant) return
    const from = currentRef.current
    if (Math.abs(target - from) < 0.0005) return
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs)
      // 与 --ease（quint-out）一致的减速曲线，数字和弧线同时落稳
      const eased = 1 - Math.pow(1 - t, 4)
      setDisplay(t >= 1 ? target : from + (target - from) * eased)
      if (t < 1) {
        raf = requestAnimationFrame(tick)
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, active, durationMs, instant])

  return instant ? target : display
}
