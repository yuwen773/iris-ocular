import { BookOpen, CalendarDays, Search } from "lucide-react"
import { Glass } from "glisse"
import type { ReactNode } from "react"
import { Link } from "react-router-dom"

import type { NewsItem } from "@/lib/api"
import { newsDate } from "@/lib/news"

import { GlareImage } from "./GlareImage"

function RailPanel({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section className="journal-rail__panel">
      <Glass className="journal-rail__glass" variant="regular" aria-hidden="true" />
      <div className="journal-rail__body">
        <h2 className="journal-rail__title">{title}</h2>
        {children}
      </div>
    </section>
  )
}

/**
 * 资讯右栏。
 *
 * <p>母版的三张卡（热门主题 / 本周精选 / 研究类型）依赖分类、精选标记
 * 与研究类型字段，当前接口没有。这里换成三张真实可用的卡：
 * 「最新发布」（当前结果集里的条目）、「更新统计」（总数 / 更新至 / 页码）
 * 与「阅读说明」（站点的实际浏览方式）。
 */
export function JournalRail({
  records,
  excludeId,
  total,
  pages,
  page,
  latestDate,
  isLatestView = true,
  searching = false,
}: {
  records: NewsItem[]
  excludeId?: string
  total: number
  pages: number
  page: number
  latestDate: string
  /** 仅当「第 1 页 + 未检索 + 最新排序」时，结果才真正代表全站最新发布。 */
  isLatestView?: boolean
  searching?: boolean
}) {
  // 头条已经占据第一屏；右栏从第二条开始列，避免同一篇文章出现两次。
  const latest = records.filter((item) => item.id !== excludeId).slice(0, 3)
  const listHeading = isLatestView ? "最新发布" : searching ? "检索结果" : "本页条目"
  const dateLabel = isLatestView ? "更新至" : "本页最新"

  return (
    <aside className="journal-rail" aria-label="资讯侧栏">
      <RailPanel title={listHeading}>
        {latest.length > 0 ? (
          <ol className="journal-rail__latest">
            {latest.map((item) => {
              const date = item.publishTime ? newsDate(item.publishTime).date : ""
              return (
                <li className="journal-rail__latest-item" key={item.id}>
                  <Link className="journal-rail__latest-link" to={`/news/${item.id}`}>
                    {item.coverImage ? (
                      <GlareImage
                        className="journal-rail__thumb"
                        imgClassName="journal-rail__thumb-img"
                        src={item.coverImage}
                        alt=""
                      />
                    ) : null}
                    <span className="journal-rail__latest-text">
                      <span className="journal-rail__latest-title">{item.title || "未命名文章"}</span>
                      {date ? <span className="journal-rail__latest-date num">{date}</span> : null}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ol>
        ) : (
          <p className="journal-rail__empty">本页只有头条一条。</p>
        )}
      </RailPanel>

      <RailPanel title="更新统计">
        <dl className="journal-rail__stats">
          <div>
            <dt>总条目</dt>
            <dd className="num">{total}</dd>
          </div>
          <div>
            <dt>{dateLabel}</dt>
            <dd className="num">{latestDate || "—"}</dd>
          </div>
          <div>
            <dt>当前页</dt>
            <dd className="num">
              {String(page).padStart(2, "0")} / {String(pages).padStart(2, "0")}
            </dd>
          </div>
        </dl>
      </RailPanel>

      <RailPanel title="阅读说明">
        <ul className="journal-rail__notes">
          <li>
            <CalendarDays size={15} strokeWidth={1.8} aria-hidden="true" />
            <span>内容按发布时间排序</span>
          </li>
          <li>
            <Search size={15} strokeWidth={1.8} aria-hidden="true" />
            <span>支持按标题检索</span>
          </li>
          <li>
            <BookOpen size={15} strokeWidth={1.8} aria-hidden="true" />
            <span>打开条目即为全文</span>
          </li>
        </ul>
      </RailPanel>
    </aside>
  )
}
