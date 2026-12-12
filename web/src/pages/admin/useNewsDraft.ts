import { useEffect, useRef } from "react"

/**
 * 资讯编辑页的本地草稿保护。
 *
 * <p>会话过期、误关标签页、站内跳走，都会让正在写的正文凭空消失。编辑器
 * 每次按键都写 localStorage 太贵（长文序列化在主线程），所以延迟合并连续输入；
 * 卸载时（关标签 / 站内跳转）同步补写最后一次修改。只保存标题与正文，
 * 按文章 id 分开存——新建文章的 id 还没生成，统一挂在 `new` 下。
 *
 * <p>这不是后端自动保存：草稿只在本机，恢复与否由用户决定；保存成功后清除。
 */

export type NewsDraft = { title: string; content: string; savedAt: number }

export type NewsDraftController = {
  /** 保存成功且没有在途修改：取消待写入并把草稿删掉。 */
  clear: () => void
  /**
   * 新建成功、编辑页要换挂到带 id 的路由：不再往旧键补写
   * （否则旧草稿会留在「新建」下，下次新建时弹出一份过期内容）。
   */
  handoff: () => void
}

const KEY_PREFIX = "iris.admin-news.draft."
const DEBOUNCE_MS = 600

function storageKey(articleKey: string): string {
  return `${KEY_PREFIX}${articleKey}`
}

/** 读草稿。损坏的 JSON 或隐私模式下读不到，就当没有草稿——不能把编辑页带崩。 */
export function readNewsDraft(articleKey: string): NewsDraft | null {
  try {
    const raw = window.localStorage.getItem(storageKey(articleKey))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<NewsDraft> | null
    if (typeof parsed?.title !== "string" || typeof parsed?.content !== "string") return null
    return {
      title: parsed.title,
      content: parsed.content,
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
    }
  } catch {
    return null
  }
}

export function writeNewsDraft(
  articleKey: string,
  value: { title: string; content: string },
): void {
  try {
    window.localStorage.setItem(
      storageKey(articleKey),
      JSON.stringify({ ...value, savedAt: Date.now() }),
    )
  } catch {
    /* 配额满 / 隐私模式：草稿是兜底，写不进去也不能反过来挡住保存。 */
  }
}

export function clearNewsDraft(articleKey: string): void {
  try {
    window.localStorage.removeItem(storageKey(articleKey))
  } catch {
    /* 同上。 */
  }
}

/** 草稿与「服务器上的版本」是否有实质差异：标题、正文任一不同才算。 */
export function newsDraftDiffers(
  draft: Pick<NewsDraft, "title" | "content">,
  baseline: { title: string; content: string },
): boolean {
  return draft.title !== baseline.title || draft.content !== baseline.content
}

/**
 * 把未保存的标题 / 正文写进 localStorage。
 *
 * @param articleKey 文章 id（新建为 `new`）
 * @param value 当前表单
 * @param baseline 进入页面时服务器给的值：与它相同就没有需要保护的内容
 */
export function useNewsDraftPersist(
  articleKey: string,
  value: { title: string; content: string },
  baseline: { title: string; content: string },
): NewsDraftController {
  const timer = useRef<number | null>(null)
  const latest = useRef(value)
  // 在 effect 里同步最新值：渲染期间写 ref 会被并发渲染打断，也可能读到没提交的值。
  useEffect(() => {
    latest.current = value
  }, [value])
  const sealed = useRef(false)

  function cancelPending() {
    if (timer.current != null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }

  useEffect(() => {
    if (sealed.current) return
    if (value.title === baseline.title && value.content === baseline.content) {
      // 与进入页面时一致：没有可恢复的修改，草稿保持原样（可能根本没有）。
      return
    }
    // 连续输入只落一次盘：先撤掉上一个延迟。
    cancelPending()
    timer.current = window.setTimeout(() => {
      timer.current = null
      writeNewsDraft(articleKey, latest.current)
    }, DEBOUNCE_MS)
    // 不在 cleanup 里清定时器：卸载时要靠它把最后一次修改补写（见下一个 effect）。
  }, [articleKey, value.title, value.content, baseline.title, baseline.content])

  // 卸载（关标签 / 站内跳转 / 新建后换路由）时补写：延迟窗口里的修改不丢。
  useEffect(() => {
    return () => {
      if (sealed.current) return
      if (timer.current != null) {
        window.clearTimeout(timer.current)
        timer.current = null
        writeNewsDraft(articleKey, latest.current)
      }
    }
  }, [articleKey])

  return {
    clear() {
      cancelPending()
      clearNewsDraft(articleKey)
    },
    handoff() {
      sealed.current = true
      cancelPending()
    },
  }
}
