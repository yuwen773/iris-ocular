// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"

import type { SortState } from "@/lib/listSorting"
import { DataTable, type Column } from "./DataTable"

afterEach(() => {
  cleanup()
})

type Row = { id: string; name: string }

const rows: Row[] = [
  { id: "1", name: "甲" },
  { id: "2", name: "乙" },
]

const columns: Column<Row>[] = [
  { key: "id", title: "ID", mono: true },
  { key: "name", title: "名称", sortable: true },
]

function Harness(props: { onChange?: (sort: SortState) => void }) {
  const [sort, setSort] = useState<SortState>(null)
  return (
    <DataTable<Row>
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
      page={{ current: 1, pageSize: 10, total: rows.length }}
      onPageChange={() => {}}
      sort={sort}
      onSortChange={(next) => {
        setSort(next)
        props.onChange?.(next)
      }}
    />
  )
}

describe("DataTable 排序", () => {
  it("可排序列按 无 → 升 → 降 → 无 循环，并把服务端排序状态报上去", () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    const header = () => screen.getByRole("columnheader", { name: "名称" })
    const button = screen.getByRole("button", { name: "名称" })

    expect(header().getAttribute("aria-sort")).toBe("none")

    fireEvent.click(button)
    expect(header().getAttribute("aria-sort")).toBe("ascending")
    expect(onChange).toHaveBeenLastCalledWith({ field: "name", order: "ascend" })

    fireEvent.click(button)
    expect(header().getAttribute("aria-sort")).toBe("descending")
    expect(onChange).toHaveBeenLastCalledWith({ field: "name", order: "descend" })

    fireEvent.click(button)
    expect(header().getAttribute("aria-sort")).toBe("none")
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it("没有 onSortChange 时不渲染排序按钮，也不谎报可排序", () => {
    render(
      <DataTable<Row>
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        page={{ current: 1, pageSize: 10, total: rows.length }}
        onPageChange={() => {}}
      />,
    )

    expect(screen.queryByRole("button", { name: "名称" })).toBeNull()
    expect(
      screen.getByRole("columnheader", { name: "名称" }).getAttribute("aria-sort"),
    ).toBeNull()
  })
})

describe("DataTable 三态优先级", () => {
  it("error 优先于空态", () => {
    render(
      <DataTable<Row>
        columns={columns}
        rows={[]}
        rowKey={(row) => row.id}
        error="接口挂了"
        page={{ current: 1, pageSize: 10, total: 0 }}
        onPageChange={() => {}}
      />,
    )

    expect(screen.getByText("接口挂了")).toBeTruthy()
    expect(screen.queryByText("暂无数据")).toBeNull()
  })

  it("rows 未给且无 error 时按 loading 处理", () => {
    render(
      <DataTable<Row>
        columns={columns}
        rows={undefined}
        rowKey={(row) => row.id}
        page={{ current: 1, pageSize: 10, total: 0 }}
        onPageChange={() => {}}
      />,
    )

    expect(screen.getByText("加载中…")).toBeTruthy()
  })

  it("error 优先于 loading：重试在途时先摆错误，不让骨架盖回去", () => {
    const onRetry = vi.fn()
    render(
      <DataTable<Row>
        columns={columns}
        rows={undefined}
        rowKey={(row) => row.id}
        loading
        error="接口挂了"
        onRetry={onRetry}
        page={{ current: 1, pageSize: 10, total: 0 }}
        onPageChange={() => {}}
      />,
    )

    expect(screen.getByText("接口挂了")).toBeTruthy()
    expect(screen.queryByText("加载中…")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "重试" }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it("重试在途时按钮禁用并明说「正在重试…」", () => {
    render(
      <DataTable<Row>
        columns={columns}
        rows={undefined}
        rowKey={(row) => row.id}
        error="接口挂了"
        onRetry={() => {}}
        retryPending
        page={{ current: 1, pageSize: 10, total: 0 }}
        onPageChange={() => {}}
      />,
    )

    const button = screen.getByRole("button", { name: "正在重试…" }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it("只有一页时整条分页隐藏，多页时照常出现", () => {
    const { rerender } = render(
      <DataTable<Row>
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        page={{ current: 1, pageSize: 10, total: 2 }}
        onPageChange={() => {}}
      />,
    )
    expect(screen.queryByRole("button", { name: "上一页" })).toBeNull()

    rerender(
      <DataTable<Row>
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        page={{ current: 1, pageSize: 10, total: 25 }}
        onPageChange={() => {}}
      />,
    )
    expect(screen.getByRole("button", { name: "上一页" })).toBeTruthy()
  })

  it("选中行有可见底色，复选框可访问名用行内容而非内部 id", () => {
    render(
      <DataTable<Row>
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        page={{ current: 1, pageSize: 10, total: 30 }}
        onPageChange={() => {}}
        selectable
        selectedKeys={["1"]}
        onSelectionChange={() => {}}
        rowLabel={(row) => `选择用户 ${row.name}`}
      />,
    )

    const checkbox = screen.getByRole("checkbox", { name: "选择用户 甲" })
    expect(checkbox).toBeTruthy()
    const row = checkbox.closest("tr")
    expect(row?.className).toContain("admin-dt__row--selected")
  })
})
