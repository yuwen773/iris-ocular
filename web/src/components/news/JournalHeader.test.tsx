// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

import { JournalHeader, type NewsSort } from "./JournalHeader"

afterEach(cleanup)

function renderHeader(overrides: Partial<Parameters<typeof JournalHeader>[0]> = {}) {
  const props = {
    keyword: "",
    onKeywordChange: vi.fn(),
    onSearch: vi.fn(),
    onClear: vi.fn(),
    searching: false,
    sort: "descend" as NewsSort,
    onSortChange: vi.fn(),
    ...overrides,
  }
  render(
    <MemoryRouter>
      <JournalHeader {...props} />
    </MemoryRouter>,
  )
  return props
}

describe("JournalHeader", () => {
  it("抬头是母版的科研资讯，不摆旧版的刊名", () => {
    renderHeader()

    expect(screen.getByRole("heading", { name: "科研资讯" })).toBeTruthy()
    expect(screen.getByText(/聚焦眼科研究、循证综述与临床应用进展/)).toBeTruthy()
    expect(screen.queryByText("眼科前沿")).toBeNull()
  })

  it("检索按标题走：提交时带上当前的输入词", () => {
    const props = renderHeader({ keyword: "" })

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "白内障" } })
    fireEvent.submit(screen.getByRole("search"))

    expect(props.onKeywordChange).toHaveBeenCalledWith("白内障")
    expect(props.onSearch).toHaveBeenCalledTimes(1)
  })

  it("清空输入框等同清除已应用的检索", () => {
    const props = renderHeader({ keyword: "白内障", searching: true })

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } })

    expect(props.onKeywordChange).toHaveBeenCalledWith("")
    expect(props.onClear).toHaveBeenCalledTimes(1)
  })

  it("排序是真实的分段控件：选「最早」回传 ascend", () => {
    const props = renderHeader({ sort: "descend" })

    fireEvent.click(screen.getByRole("radio", { name: "最早" }))

    expect(props.onSortChange).toHaveBeenCalledWith("ascend")
  })

  it("不编造后端没有的分类与热度字段", () => {
    renderHeader()

    const text = document.body.textContent ?? ""
    for (const fake of ["热门", "精选", "阅读量", "浏览量", "分类"]) {
      expect(text).not.toContain(fake)
    }
  })
})
