import "@/styles/news.css"

import { useMemo } from "react"
import { ArrowLeft } from "lucide-react"
import { useQuery } from "@tanstack/react-query"
import { Link, useLocation, useParams } from "react-router-dom"
import { describeError, getNews, listNews } from "@/lib/api"
import { faultFromError } from "@/lib/faults"
import { queryKeys } from "@/lib/queryKeys"
import { useRevealScan } from "@/lib/useInView"
import { IrisRefreshNotice, IrisSectionError } from "@/components/system/IrisSectionState"
import { SectionHead } from "@/components/SectionHead"
import { DisclaimerBar } from "@/components/DisclaimerBar"
import { NewsArticleView } from "@/components/news/NewsArticleView"
import { NewsCard } from "@/components/news/NewsCard"

// 列表页写入的地址（见 NewsPage）：搜索、排序、页码都留在查询串里。
const LIST_STORAGE_KEY = "iris:news:list"
const DEFAULT_LIST_HREF = "/news"

function isListHref(value: string) {
  return value === "/news" || value.startsWith("/news?") || value.startsWith("/news#")
}

/**
 * 回链目标：优先用路由 state 带来的来源地址，其次用列表页留下的最近一次
 * 地址，最后退回 /news。三条都只接受列表地址本身，不把详情地址当来源。
 */
function readListHref(state: unknown) {
  const from = (state as { from?: unknown } | null)?.from
  if (typeof from === "string" && isListHref(from)) return from
  try {
    const saved = window.sessionStorage.getItem(LIST_STORAGE_KEY)
    if (saved && isListHref(saved)) return saved
  } catch {
    // 存储不可用（隐私模式）时回默认列表。
  }
  return DEFAULT_LIST_HREF
}

export function NewsDetailPage() {
  const { id = "" } = useParams<{ id: string }>()
  const location = useLocation()
  // 「返回科研资讯」带着进入前的搜索、排序与页码回去。
  const listHref = useMemo(() => readListHref(location.state), [location.state])

  // 正文：没有 id 就不发请求，页面直接落到「没有这条资讯」。
  const detailQuery = useQuery({
    queryKey: queryKeys.news.detail(id),
    queryFn: () => getNews(id),
    enabled: !!id,
  })

  // 页尾的「更多资讯」：取最新几条，把当前这条排除掉。
  const othersQuery = useQuery({
    queryKey: [...queryKeys.news.list(), { current: 1, pageSize: 6 }],
    queryFn: () => listNews({ current: 1, pageSize: 6 }),
  })

  const loading = detailQuery.isLoading
  const fault = detailQuery.error ? describeError(detailQuery.error) : null
  const faultSeverity = detailQuery.error
    ? faultFromError(detailQuery.error, { intent: "load" }).severity
    : "attention"
  const hasData = detailQuery.data !== undefined
  const item = detailQuery.data ?? null

  const others = useMemo(
    () =>
      (othersQuery.data?.records ?? [])
        .filter((row) => String(row.id) !== String(id))
        .slice(0, 4),
    [othersQuery.data, id],
  )
  // 页尾区块自己的失败：它不能静默消失，也不能被当成「没有更多资讯」。
  const othersFault = othersQuery.error ? describeError(othersQuery.error) : null
  const othersSeverity = othersQuery.error
    ? faultFromError(othersQuery.error, { intent: "load" }).severity
    : "attention"

  // 相关阅读的卡片是数据到位后才挂上的，入场扫描要跟着数据重跑一次。
  useRevealScan([others.length])

  return (
    <div className="is-field is-brand-page">

      <main id="main-content" tabIndex={-1} className="wrap news-detail">
        <Link className="news-detail__back" to={listHref} data-cursor>
          <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" /> 返回科研资讯
        </Link>

        {loading ? (
          <>
            {/* 载入态也有页面标题：同一路由的 h1 不随分支消失。 */}
            <h1 className="sr-only">资讯详情</h1>
            <div className="news-detail__loading" role="status" aria-live="polite">
              <span className="sr-only">加载中…</span>
              <span className="news-detail__skeleton-title" aria-hidden="true" />
              <span className="news-detail__skeleton-line" aria-hidden="true" />
              <span className="news-detail__skeleton-line" aria-hidden="true" />
              <span className="news-detail__skeleton-block" aria-hidden="true" />
            </div>
          </>
        ) : fault && !hasData ? (
          <>
            <h1 className="sr-only">资讯详情</h1>
            <IrisSectionError
              severity={faultSeverity}
              title="这条资讯没能读出来"
              detail={fault.text}
              actionLabel="重试"
              onAction={() => void detailQuery.refetch()}
            />
          </>
        ) : !item ? (
          <div className="news-empty">
            <p className="overline">No bulletin</p>
            <h1 className="news-empty__title">没有这条资讯</h1>
            <p className="small">它可能已经下架，或者链接有误。</p>
            <Link className="news__clear" to={listHref}>
              返回科研资讯
            </Link>
          </div>
        ) : (
          <>
            {fault && hasData ? (
              <IrisRefreshNotice detail={fault.text} onRetry={() => void detailQuery.refetch()} />
            ) : null}

            {/* 版式与后台预览共用一份实现：公开页看到的就是预览看到的。 */}
            <NewsArticleView article={item} />

            <div className="news-article__return">
              <Link className="news__clear" to={listHref} data-cursor>
                ← 返回科研资讯
              </Link>
            </div>

            {others.length > 0 ? (
              <section className="news-detail__more">
                <SectionHead title="更多资讯" en="LATEST" />
                <ul className="journal-grid journal-grid--related">
                  {others.map((row, index) => (
                    <NewsCard item={row} index={index} key={row.id} />
                  ))}
                </ul>
                {othersQuery.isError ? (
                  <IrisRefreshNotice
                    detail={othersFault?.text}
                    onRetry={() => void othersQuery.refetch()}
                  />
                ) : null}
              </section>
            ) : othersQuery.isError ? (
              // 取「更多资讯」失败时不能静默消失：说一句、给重试。
              <div className="news-detail__more">
                <IrisSectionError
                  severity={othersSeverity}
                  title="更多资讯没能读出来"
                  detail={othersFault?.text}
                  actionLabel="重试"
                  onAction={() => void othersQuery.refetch()}
                  dense
                />
              </div>
            ) : null}
          </>
        )}
      </main>

      <DisclaimerBar />
    </div>
  )
}
