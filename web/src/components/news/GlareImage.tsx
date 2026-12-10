import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from "react"
import { prefersReducedMotion } from "@/lib/motion"

/**
 * 真实封面上的低强度聚光（Glare Hover）。
 *
 * <p>交互思路参考 React Bits 的 Glare Hover，但实现是本仓库独立编写的：
 * 上游那一版走 canvas 逐帧绘制，这里用一层 CSS 渐变跟随指针，零依赖、
 * 零重绘，reduced-motion 与触屏自然失效（见下）。
 *
 * <p>三条硬约束（DESIGN.md §2.1 / §3.7）：
 * - 只用在**真实封面**上，没有封面就不挂这个组件——不拿装饰补空位；
 * - 光斑不压标题、不盖正文：它只在这一层图片内部，标题在图片之外；
 * - 触屏与 reduced-motion 下没有效果：没有 hover 就没有指针位置，
 *   光斑停在默认的弱值上，看不出差别。
 *
 * <p>光斑位置写进 CSS 变量（`--gx` / `--gy`），不写 inline style，
 * 避免每次 pointermove 触发 React 重渲染。
 */
export function GlareImage({
  src,
  alt,
  className,
  imgClassName,
  children,
}: {
  src: string
  alt: string
  /** 容器类名（决定圆角与裁切）。 */
  className?: string
  /** 图片本身的类名。 */
  imgClassName?: string
  /** 图片之上的内容层（比如图注）。 */
  children?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const rafRef = useRef<number | null>(null)
  const pendingRef = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const applyPointer = useCallback((el: HTMLDivElement, clientX: number, clientY: number) => {
    const rect = el.getBoundingClientRect()
    // 还没排版（或被 display:none 藏起来）时尺寸是 0，算出来的百分比没有
    // 意义——这一帧直接跳过，等下一次指针事件。
    if (rect.width === 0 || rect.height === 0) return
    const x = ((clientX - rect.left) / rect.width) * 100
    const y = ((clientY - rect.top) / rect.height) * 100
    el.style.setProperty("--gx", `${x.toFixed(2)}%`)
    el.style.setProperty("--gy", `${y.toFixed(2)}%`)
    el.dataset.glare = "on"
  }, [])

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      // 触屏与减弱动效不做聚光跟随：跳过 getBoundingClientRect，零无用开销。
      if (event.pointerType === "touch" || prefersReducedMotion()) return
      const el = ref.current
      if (!el) return
      // 首帧同步落位（无延迟），高频连动合并进下一动画帧，避免每毫秒触发重排读取。
      if (rafRef.current === null) {
        applyPointer(el, event.clientX, event.clientY)
        if (typeof requestAnimationFrame !== "undefined") {
          rafRef.current = requestAnimationFrame(() => {
            rafRef.current = null
            const next = pendingRef.current
            pendingRef.current = null
            if (next && ref.current && ref.current.dataset.glare === "on") {
              applyPointer(ref.current, next.x, next.y)
            }
          })
        }
      } else {
        pendingRef.current = { x: event.clientX, y: event.clientY }
      }
    },
    [applyPointer],
  )

  const onPointerLeave = useCallback(() => {
    pendingRef.current = null
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    const el = ref.current
    if (!el) return
    el.dataset.glare = "off"
  }, [])

  return (
    <div
      ref={ref}
      className={`glare${className ? ` ${className}` : ""}`}
      data-glare="off"
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      style={{ "--gx": "50%", "--gy": "35%" } as CSSProperties}
    >
      <img className={imgClassName} src={src} alt={alt} loading="lazy" />
      <span className="glare__sheen" aria-hidden="true" />
      {children}
    </div>
  )
}
