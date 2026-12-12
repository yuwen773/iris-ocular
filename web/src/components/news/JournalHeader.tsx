import type { FormEvent } from "react"
import { Button, SearchField, Toolbar } from "glisse"

import { SegmentedKeyboard } from "@/components/ui/segmented"

export type NewsSort = "descend" | "ascend"

/**
 * 科研资讯抬头。
 *
 * <p>版式取自 P05 母版的报头：刊名与副标题占满一行，检索与排序落在下面
 * 一条工具条里。母版的分类胶囊没有接——后端 `NewsItem` 没有分类字段，
 * 用标题关键词猜分类会把医学分类做成不可靠的推断。
 */
export function JournalHeader({
  keyword,
  onKeywordChange,
  onSearch,
  onClear,
  searching,
  sort,
  onSortChange,
}: {
  keyword: string
  onKeywordChange: (value: string) => void
  onSearch: (event: FormEvent) => void
  onClear: () => void
  searching: boolean
  sort: NewsSort
  onSortChange: (value: NewsSort) => void
}) {
  return (
    <header className="journal">
      <div className="journal__atmosphere" aria-hidden="true">
        <span className="journal__aurora" />
        <span className="journal__prism" />
      </div>

      <div className="journal__top">
        <div className="journal__id">
          <p className="journal__eyebrow num">IRIS JOURNAL · 科研资讯</p>
          <h1 className="journal__title">科研资讯</h1>
          <p className="journal__sub">聚焦眼科研究、循证综述与临床应用进展</p>
        </div>
      </div>

      <Toolbar
        className="journal__tools"
        aria-label="资讯检索与排序"
        items={[
          <form className="news__search journal__search" onSubmit={onSearch} role="search" key="search">
            <SearchField
              id="news-search"
              className="journal__search-field"
              value={keyword}
              onValueChange={(value) => {
                onKeywordChange(value)
                // 清空输入框等同于清除已应用的检索，避免列表还停在旧结果上。
                if (value === "" && searching) onClear()
              }}
              placeholder="搜索资讯标题"
              aria-label="检索资讯标题"
              size="lg"
              clearable
            />
            <Button type="submit" variant="filled" size="lg" className="journal__search-submit">
              检索
            </Button>
          </form>,
          "spacer",
          <div className="journal__sort" key="sort">
            <span className="journal__sort-label overline">排序</span>
            <SegmentedKeyboard
              items={[
                { value: "descend", label: "最新" },
                { value: "ascend", label: "最早" },
              ]}
              value={sort}
              onValueChange={(value) => onSortChange(value as NewsSort)}
              size="lg"
              aria-label="按发布时间排序"
            />
          </div>,
        ]}
      />
    </header>
  )
}
