// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

import type { NewsItem } from "@/lib/api"

import { JournalFeature } from "./JournalFeature"

afterEach(cleanup)

const ITEM: NewsItem = {
  id: "9001",
  title: "白内障手术的窗口期比想象中宽",
  author: "编辑部",
  publishTime: "2026-11-02 09:30:00",
  content: "<p>白内障手术的时机需要结合视力、生活需求与眼底情况综合判断。</p>",
}

function renderFeature(item: NewsItem = ITEM) {
  const { container } = render(
    <MemoryRouter>
      <JournalFeature item={item} />
    </MemoryRouter>,
  )
  return container
}

describe("JournalFeature", () => {
  it("展示真实最新一条：标题、日期、作者都来自这一条", () => {
    renderFeature()

    const link = screen.getByRole("link", { name: /白内障手术的窗口期比想象中宽/ })
    expect(link.getAttribute("href")).toBe("/news/9001")
    expect(screen.getByText(/2026-11-02/)).toBeTruthy()
    expect(screen.getByText(/编辑部/)).toBeTruthy()
    expect(screen.getByText(/约 1 分钟/)).toBeTruthy()
  })

  it("没有封面就整块走纯文字排版，不拿占位图补位", () => {
    const container = renderFeature()

    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector(".journal-feature__link")?.className).toContain("is-text")
  })

  it("有真实封面才摆图位，封面在同一个链接里", () => {
    const container = renderFeature({ ...ITEM, coverImage: "/fundus-demo.jpg" })

    const link = screen.getByRole("link", { name: /白内障手术的窗口期比想象中宽/ })
    expect(link.querySelector(".journal-feature__plate img")?.getAttribute("src")).toBe("/fundus-demo.jpg")
    expect(container.querySelectorAll("a")).toHaveLength(1)
  })

  it("不编造期刊、年份、机构、收藏", () => {
    renderFeature({ ...ITEM, coverImage: "/fundus-demo.jpg" })

    const text = document.body.textContent ?? ""
    for (const fake of ["期刊", "影响因子", "收藏", "阅读量", "热门"]) {
      expect(text).not.toContain(fake)
    }
  })

  it("没有条目就不渲染焦点卡", () => {
    const { container } = render(
      <MemoryRouter>
        <JournalFeature item={undefined} />
      </MemoryRouter>,
    )
    expect(container.querySelector(".journal-feature")).toBeNull()
  })
})
