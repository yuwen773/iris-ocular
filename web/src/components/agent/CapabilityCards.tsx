import { Glass } from "glisse"
import {
  ArrowRight,
  BookOpen,
  ImagePlus,
  MessageSquareText,
  type LucideIcon,
} from "lucide-react"

export type CapabilityId = "image" | "symptoms" | "knowledge"

type Capability = {
  id: CapabilityId
  eyebrow: string
  title: string
  desc: string
  action: string
  prompt: string
  icon: LucideIcon
}

const CAPABILITIES: readonly Capability[] = [
  {
    id: "image",
    eyebrow: "01 · 影像",
    title: "上传眼底影像",
    desc: "把照片、检查结果和你的问题放在一起看，先确认影像质量，再讨论可见线索。",
    action: "选择眼底照片",
    prompt: "帮我看看这张眼底照片，先说明影像质量，再解释你能看到什么。",
    icon: ImagePlus,
  },
  {
    id: "symptoms",
    eyebrow: "02 · 症状",
    title: "描述症状",
    desc: "把不适、持续时间、诱因和已经做过的检查说清楚。",
    action: "从一段真实描述开始",
    prompt: "我最近眼睛干涩、偶尔模糊，晚上看灯有光圈，需要做哪些检查？",
    icon: MessageSquareText,
  },
  {
    id: "knowledge",
    eyebrow: "03 · 知识",
    title: "了解眼病",
    desc: "查疾病、检查与报告里的名词，回答会区分事实、推断和需要面诊的部分。",
    action: "问一个眼病问题",
    prompt: "体检报告写「杯盘比偏大」是什么意思？单看这一项能诊断青光眼吗？",
    icon: BookOpen,
  },
] as const

export function capabilityPrompt(id: CapabilityId): string {
  return CAPABILITIES.find((item) => item.id === id)?.prompt ?? ""
}

/**
 * 过渡页与工作区空态共用的一套能力卡。
 *
 * <p>卡片材质来自 Glisse 的 `Glass`，按钮仍是原生 `<button>`：玻璃只负责
 * 材质与边缘，键盘、读屏和 44px 触控目标交给浏览器。`layout` 只改排布，
 * 不改任何文案或行为。
 */
export function CapabilityCards({
  onSelect,
  layout,
  label = "Iris 能做什么",
}: {
  onSelect: (id: CapabilityId) => void
  layout: "intro" | "empty"
  label?: string
}) {
  return (
    <div className={`cap-grid cap-grid--${layout}`} role="group" aria-label={label}>
      {CAPABILITIES.map((item) => {
        const Icon = item.icon
        return (
          <div className="cap-card" key={item.id}>
            <Glass
              className="cap-card__glass"
              variant="regular"
              aria-hidden="true"
            />
            <button
              type="button"
              className="cap-card__button"
              onClick={() => onSelect(item.id)}
            >
              <span className="cap-card__eyebrow">{item.eyebrow}</span>
              {item.id === "image" ? (
                <span className="cap-card__visual" aria-hidden="true">
                  <span className="cap-card__visual-label">示意影像</span>
                </span>
              ) : null}
              <span className="cap-card__icon" aria-hidden="true">
                <Icon size={21} strokeWidth={1.7} />
              </span>
              <span className="cap-card__title">{item.title}</span>
              <span className="cap-card__desc">{item.desc}</span>
              {item.id === "image" ? (
                <span className="cap-card__points">
                  <span>影像质量</span>
                  <span>可见线索</span>
                  <span>复核建议</span>
                </span>
              ) : null}
              <span className="cap-card__action">
                <span>{item.action}</span>
                <ArrowRight size={14} strokeWidth={2.2} aria-hidden="true" />
              </span>
            </button>
          </div>
        )
      })}
    </div>
  )
}
