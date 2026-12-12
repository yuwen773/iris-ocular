// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { clearDraft, loadDraft, saveDraft } from "./agentDraft"

beforeEach(() => {
  sessionStorage.clear()
})

afterEach(() => {
  sessionStorage.clear()
})

describe("agentDraft", () => {
  it("按会话存取草稿", () => {
    saveDraft("thread-a", "我眼底有点模糊")
    expect(loadDraft("thread-a")).toBe("我眼底有点模糊")
  })

  it("不同会话的草稿互不影响", () => {
    saveDraft("thread-a", "A 的问题")
    saveDraft("thread-b", "B 的问题")
    expect(loadDraft("thread-a")).toBe("A 的问题")
    expect(loadDraft("thread-b")).toBe("B 的问题")
    clearDraft("thread-a")
    expect(loadDraft("thread-a")).toBe("")
    expect(loadDraft("thread-b")).toBe("B 的问题")
  })

  it("清空草稿只清指定会话", () => {
    saveDraft("thread-a", "abc")
    clearDraft("thread-a")
    expect(loadDraft("thread-a")).toBe("")
  })

  it("空文本等于清掉该会话的草稿", () => {
    saveDraft("thread-a", "abc")
    saveDraft("thread-a", "")
    expect(loadDraft("thread-a")).toBe("")
  })

  it("没有草稿时返回空串", () => {
    expect(loadDraft("thread-new")).toBe("")
  })
})
