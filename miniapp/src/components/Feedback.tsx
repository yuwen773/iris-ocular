import { useState } from 'react'
import { Button, Text, View } from '@tarojs/components'
import { resumeLogin } from '@/lib/auth'

/**
 * 免责声明条。文案与 web/ 保持同一口径：AI 结果不是诊断。
 */
export const AI_DISCLAIMER =
  '本结果由 AI 模型生成，仅用于辅助参考，不构成医学诊断。如有视力变化或眼部不适，请前往正规医疗机构就诊。'

export function Disclaimer({ text }: { text?: string | null }) {
  return <View className="mp-disclaimer">{text || AI_DISCLAIMER}</View>
}

export function EmptyState({ text }: { text: string }) {
  return (
    <View className="mp-empty">
      <Text>{text}</Text>
    </View>
  )
}

export function ErrorState({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <View className="mp-stack">
      <View className="mp-fault">{text}</View>
      {onRetry ? (
        <Button className="mp-btn mp-btn--ghost" onClick={onRetry}>
          重试
        </Button>
      ) : null}
    </View>
  )
}

export function LoadingState({ text = '加载中…' }: { text?: string }) {
  return (
    <View className="mp-empty">
      <Text>{text}</Text>
    </View>
  )
}

/** 未登录态的唯一说法：每页同一句、同一个「重新登录」出口（见 finding 7）。 */
export const LOGIN_REQUIRED_TEXT = '登录状态已失效，重新登录后即可继续。'

/**
 * 未登录态：共享文案 + 「重新登录」按钮。
 *
 * <p>登录成功后回调 `onRetry`（调用方把刚才失败的操作重走一遍）。「重试」在这种
 * 状态下必然失败，所以这里不给「重试」，只给真正能解决问题的「重新登录」。
 */
export function LoginRequiredState({ onRetry }: { onRetry?: () => void }) {
  const [busy, setBusy] = useState(false)

  async function relogin() {
    if (busy) return
    setBusy(true)
    try {
      await resumeLogin()
      onRetry?.()
    } catch {
      // 登录没成：留在这个状态，按钮恢复可点，不假装已经好了。
    } finally {
      setBusy(false)
    }
  }

  return (
    <View className="mp-stack">
      <View className="mp-fault">{LOGIN_REQUIRED_TEXT}</View>
      <Button className="mp-btn" disabled={busy} onClick={() => void relogin()}>
        {busy ? '正在登录…' : '重新登录'}
      </Button>
    </View>
  )
}
