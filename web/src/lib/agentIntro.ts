/**
 * Agent 首次过渡页的本地状态。
 *
 * <p>只在浏览器里记「这位用户已经看过一次」，不写账号资料，也不影响
 * 任何服务端权限。显式 `?intro=1` / `?intro=0` 优先于本地记录，
 * 供演示、截图和 e2e 固定入口使用。
 */
export const AGENT_INTRO_SEEN_KEY = "iris_agent_intro_seen"

export function hasSeenAgentIntro(): boolean {
  try {
    return window.localStorage.getItem(AGENT_INTRO_SEEN_KEY) === "1"
  } catch {
    return false
  }
}

export function markAgentIntroSeen(): void {
  try {
    window.localStorage.setItem(AGENT_INTRO_SEEN_KEY, "1")
  } catch {
    // 隐私模式/禁用存储时仍然允许本次使用；下次刷新会再看到一次介绍。
  }
}

export function shouldShowAgentIntro(search: string): boolean {
  const override = new URLSearchParams(search).get("intro")
  if (override === "0") return false
  if (override === "1") return true
  return !hasSeenAgentIntro()
}
