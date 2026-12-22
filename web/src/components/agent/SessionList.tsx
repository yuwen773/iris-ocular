import { memo, useMemo, useRef, useState, type Ref } from "react"
import { SearchField } from "glisse"
import {
  ArrowLeft,
  ChevronLeft,
  Download,
  Ellipsis,
  ListChecks,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
  X,
} from "lucide-react"
import type { AgentSessionVO } from "@/lib/api"
import { dayKey, formatSessionStamp, yesterdayKey } from "@/lib/time"
import { Dialog } from "@/components/ui/dialog"
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu"
import { useLastNonNull } from "@/lib/motion"

const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)

type Group = { label: string; sessions: AgentSessionVO[] }

/** 置顶区 + 今天/昨天/更早 分组（按 updatedTime 的本地日历日比较）。 */
function groupSessions(sessions: AgentSessionVO[]): { pinned: AgentSessionVO[]; groups: Group[] } {
  const pinned: AgentSessionVO[] = []
  const today: AgentSessionVO[] = []
  const yesterday: AgentSessionVO[] = []
  const earlier: AgentSessionVO[] = []

  const now = new Date()
  const todayKey = dayKey(now)
  const yesterdayKeyValue = yesterdayKey(now)

  for (const s of sessions) {
    if (s.isPinned) {
      pinned.push(s)
      continue
    }
    const key = dayKey(s.updatedTime)
    if (key && key === todayKey) today.push(s)
    else if (key && key === yesterdayKeyValue) yesterday.push(s)
    else earlier.push(s)
  }

  const groups: Group[] = []
  if (today.length > 0) groups.push({ label: "今天", sessions: today })
  if (yesterday.length > 0) groups.push({ label: "昨天", sessions: yesterday })
  if (earlier.length > 0) groups.push({ label: "更早", sessions: earlier })
  return { pinned, groups }
}

/**
 * 会话列表：分组、行内重命名、多选批量删、置顶、导出。
 * 所有操作上抛页面执行——组件自己不调 API，页面成功后刷新列表。
 *
 * 行级操作菜单、删除确认都走 Base UI（Portal + 定位 + 焦点管理），不再手写
 * absolute 定位和 window.confirm。异步操作（重命名 / 删除）以页面返回的
 * boolean 作为「服务端真的成功了」的唯一依据：失败时保留输入、保留选中、
 * 保留会话本身，不假装成功。
 */
/**
 * 会话栏与流式内容无关：memo 后只有 sessions / activeId / busy / 回调变化时
 * 才重渲染。回调由 AgentPage 用 useCallback 固定引用。
 */
export const SessionList = memo(function SessionList({
  sessions,
  activeId,
  busy,
  loading = false,
  error = null,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onRetry,
  onNewChat,
  onSelect,
  onRename,
  onDelete,
  onBatchDelete,
  onTogglePin,
  onExport,
  onCollapse,
  onCloseDrawer,
  searchRef,
  onBack,
}: {
  sessions: AgentSessionVO[]
  activeId: string
  busy: boolean
  /** 首次读取会话列表：加载中不能装成「还没有对话」。 */
  loading?: boolean
  /** 会话列表读取失败：显示错误态与重试，不显示假空态。 */
  error?: string | null
  hasMore?: boolean
  loadingMore?: boolean
  onLoadMore?: () => void
  onRetry?: () => void
  onNewChat: () => void
  onSelect: (id: string) => void
  onRename: (id: string, title: string) => Promise<boolean>
  onDelete: (id: string) => Promise<boolean>
  onBatchDelete: (ids: string[]) => Promise<boolean>
  onTogglePin: (id: string, pinned: boolean) => void
  onExport: (id: string, format: "markdown" | "json") => void
  onCollapse?: () => void
  /** 紧凑档抽屉关闭按钮（<1280px 时显示）。 */
  onCloseDrawer?: () => void
  searchRef?: Ref<HTMLInputElement>
  /** 侧栏底部的返回入口；后续 Agent 设置 / 用户记忆也落在这一区。 */
  onBack: () => void
}) {
  const [selectMode, setSelectMode] = useState(false)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState("")
  const [renameState, setRenameState] = useState<"editing" | "saving" | "error">("editing")
  const renameBusy = useRef(false)
  const renameOriginalRef = useRef("")
  const [menuId, setMenuId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AgentSessionVO | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const [deleteError, setDeleteError] = useState("")
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchPending, setBatchPending] = useState(false)
  const [batchError, setBatchError] = useState("")
  const [query, setQuery] = useState("")
  const lastDeleteTarget = useLastNonNull(deleteTarget)

  // 只按会话标题与最后一条消息过滤；搜索不改变置顶与时间分组。
  const visibleSessions = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return sessions
    return sessions.filter(
      (session) =>
        session.title.toLowerCase().includes(needle) ||
        (session.lastMessage ?? "").toLowerCase().includes(needle),
    )
  }, [sessions, query])

  // 分组含逐条 new Date()，勾选过滤是全表遍历；两者只依赖 sessions / checked，
  // 不该跟着流式 token 每片重算。
  const { pinned, groups } = useMemo(
    () => groupSessions(visibleSessions),
    [visibleSessions],
  )
  // 只把当前列表里真实存在的勾选项交给删除接口——刷新后消失的 id 不再冒充。
  const selectedIds = useMemo(
    () => sessions.filter((s) => checked.has(s.sessionId)).map((s) => s.sessionId),
    [sessions, checked],
  )

  function toggleCheck(id: string) {
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function exitSelectMode() {
    setSelectMode(false)
    setChecked(new Set())
  }

  function startRename(s: AgentSessionVO) {
    setMenuId(null)
    setEditingId(s.sessionId)
    setDraftTitle(s.title || "")
    setRenameState("editing")
    // 记住原题：菜单关闭时 Base UI 会把焦点还给触发钮，刚挂载的输入框会被
    // 顺带 blur——没有改动就提交会直接把编辑框合上，用户根本看不到输入态。
    renameOriginalRef.current = s.title || ""
  }

  function cancelRename() {
    if (renameBusy.current) return
    setEditingId(null)
    setRenameState("editing")
  }

  async function submitRename() {
    if (!editingId || renameBusy.current) return
    const title = draftTitle.trim()
    if (!title) {
      // 空标题没有可提交的内容：保持原样退出，不静默改成空串。
      setEditingId(null)
      setRenameState("editing")
      return
    }

    renameBusy.current = true
    setRenameState("saving")
    try {
      const ok = await onRename(editingId, title)
      if (ok) {
        setEditingId(null)
        setRenameState("editing")
      } else {
        // 失败不把用户输入吞掉：输入框留在原地，草稿可供重试。
        setRenameState("error")
      }
    } finally {
      renameBusy.current = false
    }
  }

  function requestDelete(s: AgentSessionVO) {
    setMenuId(null)
    setDeleteError("")
    setDeleteTarget(s)
  }

  async function confirmDelete() {
    if (!deleteTarget || deletePending) return
    setDeletePending(true)
    setDeleteError("")
    const target = deleteTarget
    try {
      const ok = await onDelete(target.sessionId)
      if (ok) {
        setDeleteTarget(null)
      } else {
        setDeleteError("删除失败，会话仍然保留。")
      }
    } finally {
      setDeletePending(false)
    }
  }

  async function confirmBatchDelete() {
    if (batchPending || selectedIds.length === 0) return
    setBatchPending(true)
    setBatchError("")
    try {
      const ok = await onBatchDelete(selectedIds)
      if (ok) {
        // 只有服务端确认成功后才清理选择。
        setBatchOpen(false)
        setSelectMode(false)
        setChecked(new Set())
      } else {
        setBatchError("删除失败，选中的会话仍然保留。")
      }
    } finally {
      setBatchPending(false)
    }
  }

  function renderMenu(s: AgentSessionVO) {
    const title = s.title || "新对话"
    return (
      <Menu
        label={`会话操作：${title}`}
        popupClassName="agent-session__menu"
        positionerClassName="agent-session__positioner"
        align="end"
        sideOffset={6}
        open={menuId === s.sessionId}
        onOpenChange={(open) => setMenuId(open ? s.sessionId : null)}
        trigger={
          <button type="button" className="agent-session__menu-btn" aria-label={`会话操作：${title}`}>
            <Ellipsis aria-hidden="true" />
          </button>
        }
      >
        <MenuItem
          className="agent-session__menu-item"
          render={<button type="button" />} nativeButton
          onClick={() => startRename(s)}
        >
          <Pencil className="agent-session__menu-icon" aria-hidden="true" />
          重命名
        </MenuItem>
        <MenuItem
          className="agent-session__menu-item"
          render={<button type="button" />} nativeButton
          onClick={() => {
            setMenuId(null)
            onTogglePin(s.sessionId, !s.isPinned)
          }}
        >
          {s.isPinned ? (
            <PinOff className="agent-session__menu-icon" aria-hidden="true" />
          ) : (
            <Pin className="agent-session__menu-icon" aria-hidden="true" />
          )}
          {s.isPinned ? "取消置顶" : "置顶"}
        </MenuItem>
        <MenuSeparator className="agent-session__menu-sep" />
        <MenuItem
          className="agent-session__menu-item"
          render={<button type="button" />} nativeButton
          onClick={() => {
            setMenuId(null)
            onExport(s.sessionId, "markdown")
          }}
        >
          <Download className="agent-session__menu-icon" aria-hidden="true" />
          导出 Markdown
        </MenuItem>
        <MenuItem
          className="agent-session__menu-item"
          render={<button type="button" />} nativeButton
          onClick={() => {
            setMenuId(null)
            onExport(s.sessionId, "json")
          }}
        >
          <Download className="agent-session__menu-icon" aria-hidden="true" />
          导出 JSON
        </MenuItem>
        <MenuSeparator className="agent-session__menu-sep" />
        <MenuItem
          className="agent-session__menu-item is-destructive"
          render={<button type="button" />} nativeButton
          onClick={() => requestDelete(s)}
        >
          <Trash2 className="agent-session__menu-icon" aria-hidden="true" />
          删除
        </MenuItem>
      </Menu>
    )
  }

  function renderRow(s: AgentSessionVO) {
    const isActive = s.sessionId === activeId
    const title = s.title || "新对话"

    return (
      <li key={s.sessionId} className={`agent-session${isActive ? " is-active" : ""}`}>
        {selectMode ? (
          <label className="agent-session__checkline">
            <input
              type="checkbox"
              checked={checked.has(s.sessionId)}
              onChange={() => toggleCheck(s.sessionId)}
            />
            <span className="agent-session__checktext">
              <span className="agent-session__title">{title}</span>
              <span className="agent-session__meta num">{formatSessionStamp(s.updatedTime)}</span>
            </span>
          </label>
        ) : editingId === s.sessionId ? (
          <div className="agent-session__renamebox">
            <input
              className="agent-session__rename"
              value={draftTitle}
              autoFocus
              disabled={renameState === "saving"}
              aria-label="会话标题"
              aria-invalid={renameState === "error"}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={(e) => {
                // 保存中 / 已失败时不因失焦重复提交：失败后输入框留在原地等重试。
                if (renameState !== "editing") return
                // 焦点被抢走（菜单关闭归还焦点）而标题没改：直接退出，不空提交。
                const changed = draftTitle.trim() !== renameOriginalRef.current
                if (!changed && !e.currentTarget.matches(":focus")) {
                  // 失焦且无改动 → 关闭编辑框
                  setEditingId(null)
                  setRenameState("editing")
                  return
                }
                if (changed) void submitRename()
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
                  e.preventDefault()
                  void submitRename()
                }
                if (e.key === "Escape") {
                  e.preventDefault()
                  cancelRename()
                }
              }}
            />
            {renameState === "error" ? (
              <span className="agent-session__rename-error" role="alert">
                重命名失败，草稿已保留 · 回车重试
              </span>
            ) : null}
            {renameState === "saving" ? (
              <span className="agent-session__rename-state num" aria-live="polite">
                保存中…
              </span>
            ) : null}
          </div>
        ) : (
          <>
            <button
              type="button"
              className="agent-session__main"
              aria-current={isActive ? "true" : undefined}
              onClick={() => onSelect(s.sessionId)}
            >
              <span className="agent-session__row">
                <span className="agent-session__title">{title}</span>
                {s.isPinned ? (
                  <span className="agent-session__pin" title="已置顶">
                    <Pin aria-hidden="true" />
                    <span className="sr-only">已置顶</span>
                  </span>
                ) : null}
              </span>
              <span className="agent-session__meta num">{formatSessionStamp(s.updatedTime)}</span>
            </button>
            {renderMenu(s)}
          </>
        )}
      </li>
    )
  }

  return (
    <aside className="agent-sessions">
      <div className="agent-sessions__head">
        <div className="agent-sessions__brand">
          <span className="agent-sessions__brandname">会话</span>
          {onCollapse ? (
            <button
              type="button"
              className="agent-sessions__collapse"
              onClick={onCollapse}
              aria-label="收起会话栏"
              title="收起会话栏"
            >
              <ChevronLeft size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : onCloseDrawer ? (
            <button
              type="button"
              className="agent-sessions__collapse"
              onClick={onCloseDrawer}
              aria-label="关闭会话列表"
              title="关闭会话列表"
            >
              <X size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {selectMode ? (
          <div className="agent-sessions__actions agent-sessions__actions--select">
            <span className="agent-sessions__count num" aria-live="polite">
              已选 {selectedIds.length}
            </span>
            <button
              type="button"
              className="agent-sessions__danger"
              disabled={selectedIds.length === 0 || batchPending}
              onClick={() => {
                setBatchError("")
                setBatchOpen(true)
              }}
            >
              <Trash2 aria-hidden="true" />
              删除
            </button>
            <button type="button" className="agent-sessions__select" onClick={exitSelectMode}>
              取消
            </button>
          </div>
        ) : (
          <div className="agent-sessions__actions">
            <button
              type="button"
              className="agent-sessions__newchat"
              onClick={onNewChat}
              disabled={busy}
            >
              <Plus size={14} strokeWidth={2.5} aria-hidden="true" />
              <span>新对话</span>
            </button>
            <button
              type="button"
              className="agent-sessions__select"
              onClick={() => setSelectMode(true)}
            >
              <ListChecks size={14} strokeWidth={2} aria-hidden="true" />
              <span>选择</span>
            </button>
          </div>
        )}
      </div>

      <div className="agent-sessions__search">
        <SearchField
          ref={searchRef}
          value={query}
          onValueChange={setQuery}
          placeholder="搜索会话"
          aria-label="搜索会话"
        />
        <span className="agent-sessions__kbd num" aria-hidden="true">
          {IS_MAC ? "⌘K" : "Ctrl K"}
        </span>
      </div>

      <div className="agent-sessions__body">
        {sessions.length === 0 && loading && (
          <div className="agent-sessions__empty">
            <p className="num">加载中…</p>
          </div>
        )}
        {sessions.length === 0 && !loading && error && (
          <div className="agent-sessions__empty agent-sessions__empty--error" role="alert">
            <p className="num">会话列表没有加载出来</p>
            <p className="agent-sessions__emptyhint">{error}</p>
            {onRetry ? (
              <button type="button" className="agent-sessions__retry" onClick={onRetry}>
                重试
              </button>
            ) : null}
          </div>
        )}
        {sessions.length === 0 && !loading && !error && (
          <div className="agent-sessions__empty">
            <p className="num">还没有对话</p>
            <p className="agent-sessions__emptyhint">
              新的提问会自动出现在这里，
              <br />
              按今天 / 昨天 / 更早归档。
            </p>
          </div>
        )}
        {sessions.length > 0 && error && (
          <div className="agent-sessions__inline-error" role="alert">
            <span>会话列表刷新失败，显示的是上一次的结果。</span>
            {onRetry ? (
              <button type="button" className="agent-sessions__retry" onClick={onRetry}>
                重试
              </button>
            ) : null}
          </div>
        )}
        {sessions.length > 0 && visibleSessions.length === 0 && (
          <div className="agent-sessions__empty">
            <p className="num">没有符合筛选条件的会话</p>
            <button type="button" className="agent-sessions__retry" onClick={() => setQuery("")}>
              清空筛选
            </button>
          </div>
        )}
        {pinned.length > 0 && (
          <section>
            <div className="agent-sessions__label num">置顶</div>
            <ul className="agent-sessions__list">{pinned.map(renderRow)}</ul>
          </section>
        )}
        {groups.map((g) => (
          <section key={g.label}>
            <div className="agent-sessions__label num">{g.label}</div>
            <ul className="agent-sessions__list">{g.sessions.map(renderRow)}</ul>
          </section>
        ))}
        {sessions.length > 0 && hasMore && onLoadMore ? (
          <div className="agent-sessions__more">
            <button
              type="button"
              className="agent-sessions__retry"
              disabled={loadingMore}
              onClick={onLoadMore}
            >
              {loadingMore ? "加载中…" : "加载更早的会话"}
            </button>
          </div>
        ) : null}
      </div>

      <div className="agent-sessions__foot">
        <button type="button" className="agent-sessions__back" onClick={onBack}>
          <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />
          返回首页
        </button>
      </div>

      <Dialog
        open={deleteTarget !== null}
        title="删除会话"
        onClose={() => {
          if (!deletePending) setDeleteTarget(null)
        }}
        className="agent-confirm"
      >
        <h2 className="agent-confirm__title">删除这个会话？</h2>
        <p className="agent-confirm__body">
          「{lastDeleteTarget?.title || "新对话"}」将从会话列表中移除，对话内容无法恢复。
        </p>
        {deleteError ? (
          <p className="agent-confirm__error" role="alert">
            {deleteError}
          </p>
        ) : null}
        <div className="agent-confirm__actions">
          <button
            type="button"
            className="agent-confirm__cancel"
            disabled={deletePending}
            onClick={() => setDeleteTarget(null)}
          >
            取消
          </button>
          <button
            type="button"
            className="agent-confirm__danger"
            disabled={deletePending}
            onClick={() => void confirmDelete()}
          >
            {deletePending ? "删除中…" : "删除"}
          </button>
        </div>
      </Dialog>

      <Dialog
        open={batchOpen}
        title="批量删除会话"
        onClose={() => {
          if (!batchPending) setBatchOpen(false)
        }}
        className="agent-confirm"
      >
        <h2 className="agent-confirm__title">删除选中的 {selectedIds.length} 个会话？</h2>
        <p className="agent-confirm__body">
          只删除当前勾选的会话，未选中的会话不受影响。对话内容无法恢复。
        </p>
        {batchError ? (
          <p className="agent-confirm__error" role="alert">
            {batchError}
          </p>
        ) : null}
        <div className="agent-confirm__actions">
          <button
            type="button"
            className="agent-confirm__cancel"
            disabled={batchPending}
            onClick={() => setBatchOpen(false)}
          >
            取消
          </button>
          <button
            type="button"
            className="agent-confirm__danger"
            disabled={batchPending || selectedIds.length === 0}
            onClick={() => void confirmBatchDelete()}
          >
            {batchPending ? "删除中…" : `删除 ${selectedIds.length}`}
          </button>
        </div>
      </Dialog>
    </aside>
  )
})
