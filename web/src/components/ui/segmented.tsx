import type { KeyboardEvent } from "react"
import { SegmentedControl, type SegmentedControlProps } from "glisse"

/**
 * 在 glisse 1.0.2 分段控件外补充完整的键盘漫游（ArrowUp / ArrowDown、jsdom 兜底），
 * 并在已有原生 ArrowLeft / ArrowRight / Home / End 触发时通过 defaultPrevented 避让。
 *
 * <p>键盘处理挂在控件根节点上，布局与类名仍由 glisse 自己承担；同时跳过禁用项。
 */
export function SegmentedKeyboard({ onKeyDown, ...props }: SegmentedControlProps) {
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

  return <SegmentedControl {...props} onKeyDown={handleKeyDown} />
}
