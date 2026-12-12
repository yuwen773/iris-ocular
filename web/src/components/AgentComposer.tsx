import { useEffect, useRef, useState } from "react"
import type { ClipboardEvent, KeyboardEvent } from "react"
import { ArrowRight, ArrowUp, CirclePlus, ImagePlus } from "lucide-react"
import { Link, useNavigate } from "react-router-dom"
import { BRAND_BLUE_DARK, BRAND_BLUE_LIGHT } from "@/lib/brandPalette"
import { ElectricBorder } from "@/components/ElectricBorder"
import { setPendingAgentSend } from "@/lib/agentPendingSend"
import { useSession } from "@/lib/session"

/** 自适应高度上限：落地页只做引子，输入到三行左右就打住，别把边框撑高。 */
const MAX_HEIGHT = 132

/**
 * 落地页的问诊输入框：品牌蓝玻璃边缘光包着一条真输入。
 *
 * 提交不是「假演示」：文字交给 Agent 页的一次性待发送槽，跳到 /agent 后
 * 真实输入框挂载时自动取回，由用户确认后再发。附件按钮同样把人带到 Agent 页，
 * 不在落地页伪造附件芯片。
 */
export function AgentComposer({ dark }: { dark: boolean }) {
  const navigate = useNavigate()
  const { status } = useSession()
  const [text, setText] = useState("")
  const [hint, setHint] = useState("")
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [text])

  function submit() {
    const trimmed = text.trim()
    if (!trimmed) return
    setPendingAgentSend({ text: trimmed, files: [] })
    navigate("/agent")
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) return
    // Safari 可能在确认键到达前结束组字，此时用 229 识别输入法按键。
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    event.preventDefault()
    submit()
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (event.clipboardData.files.length === 0) return
    event.preventDefault()
    setHint("图片请在 Agent 页上传，文字会随草稿带过去")
  }

  return (
    <div className="composer">
      <ElectricBorder
        /* 首页是 Brand 场景：光标跟随的边框走钴蓝 / 冰蓝，
           不再用信号橙——橙色只留给临床重点态（DESIGN §3.4）。 */
        color={dark ? BRAND_BLUE_DARK : BRAND_BLUE_LIGHT}
        glowColor={dark ? BRAND_BLUE_DARK : BRAND_BLUE_LIGHT}
        theme={dark ? "dark" : "light"}
        borderRadius={22}
        thickness={1.9}
        strands={4}
        speed={0.9}
        chaos={0.36}
        spread={0.32}
        glow={0.72}
        intensity={dark ? 1 : 0.92}
        flicker={0.4}
        arcs={dark ? 1 : 0}
        cursorRadius={170}
        className="composer__border"
      >
        <div className="composer__box">
          <div className="composer__head">
            <span className="composer__eyebrow">ASK · 诊断 Agent</span>
            <span className="composer__state num">
              {status === "authed" ? "已登录 · 草稿跟随" : "未登录 · 发送时引导登录"}
            </span>
          </div>

          <textarea
            ref={textareaRef}
            className="composer__textarea"
            rows={2}
            value={text}
            placeholder="描述症状，或上传一张眼底照片…"
            aria-label="向诊断 Agent 提问"
            onChange={(event) => {
              setText(event.target.value)
              setHint("")
            }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
          />

          <div className="composer__row">
            <button
              type="button"
              className="composer__icon"
              aria-label="添加图片"
              title="在 Agent 页上传图片"
              onClick={() => {
                // 已经打好的字先放进待发送槽，别让一次附件跳转把它吃掉
                if (text.trim()) setPendingAgentSend({ text: text.trim(), files: [] })
                navigate("/agent")
              }}
            >
              <ImagePlus size={19} strokeWidth={1.8} aria-hidden="true" />
            </button>

            <span className="composer__mode num">
              <CirclePlus size={13} strokeWidth={2} aria-hidden="true" />
              影像与知识库检索
            </span>

            <span className="composer__spacer" />

            <button
              type="button"
              className="composer__send"
              aria-label="发送"
              disabled={text.trim().length === 0}
              onClick={submit}
            >
              <ArrowUp size={17} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>
      </ElectricBorder>

      <div className="composer__foot">
        <p className="composer__hint num">
          {hint || "ENTER 发送 · SHIFT+ENTER 换行"}
        </p>
        <p className="small composer__note">
          Agent 不确诊、不开处方；涉及用药与手术，一律建议到眼科门诊。发送后进入
          Agent 页，由你的账号发起真实会话。
        </p>
        <Link
          to="/agent"
          className="link composer__cta"
          data-cursor
          data-cursor-label="诊断 Agent"
        >
          {status === "authed" ? "进入完整诊断 Agent" : "登录后体验诊断 Agent"}
          <ArrowRight className="link__mark" size={14} strokeWidth={2} aria-hidden="true" />
        </Link>
      </div>
    </div>
  )
}

export default AgentComposer
