/**
 * 欢迎屏：空会话时的工作区入口。
 *
 * 不用神经网络连线/节点做主视觉：后端没有多 Agent 拓扑，画出来就是虚构
 * 执行结构。这里用全站同一个光学虹膜标 + 三条真实入口（添图、描述症状、
 * 查疾病知识），每条都绑定真实输入框或真实发送动作。
 *
 * 「上传眼底图像」不发送一句空话：它直接打开输入区的选图对话框，
 * 并把引导句预填进输入框（不替用户发送），用户先拿到附件与一句话草稿，
 * 再决定发什么。
 */
import { UPLOAD_LIMIT_MB } from "@/lib/uploadLimits"
import { CapabilityCards, capabilityPrompt, type CapabilityId } from "./CapabilityCards"

export function WelcomeScreen({
  onSend,
  onPrefill,
  onPickImage,
}: {
  onSend: (text: string) => void
  /** 点「描述症状 / 查疾病知识」：把引导句预填进输入框，让用户改完再发，不直接写进历史记录。 */
  onPrefill?: (prefill: string) => void
  /** 点「上传眼底图像」：打开选图对话框，并把引导句预填进输入框（不替用户发送）。 */
  onPickImage: (prefill: string) => void
}) {
  return (
    <div className="welcome">
      {/* 全站同一个 Optical Iris 标：两版一起挂，靠 html.dark 换。 */}
      <div className="welcome__mark" aria-hidden="true">
        <img
          className="welcome__mark-img welcome__mark-img--light"
          src="/brand/iris-optical-light-96.png"
          srcSet="/brand/iris-optical-light-96.png 96w, /brand/iris-optical-light-192.png 192w"
          sizes="44px"
          alt=""
          width={44}
          height={44}
        />
        <img
          className="welcome__mark-img welcome__mark-img--dark"
          src="/brand/iris-optical-dark-96.png"
          srcSet="/brand/iris-optical-dark-96.png 96w, /brand/iris-optical-dark-192.png 192w"
          sizes="44px"
          alt=""
          width={44}
          height={44}
        />
      </div>

      <p className="welcome__eyebrow">Iris Intelligence</p>
      <h2 className="welcome__title">你好，我是 Iris</h2>
      <p className="welcome__desc">
        上传眼底照片，或直接描述你的眼部不适与检查结果，我会帮你一起解读。
      </p>

      <CapabilityCards
        layout="empty"
        onSelect={(id: CapabilityId) => {
          const prompt = capabilityPrompt(id)
          if (id === "image") onPickImage(prompt)
          else if (onPrefill) onPrefill(prompt)
          else onSend(prompt)
        }}
      />

      <p className="welcome__note">
        支持 JPG / PNG，单张不超过 {UPLOAD_LIMIT_MB} MB；图片只在发送时才上传。
        回答由 AI 生成，不构成诊断结论，不能替代执业医师的检查与判断。
      </p>
    </div>
  )
}
