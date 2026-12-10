// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

import type { NewsItem } from "@/lib/api"

import { JournalRail } from "./JournalRail"

afterEach(cleanup)

function item(index: number): NewsItem {
  return {
    id: String(index),
    title: `文章 ${index}`,
    publishTime: `2026-11-0${index} 09:00:00`,
    content: "<p>正文</p>",
  }
}

function renderRail() {
  render(
    <MemoryRouter>
      <JournalRail
        records={[item(1), item(2), item(3), item(4)]}
        excludeId="1"
        total={27}
        pages={3}
        page={2}
        latestDate="2026-12-01"
      />
    </MemoryRouter>,
  )
}

describe("JournalRail", () => {
  it("最新发布排除已进头条的那一条，只列真实条目", () => {
    renderRail()

    expect(screen.queryByRole("link", { name: /文章 1$/ })).toBeNull()
    expect(screen.getByRole("link", { name: /文章 2/ })).toBeTruthy()
    expect(screen.getByRole("link", { name: /文章 4/ })).toBeTruthy()
  })

  it("更新统计读的是接口给的总数、更新日期与页码", () => {
    renderRail()

    expect(screen.getByText("27")).toBeTruthy()
    expect(screen.getByText("2026-12-01")).toBeTruthy()
    expect(screen.getByText("02 / 03")).toBeTruthy()
  })

  it("不冒充母版的热门主题、本周精选与研究类型", () => {
    renderRail()

    const text = document.body.textContent ?? ""
    for (const fake of ["热门主题", "本周精选", "研究类型", "收藏"]) {
      expect(text).not.toContain(fake)
    }
  })
})
