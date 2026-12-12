import "@/styles/news.css"

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { useQuery } from "@tanstack/react-query"
import { useLocation, useSearchParams } from "react-router-dom"
import { describeError, listNews } from "@/lib/api"
import { queryKeys } from "@/lib/queryKeys"
import { newsDate } from "@/lib/news"
import { faultFromError } from "@/lib/faults"
import { useRevealScan } from "@/lib/useInView"
import { scrollBehavior } from "@/lib/motion"
import { IrisRefreshNotice, IrisSectionError } from "@/components/system/IrisSectionState"
import { DisclaimerBar } from "@/components/DisclaimerBar"
import { BrandFooter } from "@/components/brand/BrandFooter"
import { JournalFeature } from "@/components/news/JournalFeature"
import { JournalHeader, type NewsSort } from "@/components/news/JournalHeader"
import { JournalRail } from "@/components/news/JournalRail"
import { NewsCard } from "@/components/news/NewsCard"

// 头条占 1 条，下面正好排满三行 3 列；翻页时不会留下半行空卡。
const PAGE_SIZE = 10
// 输入后停顿一下再检索：逐字敲不会每敲一个键就发一次请求；
// 回车或点「检索」则立即生效。
const SEARCH_DEBOUNCE_MS = 300
// 详情页回链要带回进入前的列表状态；两边共用这一个键名。
const LIST_STORAGE_KEY = "iris:news:list"

function readPage(value: string | null) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1
}

function readSort(value: string | null): NewsSort {
  return value === "ascend" || value === "descend" ? value : "descend"
}

export function NewsPage() {
  // 搜索词、排序、页码以 URL 查询串为准：刷新、分享链接、从详情页返回时
  // 都回到同一份列表状态，不再只存在组件 state 里。
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()

  const page = readPage(searchParams.get("page"))
  const query = (searchParams.get("q") ?? "").trim()
  const sort = readSort(searchParams.get("sort"))

  // 输入框保留正在键入的草稿；URL 里的 q 是已生效的检索词。
  const [keyword, setKeyword] = useState(query)
  // 记住最近一次写进 URL 的检索词：只有 URL 被外部（前进 / 后退）改动时，
  // 才把输入框同步回来，避免防抖写入和自己的同步互相打架。
  const appliedQuery = useRef(query)

  const writeParams = useCallback(
    (next: { q: string; sort: NewsSort; page: number }, options?: { replace?: boolean }) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          const nextQuery = next.q.trim()
          // 默认值不落进 URL：/news 就是「最新、第 1 页、全部」。
          if (nextQuery) params.set("q", nextQuery)
          else params.delete("q")
          if (next.sort === "ascend") params.set("sort", "ascend")
          else params.delete("sort")
          if (next.page > 1) params.set("page", String(next.page))
          else params.delete("page")
          return params
        },
        { replace: options?.replace },
      )
    },
    [setSearchParams],
  )

  // 外部改动 URL（浏览器前进 / 后退、粘贴另一条链接）时，把输入框同步到 q。
  useEffect(() => {
    if (appliedQuery.current === query) return
    appliedQuery.current = query
    setKeyword(query)
  }, [query])

  // 即时检索：输入停顿后自动查询；清空输入立即回到全部（由 clear 处理）。
  useEffect(() => {
    const next = keyword.trim()
    if (next === query) return
    const timer = window.setTimeout(() => {
      appliedQuery.current = next
      // 防抖写入用 replace：逐字敲不会在历史里留下每一下按键。
      writeParams({ q: next, sort, page: 1 }, { replace: true })
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [keyword, query, sort, writeParams])

  // 把列表地址留给详情页的回链：搜索、排序、页码都跟着回去。
  useEffect(() => {
    try {
      window.sessionStorage.setItem(LIST_STORAGE_KEY, `${location.pathname}${location.search}`)
    } catch {
      // 隐私模式等禁用存储的场景：详情页回链退回 /news，列表本身不受影响。
    }
  }, [location.pathname, location.search])

  // 已应用的筛选 + 分页：同时是查询键和请求体。键一变就是另一页数据，
  // 加载态由查询自己给出，不再需要 effect 里同步改状态。
  const params = useMemo(
    () => ({
      current: page,
      pageSize: PAGE_SIZE,
      sortOrder: sort,
      ...(query ? { title: query } : {}),
    }),
    [page, query, sort],
  )

  const listQuery = useQuery({
    queryKey: [...queryKeys.news.list(), params],
    queryFn: () => listNews(params),
  })

  const loading = listQuery.isPending
  const fault = listQuery.error ? describeError(listQuery.error) : null
  const faultSeverity = listQuery.error ? faultFromError(listQuery.error, { intent: "load" }).severity : "attention"
  // 查询键包含筛选条件，data 与 error 同属当前键。有缓存数据时失败的只是刷新，
  // 不能拿错误面板盖掉用户已经看到的列表。
  const hasData = listQuery.data !== undefined
  const data = listQuery.data ?? null

  const records = useMemo(() => data?.records ?? [], [data])
  const total = data?.total ?? 0
  const pages = Math.max(1, data?.pages ?? 1)

  // 默认「最新」排序下，第一页第一条才是全站最新一条，进头条。
  // 翻页、检索或切到「最早」后全部回到网格，不制造「每页都有焦点」。
  const featured = page === 1 && !query && sort === "descend" ? records[0] : undefined
  // slice 每次渲染都会产出新数组，先固定引用，下面的派生才缓存得住。
  const rows = useMemo(() => (featured ? records.slice(1) : records), [featured, records])

  const latestDate = useMemo(
    () =>
      records.reduce<string>((acc, item) => {
        if (!item.publishTime) return acc
        const { date } = newsDate(item.publishTime)
        return !acc || date > acc ? date : acc
      }, ""),
    [records],
  )
  // 「更新至」只在第一页、未检索且按最新排序时成立：此时 records[0] 才是全站最新一条；
  // 翻页、检索或切到「最早」后它只是当前结果集的日期，不能冒充站点更新时间。
  // 空库不写「更新至 —」——那是在报一个不存在的更新时间。
  const showLatest = page === 1 && !query && sort === "descend" && records.length > 0

  // 入场动画：网格卡片是数据到位后才挂上的，扫描要跟着数据重跑一次。
  useRevealScan([records.length, page, query, sort])

  // 换页之后回到列表开头：留在上一条的滚动位置，读者会以为「点了没反应」——
  // 新一页的第一行在屏幕外，谁也看不见。
  //
  // **只有翻页按钮会滚**。只看 `page` 变没变是不够的：在第 2 页检索时
  // 页码会回到 1，一滚就把刚用过的检索框推出视口，结果页上
  // 看不到自己搜的是什么。所以用一次性标记把「翻页动作」和「页码变化」分开。
  const listRef = useRef<HTMLElement>(null)
  const pagerScroll = useRef(false)
  useEffect(() => {
    if (!pagerScroll.current) return
    pagerScroll.current = false
    listRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" })
  }, [page])

  /** 翻页入口：只有走这里才把下一次页码变化标记成「要回到列表开头」。 */
  function goToPage(next: number) {
    if (next === page) return
    pagerScroll.current = true
    writeParams({ q: query, sort, page: next })
  }

  // 回车 / 点「检索」：不等防抖，立即生效。检索词没变时刷新当前结果，
  // 让「按下去有回应」；已停在第 1 页时不必再写一次相同的 URL。
  function search(event: FormEvent) {
    event.preventDefault()
    const next = keyword.trim()
    appliedQuery.current = next
    if (next === query && page === 1) {
      void listQuery.refetch()
      return
    }
    writeParams({ q: next, sort, page: 1 })
  }

  // 清空输入立即回到全部：不等防抖，也不留一个「清掉了但列表还没变」的中间态。
  function clear() {
    appliedQuery.current = ""
    setKeyword("")
    if (!query && page === 1) {
      void listQuery.refetch()
      return
    }
    writeParams({ q: "", sort, page: 1 })
  }

  function changeSort(next: NewsSort) {
    if (next === sort) return
    // 排序是显式动作：顺带把正在输入的检索词一起生效，不让草稿被丢掉。
    const nextQuery = keyword.trim()
    appliedQuery.current = nextQuery
    writeParams({ q: nextQuery, sort: next, page: 1 })
  }

  return (
    <div className="is-field is-brand-page">

      <main
        id="main-content"
        tabIndex={-1}
        className="wrap news"
        ref={listRef}
        aria-busy={listQuery.isFetching}
      >
        <JournalHeader
          keyword={keyword}
          onKeywordChange={setKeyword}
          onSearch={search}
          onClear={clear}
          searching={Boolean(query)}
          sort={sort}
          onSortChange={changeSort}
        />

        <div className="journal-layout">
          <div className="journal-main">
            {!loading && !(fault && !hasData) && featured ? (
              <JournalFeature item={featured} />
            ) : null}

            {/* 一条编辑口径的元信息，不是四列 KPI：总数、更新日期、页码都是列表接口的真实读数。 */}
            {(fault && !hasData) || loading ? null : (
              <p className="news__meta num">
                <span>共 {total} 条</span>
                {showLatest ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>更新至 {latestDate || "—"}</span>
                  </>
                ) : null}
                <span aria-hidden="true">·</span>
                <span>
                  第 {String(page).padStart(2, "0")} / {String(pages).padStart(2, "0")} 页
                </span>
              </p>
            )}

            {loading ? (
              // 骨架与真卡同形：加载完切过去时版式不跳。
              // 外层是 live region：视觉用户看到骨架，读屏用户听到「正在加载」。
              <div className="news-skeleton" role="status" aria-live="polite">
                <span className="sr-only">加载中…</span>
                {Array.from({ length: 6 }, (_, index) => (
                  <div className="news-skeleton__card" key={index} aria-hidden="true">
                    <span className="news-skeleton__plate" />
                    <span className="news-skeleton__line" />
                    <span className="news-skeleton__line is-short" />
                  </div>
                ))}
              </div>
            ) : fault && !hasData ? (
              <IrisSectionError
                severity={faultSeverity}
                title="资讯没能读出来"
                detail={fault.text}
                actionLabel="重试"
                onAction={() => void listQuery.refetch()}
              />
            ) : records.length === 0 ? (
              <div className="news-empty">
                <p className="overline">暂无资讯</p>
                <p className="news-empty__title">
                  {query ? `没有匹配「${query}」的资讯` : "资讯库里还没有条目"}
                </p>
                <p className="small">
                  {query ? "换个词再试一次，或者把检索清掉看全部。" : "编辑部发布之后，这里会按发布时间排好队。"}
                </p>
                {query ? (
                  <button className="news__clear" type="button" onClick={clear}>
                    清除检索
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                {rows.length > 0 ? (
                  <ul className="journal-grid">
                    {rows.map((item, index) => (
                      <NewsCard item={item} index={index} key={item.id} />
                    ))}
                  </ul>
                ) : null}
              </>
            )}

            {fault && hasData ? (
              <IrisRefreshNotice detail={fault.text} onRetry={() => void listQuery.refetch()} />
            ) : null}

            {pages > 1 && !loading && !(fault && !hasData) ? (
              <nav className="news__pager" aria-label="分页">
                <button
                  className="news__pager-step"
                  type="button"
                  disabled={page <= 1}
                  onClick={() => goToPage(Math.max(1, page - 1))}
                >
                  <span aria-hidden="true">‹</span> 上一页
                </button>
                <span className="news__pager-state num">
                  {String(page).padStart(2, "0")} / {String(pages).padStart(2, "0")}
                </span>
                <button
                  className="news__pager-step"
                  type="button"
                  disabled={page >= pages}
                  onClick={() => goToPage(Math.min(pages, page + 1))}
                >
                  下一页 <span aria-hidden="true">›</span>
                </button>
              </nav>
            ) : null}
          </div>

          {!loading && records.length > 0 && !(fault && !hasData) ? (
            <JournalRail
              records={records}
              excludeId={featured?.id}
              total={total}
              pages={pages}
              page={page}
              latestDate={latestDate}
              isLatestView={showLatest}
              searching={Boolean(query)}
            />
          ) : null}
        </div>
      </main>

      <DisclaimerBar />

      {/* 门户列表是公开品牌页的收尾：用精简页脚，不占满工作区。 */}
      <BrandFooter compact />
    </div>
  )
}
