import { ArrowRight } from "lucide-react"
import { Glass } from "glisse"
import { Link } from "react-router-dom"

import type { NewsItem } from "@/lib/api"
import { newsDate, newsExcerpt, newsOpening } from "@/lib/news"

import { GlareImage } from "./GlareImage"

/**
 * P05 的「本期焦点」头条。
 *
 * <p>只用真实字段：封面、标题、正文开头、发布时间、作者。没有期刊、
 * 年份、机构、收藏——后端没有这些字段，不拿示意值补位。
 *
 * <p>整块是一个链接：封面、标题、摘要都能进文章，键盘上也只有一个
 * 停靠点。Glisse 的 `Glass` 只做材质层，链接与读屏语义仍在原生 `<a>`。
 */
export function JournalFeature({ item }: { item?: NewsItem }) {
  if (!item) return null

  const { date, time } = item.publishTime ? newsDate(item.publishTime) : { date: "", time: "" }
  const meta = [date, time, item.author].filter(Boolean).join(" · ")
  const excerpt =
    newsOpening(item.content, 132) || newsExcerpt(item.content, item.summary, 132)

  return (
    <section className="journal-feature" aria-labelledby="journal-feature-title">
      <Glass className="journal-feature__glass" variant="regular" aria-hidden="true" />
      <Link
        to={`/news/${item.id}`}
        className={`journal-feature__link${item.coverImage ? "" : " is-text"}`}
      >
        {item.coverImage ? (
          <GlareImage
            className="journal-feature__plate"
            imgClassName="journal-feature__img"
            src={item.coverImage}
            alt=""
          />
        ) : null}

        <div className="journal-feature__body">
          <p className="journal-feature__eyebrow overline num">
            最新发布 · LATEST
            {meta ? <span className="journal-feature__meta num">{meta}</span> : null}
          </p>
          <h2 className="journal-feature__title" id="journal-feature-title">
            {item.title || "未命名文章"}
          </h2>
          {excerpt ? <p className="journal-feature__excerpt">{excerpt}</p> : null}
          <span className="journal-feature__more">
            打开全文
            <ArrowRight size={15} strokeWidth={2.1} aria-hidden="true" />
          </span>
        </div>
      </Link>
    </section>
  )
}
