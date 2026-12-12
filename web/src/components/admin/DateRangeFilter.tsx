import { useRef, type ReactElement } from "react"

/**
 * 台账页共享的「时间范围」筛选（用户 / 判读 / 知识库三页同款）。
 *
 * <p>三个概念一处说清：
 * <ul>
 *   <li>组名一律叫「时间范围」——筛选的是哪段时间由页面自己在字段 aria-label
 *       与口径说明里交代（注册时间 / 判读时间 / 上传时间），控件本身不三处
 *       各起一个名字；</li>
 *   <li>常用预设（近 7 天 / 近 30 天 / 近 90 天）点一下即生效（与枚举 chip
 *       同口径：预设是枚举，不必再按一次「查询」）；手动改日期即落到
 *       「自定义」；</li>
 *   <li>起 > 止 时错误就地标红（`error` 由页面判定后传入），「查询」被页面
 *       拦下不发请求——不把一个注定查不到东西的条件递给后端。</li>
 * </ul>
 *
 * <p>草稿与已应用的分离仍由页面持有：本组件只负责渲染与把两个日期报上来，
 * 「查询」按钮在筛选面板头（FilterActions）上，预设则直接回调应用。
 */

export type DateRangeValue = { start: string; end: string }

const PRESETS: Array<{ days: number; label: string }> = [
  { days: 7, label: "近 7 天" },
  { days: 30, label: "近 30 天" },
  { days: 90, label: "近 90 天" },
]

function toDateInputValue(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

/** 近 N 天（含今天）的 [起, 止]，格式 YYYY-MM-DD。 */
export function presetRange(days: number, now: Date = new Date()): DateRangeValue {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const start = new Date(end)
  start.setDate(start.getDate() - (days - 1))
  return { start: toDateInputValue(start), end: toDateInputValue(end) }
}

/** 起止是否合法：任一为空算不限；两个都在时要求 start ≤ end。 */
export function isValidDateRange(range: DateRangeValue): boolean {
  return !range.start || !range.end || range.start <= range.end
}

export function dateRangeError(range: DateRangeValue): string | null {
  return isValidDateRange(range) ? null : "开始日期不能晚于结束日期，请调换起止或清空时间范围。"
}

export function DateRangeFilter(props: {
  /** 唯一 id 前缀：组标签与错误提示的 id 都挂在它下面。 */
  idPrefix: string
  start: string
  end: string
  /** 草稿变化（手动改日期）：只更新草稿，不发请求。 */
  onDraftChange: (range: DateRangeValue) => void
  /** 预设点下：写入草稿并立即应用（与枚举 chip 同口径）。 */
  onPresetApply: (range: DateRangeValue) => void
  /** 校验结论：给了就在字段下方明说，并给两个输入标 aria-invalid。 */
  error?: string | null
}): ReactElement {
  const { idPrefix, start, end, onDraftChange, onPresetApply, error } = props
  const startRef = useRef<HTMLInputElement | null>(null)
  const labelId = `${idPrefix}-label`
  const errorId = `${idPrefix}-error`

  const activePresetDays = PRESETS.find((preset) => {
    const range = presetRange(preset.days)
    return range.start === start && range.end === end
  })?.days
  const isCustom = start !== "" || end !== ""
  const hasActivePreset = activePresetDays !== undefined

  return (
    <div className="admin-daterange">
      <span className="admin-daterange__label" id={labelId}>
        时间范围 · RANGE
      </span>
      <div className="admin-daterange__chips" role="group" aria-labelledby={labelId}>
        {PRESETS.map((preset) => (
          <button
            key={preset.days}
            type="button"
            className="admin-daterange__chip"
            aria-pressed={activePresetDays === preset.days}
            onClick={() => onPresetApply(presetRange(preset.days))}
          >
            {preset.label}
          </button>
        ))}
        <button
          type="button"
          className="admin-daterange__chip"
          aria-pressed={isCustom && !hasActivePreset}
          onClick={() => startRef.current?.focus()}
        >
          自定义
        </button>
      </div>
      <div className="admin-daterange__row">
        <label className="admin-daterange__field">
          <span className="admin-users__label">开始</span>
          <input
            ref={startRef}
            className="admin-users__input"
            type="date"
            value={start}
            onChange={(event) => onDraftChange({ start: event.target.value, end })}
            aria-label="时间范围开始"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
          />
        </label>
        <label className="admin-daterange__field">
          <span className="admin-users__label">结束</span>
          <input
            className="admin-users__input"
            type="date"
            value={end}
            onChange={(event) => onDraftChange({ start, end: event.target.value })}
            aria-label="时间范围结束"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
          />
        </label>
      </div>
      {error ? (
        <p id={errorId} className="admin-daterange__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
