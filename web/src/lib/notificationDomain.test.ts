import { describe, expect, it } from "vitest"

import {
  NOTIFICATION_TYPES,
  notificationIsUnread,
  notificationTargetLabel,
  notificationTargetPath,
  notificationTypeLabel,
} from "./notificationDomain"

describe("通知领域层", () => {
  it("通知类型与服务端 NotificationType 一一对应", () => {
    expect(NOTIFICATION_TYPES.map((option) => option.value)).toEqual([
      "DIAGNOSIS_READY",
      "DIAGNOSIS_RESTRICTED",
      "REVIEW_DONE",
      "FEEDBACK_REPLIED",
      "NEWS_EVIDENCE_WITHDRAWN",
      "NEWS_EVIDENCE_CONCERN",
      "NEWS_SOURCE_UNAVAILABLE",
    ])
  })

  it("类型标签：认不出的取值说「其他通知」，不冒充已知类型", () => {
    expect(notificationTypeLabel("REVIEW_DONE")).toBe("复核完成")
    expect(notificationTypeLabel("SOMETHING_NEW")).toBe("其他通知")
    expect(notificationTypeLabel(null)).toBe("其他通知")
  })

  it("有 refId 时深链到具体条目", () => {
    expect(notificationTargetPath({ refType: "DIAGNOSIS_TASK", refId: "t-1" })).toBe(
      "/records/t-1",
    )
    expect(notificationTargetPath({ refType: "USER_FEEDBACK", refId: "f-9" })).toBe(
      "/feedback#feedback-f-9",
    )
    expect(notificationTargetPath({ refType: "NEWS", refId: "n-3" })).toBe("/news/n-3")
  })

  it("没有 refId 时退回列表页", () => {
    expect(notificationTargetPath({ refType: "DIAGNOSIS_TASK" })).toBe("/records")
    expect(notificationTargetPath({ refType: "USER_FEEDBACK" })).toBe("/feedback")
    expect(notificationTargetPath({ refType: "NEWS" })).toBe("/news")
    expect(notificationTargetPath({ refType: "USER_FEEDBACK", refId: "" })).toBe("/feedback")
  })

  it("管理员看管理端工作台，患者不落到管理端", () => {
    const news = { refType: "NEWS", refId: "n-3" }
    expect(notificationTargetPath(news, { isAdmin: true })).toBe("/admin/news-workbench")
    expect(notificationTargetPath(news, { isAdmin: false })).toBe("/news/n-3")
    // 资料修订 / 信源采集只有管理端页面；患者端没有对应可去的条目。
    expect(
      notificationTargetPath({ refType: "NEWS_MATERIAL", refId: "m-1" }, { isAdmin: true }),
    ).toBe("/admin/news-workbench")
    expect(
      notificationTargetPath({ refType: "NEWS_MATERIAL", refId: "m-1" }, { isAdmin: false }),
    ).toBeNull()
    expect(
      notificationTargetPath({ refType: "NEWS_SOURCE", refId: "s-1" }, { isAdmin: false }),
    ).toBeNull()
  })

  it("认不出的关联类型不跳转", () => {
    expect(notificationTargetPath({ refType: "SOMETHING_ELSE", refId: "x" })).toBeNull()
    expect(notificationTargetPath({ refId: "x" })).toBeNull()
    expect(notificationTargetPath(null)).toBeNull()
    expect(notificationTargetPath(undefined)).toBeNull()
  })

  it("条目文案与深链同一口径：没有可去的地方就说「已记录」", () => {
    expect(notificationTargetLabel({ refType: "USER_FEEDBACK", refId: "f-1" })).toBe(
      "去「我的反馈」查看回复",
    )
    expect(notificationTargetLabel({ refType: "DIAGNOSIS_TASK", refId: "t-1" })).toBe(
      "去「判读记录」查看",
    )
    expect(notificationTargetLabel({ refType: "NEWS", refId: "n-1" })).toBe("查看这条资讯")
    expect(
      notificationTargetLabel({ refType: "NEWS", refId: "n-1" }, { isAdmin: true }),
    ).toBe("去资讯工作台查看")
    expect(notificationTargetLabel({ refType: "UNKNOWN", refId: "x" })).toBe("已记录")
  })

  it("未读判定只看 readAt 是否存在", () => {
    expect(notificationIsUnread({ readAt: null })).toBe(true)
    expect(notificationIsUnread({})).toBe(true)
    expect(notificationIsUnread({ readAt: "2026-11-24T10:00:00+08:00" })).toBe(false)
  })
})
