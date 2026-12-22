import type { LucideIcon } from "lucide-react"
import { BookOpen, BotMessageSquare, Layers, ScanEye, Workflow } from "lucide-react"

/**
 * 跨产品的目的地。落地页自己的章节不在这里，章节链接放在页脚。
 *
 * 这份数据是产品外壳的单一真源：顶栏、移动抽屉、页脚都从这里取，
 * 不再各自抄一遍（R2.5，DESIGN.md §1.6）。
 *
 * `icon` 是 lucide 图标组件，顶栏/抽屉渲染在条目文字前；
 * `aria-hidden` 由渲染方负责，读屏只读 label。
 *
 * 顺序与命名按 DS-00 母版（P04 / P01）排列：影像判读 → Agent →
 * 多智能体协作 → 科研资讯 → 记录。`auth: true` 的条目只在登录后出现
 * （母版：登录后显示记录与通知）。
 */
export type NavLink = {
  to: string
  label: string
  icon: LucideIcon
  /** 只在已登录时出现（母版：登录后显示记录与通知）。 */
  auth?: boolean
}

export const NAV_LINKS: readonly NavLink[] = [
  { to: "/diagnosis", label: "影像判读", icon: ScanEye },
  { to: "/agent", label: "诊断 Agent", icon: BotMessageSquare },
  ...(import.meta.env.VITE_COLLABORATION_ENABLED === "true"
    ? [{ to: "/agent/collaboration", label: "多智能体协作", icon: Workflow }]
    : []),
  { to: "/news", label: "科研资讯", icon: BookOpen },
  { to: "/records", label: "记录", icon: Layers, auth: true },
]

/** 当前会话可见的导航条目：未登录不显示 `auth` 条目。 */
export function visibleNavLinks(authed: boolean): readonly NavLink[] {
  return authed ? NAV_LINKS : NAV_LINKS.filter((item) => !item.auth)
}
