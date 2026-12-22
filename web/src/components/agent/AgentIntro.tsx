import type { ReactNode } from "react"
import { Button } from "glisse"
import { ArrowLeft, ShieldCheck, Sparkles } from "lucide-react"

import { UPLOAD_LIMIT_MB } from "@/lib/uploadLimits"
import { CapabilityCards, type CapabilityId } from "./CapabilityCards"

/**
 * Agent 首次进入的过渡页。
 *
 * <p>不是第二个路由：用户发出第一句后原地切到工作区，返回也在本页完成。
 * 这里不出现主题、账号或通知——进入 Agent 后只保留「返回」和输入区。
 */
export function AgentIntro({
  composer,
  onBack,
  onSelectCapability,
  leaving = false,
}: {
  composer: ReactNode
  onBack: () => void
  onSelectCapability: (id: CapabilityId) => void
  /** 首句已发出，页面正在让位给工作区。 */
  leaving?: boolean
}) {
  return (
    <div className={`agent-entry${leaving ? " is-leaving" : ""}`}>
      <div className="agent-entry__ambient" aria-hidden="true" />

      <header className="agent-entry__top">
        <Button
          size="lg"
          className="agent-entry__back"
          icon={<ArrowLeft size={17} strokeWidth={2} aria-hidden="true" />}
          onClick={onBack}
        >
          返回
        </Button>
      </header>

      <div className="agent-entry__scroll">
        <main id="main-content" tabIndex={-1} className="agent-entry__main">
          <section className="agent-entry__hero" aria-labelledby="agent-entry-title">
            <div className="agent-entry__mark" aria-hidden="true">
              <img
                className="agent-entry__mark-img agent-entry__mark-img--light"
                src="/brand/iris-optical-light-96.png"
                srcSet="/brand/iris-optical-light-96.png 96w, /brand/iris-optical-light-192.png 192w"
                sizes="52px"
                alt=""
                width={52}
                height={52}
              />
              <img
                className="agent-entry__mark-img agent-entry__mark-img--dark"
                src="/brand/iris-optical-dark-96.png"
                srcSet="/brand/iris-optical-dark-96.png 96w, /brand/iris-optical-dark-192.png 192w"
                sizes="52px"
                alt=""
                width={52}
                height={52}
              />
            </div>

            <p className="agent-entry__eyebrow">
              <Sparkles size={13} strokeWidth={1.9} aria-hidden="true" />
              Iris Intelligence
            </p>
            <h1 id="agent-entry-title" className="agent-entry__title">
              你好，我是 Iris
            </h1>
            <p className="agent-entry__lead">
              把眼底影像、症状和检查结果放在一起看。先问清楚，再给出有出处的健康科普。
            </p>

            <div className="agent-entry__composer">{composer}</div>

            <p className="agent-entry__trust">
              <ShieldCheck size={14} strokeWidth={1.8} aria-hidden="true" />
              回答由 AI 生成，不构成诊断结论，不能替代执业医师的检查与判断。
            </p>
          </section>

          <section className="agent-entry__section" aria-labelledby="agent-entry-capabilities">
            <div className="agent-entry__sectionhead">
              <p className="agent-entry__kicker">从这里开始</p>
              <h2 id="agent-entry-capabilities" className="agent-entry__heading">
                三件事，一条真实问题就够了
              </h2>
            </div>
            <CapabilityCards layout="intro" onSelect={onSelectCapability} />
          </section>

          <section className="agent-entry__section" aria-labelledby="agent-entry-sample">
            <div className="agent-entry__sectionhead">
              <p className="agent-entry__kicker">示意问答</p>
              <h2 id="agent-entry-sample" className="agent-entry__heading">
                它会把「不知道」留在该留的地方
              </h2>
            </div>

            <div className="agent-sample" role="group" aria-label="示意问答，非真实患者">
              <span className="agent-sample__badge">示意 · 非真实患者</span>
              <div className="agent-sample__turn is-user">
                <span className="agent-sample__who">你</span>
                <p>体检报告写「杯盘比偏大」，是什么意思？单看这一项能诊断青光眼吗？</p>
              </div>
              <div className="agent-sample__turn is-iris">
                <span className="agent-sample__who">Iris</span>
                <p>
                  杯盘比是眼底视盘结构的描述，需要结合眼压、视野、OCT 等检查由眼科医生判断。
                  单看这一项不能诊断青光眼，也不能据此排除。建议带上完整报告面诊。
                </p>
              </div>
            </div>
          </section>

          <p className="agent-entry__note">
            支持 JPG / PNG，单张不超过 {UPLOAD_LIMIT_MB} MB；图片只在发送时才上传。
            你的对话会按账号保存在会话记录里，可随时导出或删除。
          </p>
        </main>
      </div>
    </div>
  )
}
