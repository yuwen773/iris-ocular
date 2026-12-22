/**
 * 输入草稿的存取。
 *
 * 未登录时发消息会被送去登录页，来回一趟不能把用户打的字弄丢——
 * 草稿落在 sessionStorage，登录回来还在。
 *
 * <p>**按会话隔离**：草稿键带上会话 id。切到另一个会话时读到的是那个会话
 * 自己的草稿；新会话是新的 id，自然是空的。不要退回单一全局键——那会把
 * A 会话未发出的问题带进 B 会话，下一次回车就发到错误的对话里。
 */
const DRAFT_KEY_PREFIX = "agent_draft"

function draftKey(scope: string): string {
  return `${DRAFT_KEY_PREFIX}:${scope}`
}

export function saveDraft(scope: string, text: string) {
  try {
    if (text) sessionStorage.setItem(draftKey(scope), text)
    else sessionStorage.removeItem(draftKey(scope))
  } catch {
    // 隐私模式下 sessionStorage 可能不可用——草稿丢了不影响主流程
  }
}

export function loadDraft(scope: string): string {
  try {
    return sessionStorage.getItem(draftKey(scope)) || ""
  } catch {
    return ""
  }
}

export function clearDraft(scope: string) {
  try {
    sessionStorage.removeItem(draftKey(scope))
  } catch {
    // 同上
  }
}
