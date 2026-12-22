import { useCallback, useMemo, useState } from "react"
import { useSearchParams } from "react-router-dom"

import type { SortState } from "@/lib/listSorting"

/**
 * 台账列表的 URL 状态（用户 / 判读 / 知识库三页共用）。
 *
 * <p>筛选、排序、页码都落在 URL search params 里：刷新不丢，浏览器返回能
 * 回到上一个视图。草稿（正在打字但还没按「查询」的文本 / 日期）仍归页面
 * 本地 state，但它的初始值与同步源头是这里的 `filters`——返回 / 前进
 * 换 URL 时，页面用一个 effect 把草稿对齐到 URL（见各页的 draftKey）。
 *
 * <p>不变式与原 `useListWorkspace` 一致：换筛选 / 换排序 / 换页都清空勾选
 * （勾选只对当前这一页的结论成立）；换筛选与换排序回第 1 页；pageSize
 * 变化回第 1 页。
 *
 * <p>参数名即字段名（`userRole`、`startDate`…），排序用后端同名
 * `sortField` / `sortOrder`，页码用 `current` / `pageSize`。与缺省相同时
 * 的值不写进 URL（第 1 页、默认每页条数、空筛选），URL 只留有意义的偏离。
 */

export type AdminListPagination = { current: number; pageSize: number }

/** 台账默认每页条数（与 useListWorkspace 同值）。 */
export const ADMIN_LIST_PAGE_SIZE = 10

function positiveInt(raw: string | null, fallback: number): number {
  const value = Number(raw)
  return Number.isInteger(value) && value >= 1 ? value : fallback
}

/**
 * 删掉若干行之后当前页是否还在：总数减去删掉的行还够不够当前页。
 * 删完最后一页的最后一行时返回上一个有数据的页，避免「明明还有数据
 * 却显示空状态」的假空页（现行页面靠这个值决定要不要回退页码）。
 */
export function pageAfterRemoval(
  current: number,
  pageSize: number,
  total: number,
  removed: number,
): number {
  const remaining = Math.max(0, total - Math.max(0, removed))
  const lastPage = Math.max(1, Math.ceil(remaining / Math.max(1, pageSize)))
  return Math.min(Math.max(1, current), lastPage)
}

/**
 * 批量操作部分失败后的勾选收口：
 * - 全成功 → 全清；
 * - 后端给了 failedIds → 只留失败的（成功的已生效，不该再躺在选中集里吓人）；
 * - 后端没给明细 → 保持原样全选：不知道哪几条失败时乱删勾选只会让用户
 *   以为失败的也成了。回执文案负责把「成功几条 / 失败几条 / 原因」说清。
 */
export function selectionAfterBatch(
  selectedIds: readonly string[],
  result: { failed?: number; failedIds?: string[] },
): string[] {
  const failed = result.failed ?? 0
  if (failed === 0) return []
  if (result.failedIds && result.failedIds.length > 0) {
    const failedSet = new Set(result.failedIds)
    return selectedIds.filter((id) => failedSet.has(id))
  }
  return [...selectedIds]
}

export function useAdminListState<F extends Record<string, string>>(config: {
  /** 筛选字段清单：URL 参数名即字段名，空串不写进 URL。 */
  filterKeys: readonly (keyof F)[]
  /** 默认每页条数；与缺省相等时不写进 URL。 */
  defaultPageSize?: number
  /** 服务端排序字段白名单。不给 = 本页不排序（排序参数一律忽略）。 */
  sortableFields?: readonly string[]
}): {
  filters: F
  sort: SortState
  page: AdminListPagination
  selectedIds: string[]
  setSelectedIds: React.Dispatch<React.SetStateAction<string[]>>
  /** 整体替换筛选（文本 / 日期「查询」与预设都走这条）：回第 1 页并清勾选。 */
  applyFilters: (next: F) => void
  /** 只改其中几项（枚举 chip 点选）：回第 1 页并清勾选。 */
  patchFilters: (patch: Partial<F>) => void
  /** 清空筛选：筛选、排序全清，回第 1 页并清勾选（每页条数保留）。 */
  clearFilters: () => void
  /** 换页 / 换每页条数；pageSize 变了回第 1 页，并清勾选。 */
  changePage: (next: AdminListPagination) => void
  /** 改排序：回第 1 页并清勾选。 */
  changeSort: (next: SortState) => void
} {
  const { filterKeys, defaultPageSize = ADMIN_LIST_PAGE_SIZE, sortableFields } = config
  const [params, setParams] = useSearchParams()
  const [selectedIds, setSelectedIds] = useState<string[]>([])

  // 筛选值逐个读：filterKeys 是模块级常量，引用稳定，useMemo 不会空转。
  const filters = useMemo(() => {
    const out = {} as F
    for (const key of filterKeys) out[key] = (params.get(key as string) ?? "") as F[keyof F]
    return out
  }, [params, filterKeys])

  const sort = useMemo<SortState>(() => {
    if (!sortableFields || sortableFields.length === 0) return null
    const field = params.get("sortField")
    const order = params.get("sortOrder")
    if (!field || !sortableFields.includes(field)) return null
    if (order !== "ascend" && order !== "descend") return null
    return { field, order }
  }, [params, sortableFields])

  const page = useMemo<AdminListPagination>(
    () => ({
      current: positiveInt(params.get("current"), 1),
      pageSize: positiveInt(params.get("pageSize"), defaultPageSize),
    }),
    [params, defaultPageSize],
  )

  const writeParams = useCallback(
    (mutate: (next: URLSearchParams) => void) => {
      const next = new URLSearchParams(params)
      mutate(next)
      setParams(next)
    },
    [params, setParams],
  )

  const applyFilters = useCallback(
    (next: F) => {
      writeParams((sp) => {
        for (const key of filterKeys) {
          const value = next[key] ?? ""
          if (value) sp.set(key as string, value)
          else sp.delete(key as string)
        }
        sp.delete("current")
      })
      setSelectedIds([])
    },
    [writeParams, filterKeys],
  )

  const patchFilters = useCallback(
    (patch: Partial<F>) => {
      writeParams((sp) => {
        for (const key of filterKeys) {
          const value = patch[key]
          if (value === undefined) continue
          if (value) sp.set(key as string, value)
          else sp.delete(key as string)
        }
        sp.delete("current")
      })
      setSelectedIds([])
    },
    [writeParams, filterKeys],
  )

  const clearFilters = useCallback(() => {
    writeParams((sp) => {
      for (const key of filterKeys) sp.delete(key as string)
      sp.delete("sortField")
      sp.delete("sortOrder")
      sp.delete("current")
    })
    setSelectedIds([])
  }, [writeParams, filterKeys])

  const changePage = useCallback(
    (next: AdminListPagination) => {
      writeParams((sp) => {
        // pageSize 变了必须从第 1 页重新开始：旧页码在新密度下没有意义。
        const current = next.pageSize !== page.pageSize ? 1 : next.current
        if (current > 1) sp.set("current", String(current))
        else sp.delete("current")
        if (next.pageSize !== defaultPageSize) sp.set("pageSize", String(next.pageSize))
        else sp.delete("pageSize")
      })
      setSelectedIds([])
    },
    [writeParams, page.pageSize, defaultPageSize],
  )

  const changeSort = useCallback(
    (next: SortState) => {
      writeParams((sp) => {
        if (next) {
          sp.set("sortField", next.field)
          sp.set("sortOrder", next.order)
        } else {
          sp.delete("sortField")
          sp.delete("sortOrder")
        }
        sp.delete("current")
      })
      setSelectedIds([])
    },
    [writeParams],
  )

  return {
    filters,
    sort,
    page,
    selectedIds,
    setSelectedIds,
    applyFilters,
    patchFilters,
    clearFilters,
    changePage,
    changeSort,
  }
}
