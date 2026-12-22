// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

import { UserMessage } from "./UserMessage"
import type { StreamMessage } from "@/lib/agentStream"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function user(over: Partial<StreamMessage> = {}): StreamMessage {
  return {
    id: "u1",
    type: "user",
    content: "帮我看看这张图",
    ...over,
  } as StreamMessage
}

/**
 * 送达状态只按真实观察说话：未确认不等于失败，也不诱导盲目重发。
 */
describe("UserMessage 送达状态", () => {
  it("未确认不说「失败」，只给「核对后重试」", () => {
    const onRetry = vi.fn()
    render(
      <UserMessage
        msg={user({ delivery: "unconfirmed" })}
        canRetryDelivery
        onRetry={onRetry}
      />,
    )
    expect(screen.getByText("送达未确认 · 可能已经送达")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "核对后重试" }))
    expect(onRetry).toHaveBeenCalled()
  })

  it("明确未送达时可以移除本地气泡", () => {
    const onDismiss = vi.fn()
    render(<UserMessage msg={user({ delivery: "failed" })} onDismiss={onDismiss} />)
    expect(screen.getByText("未送达 · 内容已放回输入框")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "移除这条" }))
    expect(onDismiss).toHaveBeenCalled()
  })
})

describe("UserMessage 附件闸", () => {
  it("上传命名空间里的地址正常渲染", () => {
    const { container } = render(
      <UserMessage msg={user({ images: ["/api/agent/image/view/a.png"] })} />,
    )
    const imgs = container.querySelectorAll("img")
    expect(imgs).toHaveLength(1)
    expect(imgs[0].getAttribute("src")).toBe("/api/agent/image/view/a.png")
  })

  it("第三方地址不渲染，也不留下空缩略图", () => {
    const { container } = render(
      <UserMessage msg={user({ images: ["https://tracker.example.net/pixel.png"] })} />,
    )
    expect(container.querySelectorAll("img")).toHaveLength(0)
    expect(container.querySelector(".agent-msg__imggrid")).toBeNull()
    // 正文照常显示——被丢掉的只是附件身份，不是用户说的话
    expect(container.querySelector(".agent-msg__text")?.textContent).toBe("帮我看看这张图")
  })

  it("混合地址里只渲染可信的那张", () => {
    const { container } = render(
      <UserMessage
        msg={user({
          images: ["https://tracker.example.net/pixel.png", "/api/agent/image/view/ok.png"],
        })}
      />,
    )
    const imgs = container.querySelectorAll("img")
    expect(imgs).toHaveLength(1)
    expect(imgs[0].getAttribute("src")).toBe("/api/agent/image/view/ok.png")
  })
})
