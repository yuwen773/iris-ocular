import { useEffect, useRef, useState } from "react"
import { ArrowRight, Check, Clock3, FileText, Link2, Sparkles, UserRound } from "lucide-react"
import { Glass } from "glisse"
import { Link } from "react-router-dom"

import type { NewsItem } from "@/lib/api"
import { newsDate, newsExcerpt, newsOpening, newsReadingMinutes, newsWordCount } from "@/lib/news"

import { GlareImage } from "./GlareImage"

/**
 * P05 的「本期焦点」头条。
 *
 * <p>只用真实字段：封面、标题、正文开头、发布时间、作者、正文字数。
 * 没有期刊、年份、机构、收藏——后端没有这些字段，不拿示意值补位。
 *
 * <p>整块是一个链接：封面、标题、摘要都能进文章，键盘上也只有一个
 * 停靠点。Glisse 的 `Glass` 只做材质层，链接与读屏语义仍在原生 `<a>`。
 * 「复制链接」是真实分享能力，按钮放在链接之外，避免交互嵌套。
 */
export function JournalFeature({ item }: { item?: NewsItem }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])

  if (!item) return null

  const { date, time } = item.publishTime ? newsDate(item.publishTime) : { date: "", time: "" }
  const meta = [date, time].filter(Boolean).join(" · ")
  const excerpt =
    newsOpening(item.content, 132) || newsExcerpt(item.content, item.summary, 132)
  const minutes = newsReadingMinutes(item.content)
  const words = newsWordCount(item.content)

  async function copyLink() {
    const url = `${window.location.origin}/news/${item!.id}`
    let ok = false

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
        ok = true
      }
    } catch {
      ok = false
    }

    if (!ok) {
      // 非安全上下文没有 Clipboard API：回退到一次性的 textarea。
      try {
        const area = document.createElement("textarea")
        area.value = url
        area.setAttribute("readonly", "")
        area.style.position = "fixed"
        area.style.opacity = "0"
        document.body.appendChild(area)
        area.select()
        ok = document.execCommand("copy")
        document.body.removeChild(area)
      } catch {
        ok = false
      }
    }

    if (!ok) return
    setCopied(true)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <section className="journal-feature" aria-labelledby="journal-feature-title">
      <Glass className="journal-feature__glass" variant="regular" aria-hidden="true" />

      <button
        className="journal-feature__copy"
        type="button"
        onClick={() => void copyLink()}
        aria-label={copied ? "链接已复制" : "复制本文链接"}
        title={copied ? "链接已复制" : "复制本文链接"}
      >
        {copied ? (
          <Check size={15} strokeWidth={2.2} aria-hidden="true" />
        ) : (
          <Link2 size={15} strokeWidth={2} aria-hidden="true" />
        )}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? "本文链接已复制" : ""}
      </span>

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
          <div className="journal-feature__kicker">
            <span className="journal-feature__badge">
              <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
              本期焦点
            </span>
            {meta ? <span className="journal-feature__meta num">{meta}</span> : null}
          </div>
          <h2 className="journal-feature__title" id="journal-feature-title">
            {item.title || "未命名文章"}
          </h2>
          {excerpt ? <p className="journal-feature__excerpt">{excerpt}</p> : null}

          {minutes || words || item.author ? (
            <ul className="journal-feature__facts">
              {minutes ? (
                <li>
                  <Clock3 size={14} strokeWidth={1.9} aria-hidden="true" />
                  约 {minutes} 分钟
                </li>
              ) : null}
              {words ? (
                <li>
                  <FileText size={14} strokeWidth={1.9} aria-hidden="true" />
                  {words} 字
                </li>
              ) : null}
              {item.author ? (
                <li>
                  <UserRound size={14} strokeWidth={1.9} aria-hidden="true" />
                  {item.author}
                </li>
              ) : null}
            </ul>
          ) : null}

          <span className="journal-feature__more">
            打开全文
            <ArrowRight size={15} strokeWidth={2.1} aria-hidden="true" />
          </span>
        </div>
      </Link>
    </section>
  )
}
