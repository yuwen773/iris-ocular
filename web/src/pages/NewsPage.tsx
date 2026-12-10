import "@/styles/news.css"

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { useQuery } from "@tanstack/react-query"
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

export function NewsPage() {
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState("")
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<NewsSort>("descend")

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
  // `setPage(1)` 也会改页码，一滚就把刚用过的检索框推出视口，结果页上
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
    setPage(next)
  }

  function search(event: FormEvent) {
    event.preventDefault()
    const next = keyword.trim()
    setQuery(next)
    setPage(1)
  }

  function clear() {
    setKeyword("")
    setQuery("")
    setPage(1)
  }

  function changeSort(next: NewsSort) {
    if (next === sort) return
    setSort(next)
    setPage(1)
  }

  return (
    <div className="is-field is-brand-page">

      <main id="main-content" tabIndex={-1} className="wrap news" ref={listRef}>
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
                <span className="sr-only">正在加载资讯…</span>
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
