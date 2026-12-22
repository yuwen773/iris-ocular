import { useEffect, useState, type RefCallback } from "react"
import { prefersReducedMotion } from "./motion"
import { useMediaQuery } from "./useMediaQuery"

/**
 * 元素进入视口后只触发一次的观察器。
 * 用于让读数、概率条这类「仪器指标」在出现时才走动，而不是一加载就到位。
 * 减弱动效偏好开启时直接视为到位，不等待滚动也不从 0 突然跳变。
 */
export function useInView<T extends Element>(
  rootMargin = "0px 0px -8% 0px",
): [RefCallback<T | null>, boolean] {
  const [node, setNode] = useState<T | null>(null)
  // 没有 IntersectionObserver 的环境（测试 / 老浏览器）或减弱动效下直接视为可见。
  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === "undefined" || prefersReducedMotion(),
  )
  // 运行期切换系统「减少动态效果」时立即视为到位（订阅，而非只在挂载时读一次）。
  // 用派生值而不是在 effect 里 setState，避免级联渲染。
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  const visible = inView || reducedMotion

  useEffect(() => {
    if (!node || visible) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true)
          observer.disconnect()
        }
      },
      { rootMargin, threshold: 0.01 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [node, rootMargin, visible])

  return [setNode, visible]
}

/**
 * 扫描页面上的 `.reveal`，进入视口后加上 `is-in`。
 * 每个页面挂一次即可；错峰由元素自己的 `--d` 控制。
 *
 * @param deps 依赖变化时重新扫描。列表类页面的卡片是数据到位后才挂上的，
 *   只在挂载时扫一遍会漏掉它们——依赖传数据本身（条数/首条 id 就够）。
 */
export function useRevealScan(deps: readonly unknown[] = []) {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(".reveal"))
    if (!nodes.length) return
    if (typeof IntersectionObserver === "undefined" || reducedMotion || prefersReducedMotion()) {
      nodes.forEach((node) => node.classList.add("is-in"))
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          entry.target.classList.add("is-in")
          observer.unobserve(entry.target)
        }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.04 },
    )

    nodes.forEach((node) => {
      if (node.getBoundingClientRect().top < window.innerHeight * 0.9) {
        node.classList.add("is-in")
        return
      }
      observer.observe(node)
    })

    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, reducedMotion])
}
