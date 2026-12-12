/**
 * 「未登录时的第一条消息」交接单。
 *
 * <p>未登录用户在工作区输入的正文与图片，会先放在这里再去登录页。登录回来
 * 由工作区输入框一次性取走并恢复。**不是持久化存储**：它只在同一次页面加载
 * 内跨路由保存 File 对象（File 不能塞进 sessionStorage），整页刷新后图片
 * 无法恢复——这是浏览器的限制，不是可以伪造的状态。
 *
 * <p>文本与图片都靠这张交接单：跳登录页会卸载工作区，未登录时也没有可恢复
 * 的会话 id，单靠按会话存的草稿接不回来。整页刷新后图片无法恢复——这是
 * 浏览器的限制，不是可以伪造的状态。
 */
export type PendingAgentSend = {
  text: string
  files: File[]
}

let pending: PendingAgentSend | null = null

export function setPendingAgentSend(value: PendingAgentSend) {
  pending = value.files.length > 0 || value.text.length > 0 ? value : null
}

/** 取走交接单：只能消费一次，避免下一次渲染又恢复一遍。 */
export function takePendingAgentSend(): PendingAgentSend | null {
  const value = pending
  pending = null
  return value
}
