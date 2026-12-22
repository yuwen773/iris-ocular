/**
 * 反馈表单草稿：刷新 / 离开页面后不把刚写的内容弄丢。
 *
 * <p>只存用户在表单里填过的东西（分类、正文、关联对象、已上传截图的引用），
 * 不存提交状态或错误提示——那些是这一刻的事实，不该被恢复成「还在提交」。
 * 提交成功后由页面显式清掉；空草稿不占存储。
 */
export type FeedbackDraft = {
  category: string
  content: string
  targetKind: "" | "DIAGNOSIS_TASK" | "AGENT_SESSION"
  targetId: string
  attachmentKey: string | null
  attachmentName: string
}

const DRAFT_KEY = "feedback_draft"

export const EMPTY_FEEDBACK_DRAFT: FeedbackDraft = {
  category: "",
  content: "",
  targetKind: "",
  targetId: "",
  attachmentKey: null,
  attachmentName: "",
}

function isTargetKind(value: unknown): value is FeedbackDraft["targetKind"] {
  return value === "" || value === "DIAGNOSIS_TASK" || value === "AGENT_SESSION"
}

export function loadFeedbackDraft(): FeedbackDraft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (!raw) return EMPTY_FEEDBACK_DRAFT
    const parsed = JSON.parse(raw) as Partial<FeedbackDraft> | null
    if (!parsed || typeof parsed !== "object") return EMPTY_FEEDBACK_DRAFT
    return {
      category: typeof parsed.category === "string" ? parsed.category : "",
      content: typeof parsed.content === "string" ? parsed.content : "",
      targetKind: isTargetKind(parsed.targetKind) ? parsed.targetKind : "",
      targetId: typeof parsed.targetId === "string" ? parsed.targetId : "",
      attachmentKey: typeof parsed.attachmentKey === "string" ? parsed.attachmentKey : null,
      attachmentName:
        typeof parsed.attachmentName === "string" ? parsed.attachmentName : "",
    }
  } catch {
    // 隐私模式 / 损坏的旧数据：当作没有草稿，不影响提交。
    return EMPTY_FEEDBACK_DRAFT
  }
}

export function saveFeedbackDraft(draft: FeedbackDraft) {
  const empty =
    !draft.category &&
    !draft.content &&
    !draft.targetKind &&
    !draft.targetId &&
    !draft.attachmentKey
  try {
    if (empty) localStorage.removeItem(DRAFT_KEY)
    else localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // 存不下不影响主流程
  }
}

export function clearFeedbackDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY)
  } catch {
    // 同上
  }
}
