/**
 * 站内通知的前端领域层：类型镜像、筛选文案、深链映射。
 *
 * <p>这里**不重复维护通知正文**：`title` / `body` 由服务端在发送时定稿存库，
 * 页面直接渲染。前端只负责「按哪个类型筛」与「点进去去哪」。
 */

export type NotificationTypeOption = {
  value: string
  label: string
  /** 筛选项的一行说明：这一类型在讲什么。 */
  hint: string
}

/** 与服务端 `NotificationType` 一一对应；新增类型时两边一起改（服务端是文案真源）。 */
export const NOTIFICATION_TYPES: readonly NotificationTypeOption[] = [
  { value: "DIAGNOSIS_READY", label: "判读结果已出", hint: "影像分析完成，等待医生复核" },
  { value: "DIAGNOSIS_RESTRICTED", label: "判读未能完成", hint: "质量或分布校验未通过" },
  { value: "REVIEW_DONE", label: "复核完成", hint: "医生已给出复核结论" },
  { value: "FEEDBACK_REPLIED", label: "反馈回复", hint: "你提交的意见反馈收到回复" },
  { value: "NEWS_EVIDENCE_WITHDRAWN", label: "资讯已下架", hint: "已公开稿件绑定的证据失效" },
  { value: "NEWS_EVIDENCE_CONCERN", label: "证据待核查", hint: "资讯信源发出关注信号" },
  { value: "NEWS_SOURCE_UNAVAILABLE", label: "信源采集失败", hint: "值班人需要核查采集窗口" },
]

const TYPE_LABELS = new Map(NOTIFICATION_TYPES.map((option) => [option.value, option.label]))

/** 类型的中文短名；认不出的取值说「其他通知」，不冒充某个已知类型。 */
export function notificationTypeLabel(type: string | null | undefined): string {
  return (type && TYPE_LABELS.get(type)) || "其他通知"
}

/** 深链需要的字段。只读服务端返回的 refType / refId / type，不从正文里猜 id。 */
export type NotificationLinkTarget = {
  refType?: string | null
  refId?: string | null
  type?: string | null
}

/**
 * 点进通知后落在哪个页面。
 *
 * <p>能定位到具体条目就带 id（判读记录、公开资讯）；反馈没有独立详情路由，
 * 用锚点回到那一条。管理端稿件通知只对管理员开放——患者点进去不能落到
 * 管理端工作台，那既没有权限，也不是给患者看的东西。
 *
 * <p>认不出的关联类型返回 null：页面只标已读、不跳转。
 */
export function notificationTargetPath(
  target: NotificationLinkTarget | null | undefined,
  options: { isAdmin?: boolean } = {},
): string | null {
  if (!target) return null
  const { refType, refId } = target
  const segment = (value: string) => encodeURIComponent(value)
  switch (refType) {
    case "DIAGNOSIS_TASK":
      return refId ? `/records/${segment(refId)}` : "/records"
    case "USER_FEEDBACK":
      return refId ? `/feedback#feedback-${segment(refId)}` : "/feedback"
    case "NEWS":
      if (options.isAdmin) return "/admin/news-workbench"
      return refId ? `/news/${segment(refId)}` : "/news"
    case "NEWS_MATERIAL":
    case "NEWS_SOURCE":
      // 资料修订与信源采集只有管理端有页面；患者端没有可去的对应条目。
      return options.isAdmin ? "/admin/news-workbench" : null
    default:
      return null
  }
}

/** 条目上那句「点进去做什么」；与 {@link notificationTargetPath} 同一判断口径。 */
export function notificationTargetLabel(
  target: NotificationLinkTarget,
  options: { isAdmin?: boolean } = {},
): string {
  if (!notificationTargetPath(target, options)) return "已记录"
  switch (target.refType) {
    case "USER_FEEDBACK":
      return "去「我的反馈」查看回复"
    case "DIAGNOSIS_TASK":
      return "去「判读记录」查看"
    case "NEWS":
      return options.isAdmin ? "去资讯工作台查看" : "查看这条资讯"
    case "NEWS_MATERIAL":
    case "NEWS_SOURCE":
      return "去资讯工作台查看"
    default:
      return "查看"
  }
}

/** 未读判定：服务端以 `readAt` 是否为空表示已读状态。 */
export function notificationIsUnread(notification: { readAt?: string | null }): boolean {
  return !notification.readAt
}
