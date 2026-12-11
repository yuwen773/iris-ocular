import { useLayoutEffect, useRef, type KeyboardEvent } from "react"
import { SegmentedControl, type SegmentedControlProps } from "glisse"

/**
 * 在 glisse 1.0.2 分段控件外补充完整的键盘漫游（ArrowUp / ArrowDown、jsdom 兜底），
 * 并在已有原生 ArrowLeft / ArrowRight / Home / End 触发时通过 defaultPrevented 避让。
 *
 * <p>键盘处理挂在控件根节点上，布局与类名仍由 glisse 自己承担；同时跳过禁用项。
 */
export function SegmentedKeyboard({
  onKeyDown,
  fill = false,
  ...props
}: SegmentedControlProps & {
  /**
   * 铺满容器时，把 Glisse 的 `--lg-tab-width` 同步成容器宽 / 选项数。
   * Glisse 的滑块和标签副本都按这个变量定位；不锁步时轨道右侧会空出一段，
   * 最后一项的滑块也会偏离标签。
   */
  fill?: boolean
}) {
  const controlRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!fill) return
    const control = controlRef.current
    if (!control) return

    const sync = () => {
      const count =
        control.querySelectorAll('[role="radio"], [role="tab"]').length || 0
      const width = control.clientWidth
      if (width > 0 && count > 0) {
        control.style.setProperty("--lg-tab-width", `${width / count}px`)
      }
    }

    sync()
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null
    observer?.observe(control)
    window.addEventListener("resize", sync, { passive: true })
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", sync)
    }
  }, [fill])

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    onKeyDown?.(event)
    if (event.defaultPrevented) return

    const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]
    if (!keys.includes(event.key)) return

    const items = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="radio"]:not(:disabled):not([aria-disabled="true"]), [role="tab"]:not(:disabled):not([aria-disabled="true"])',
      ),
    ]
    const current = items.findIndex((item) => item === document.activeElement)
    if (current < 0) return

    event.preventDefault()
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown"
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (current + (forward ? 1 : -1) + items.length) % items.length

    items[next].focus()
    items[next].click()
  }

  return (
    <SegmentedControl ref={controlRef} {...props} onKeyDown={handleKeyDown} />
  )
}
