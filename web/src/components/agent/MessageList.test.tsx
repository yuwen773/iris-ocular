// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

import { MessageList } from "./MessageList"

afterEach(cleanup)

function renderList(props: { loadError?: string; onRetryLoad?: () => void } = {}) {
  return render(
    <MessageList
      messages={[]}
      loading={false}
      streaming={false}
      waiting={{ active: false, label: "" }}
      onSend={vi.fn()}
      onPickImage={vi.fn()}
      {...props}
    />,
  )
}

describe("MessageList 历史读取失败", () => {
  it("显示错误与重试，不把失败装成欢迎页", () => {
    const onRetryLoad = vi.fn()
    const { container } = renderList({ loadError: "连接中断了", onRetryLoad })

    expect(screen.getByRole("alert").textContent).toContain("这段对话没有加载出来")
    expect(screen.getByText("连接中断了")).toBeTruthy()
    // 欢迎页只在「真的没有消息」时出现；读取失败不是空会话。
    expect(container.querySelector(".welcome")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "重试" }))
    expect(onRetryLoad).toHaveBeenCalled()
  })

  it("加载中不提前下「没有消息」的结论", () => {
    const { container } = render(
      <MessageList
        messages={[]}
        loading
        streaming={false}
        waiting={{ active: false, label: "" }}
        onSend={vi.fn()}
        onPickImage={vi.fn()}
      />,
    )
    expect(screen.getByText("加载中…")).toBeTruthy()
    expect(container.querySelector(".welcome")).toBeNull()
  })
})
