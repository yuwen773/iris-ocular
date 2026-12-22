import { Button, Text, View } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { useState } from 'react'
import { Disclaimer } from '@/components/Feedback'
import { isAutoLoginSuspended, logout, resumeLogin, type LoginUser } from '@/lib/auth'
import { fetchCurrentUser } from '@/lib/api'
import { openPrivacyContract } from '@/lib/privacy'
import { ApiError } from '@/lib/raw'
import './index.scss'

export default function ProfilePage() {
  const [user, setUser] = useState<LoginUser | null>(null)
  const [suspended, setSuspended] = useState(false)
  const [fault, setFault] = useState('')
  // 操作进行中：按钮禁用并明示状态，避免连点把退出/登录各走两遍。
  const [loggingOut, setLoggingOut] = useState(false)
  const [loggingIn, setLoggingIn] = useState(false)

  async function load() {
    setSuspended(isAutoLoginSuspended())
    if (isAutoLoginSuspended()) {
      setUser(null)
      return
    }
    try {
      setUser(await fetchCurrentUser())
      setFault('')
    } catch (error) {
      setFault(error instanceof ApiError ? error.message : '读取账号信息失败')
    }
  }

  useDidShow(() => {
    void load()
  })

  async function handleLogout() {
    if (loggingOut) return
    setLoggingOut(true)
    try {
      await logout()
      setSuspended(true)
      setUser(null)
      setFault('')
      void Taro.showToast({ title: '已退出登录', icon: 'none' })
    } finally {
      setLoggingOut(false)
    }
  }

  async function handleResume() {
    if (loggingIn) return
    setLoggingIn(true)
    setFault('')
    try {
      await resumeLogin()
      setSuspended(false)
      await load()
    } catch (error) {
      setFault(error instanceof ApiError ? error.message : '登录失败，请重试')
    } finally {
      setLoggingIn(false)
    }
  }

  return (
    <View className="mp-page">
      <View className="mp-card">
        {suspended ? (
          <>
            <Text className="mp-title">已退出登录</Text>
            <Text className="mp-subtitle">重新登录会回到同一个微信账号，历史记录不会丢失。</Text>
            {fault ? (
              <View className="mp-fault" style={{ marginTop: '24rpx' }}>
                {fault}
              </View>
            ) : null}
            <Button
              className="mp-btn"
              style={{ marginTop: '24rpx' }}
              disabled={loggingIn}
              onClick={handleResume}
            >
              {loggingIn ? '正在登录…' : '重新登录'}
            </Button>
          </>
        ) : user ? (
          <>
            <Text className="mp-label">当前账号</Text>
            <View className="profile-name">{user.userName || '微信用户'}</View>
          </>
        ) : (
          <Text className="mp-note">{fault || '正在读取账号信息…'}</Text>
        )}
      </View>

      <View className="mp-card">
        <View className="mp-stack">
          <Button className="mp-btn mp-btn--ghost" onClick={openPrivacyContract}>
            查看《小程序用户隐私保护指引》
          </Button>
          {!suspended ? (
            <>
              <Button className="mp-btn mp-btn--danger" disabled={loggingOut} onClick={handleLogout}>
                {loggingOut ? '正在退出…' : '退出登录'}
              </Button>
              <Text className="mp-note">
                退出只影响本次小程序运行；再次打开会重新以当前微信身份登录。
              </Text>
            </>
          ) : null}
        </View>
      </View>

      <View className="mp-card">
        <Text className="mp-label">关于</Text>
        <View className="mp-stack" style={{ marginTop: '12rpx' }}>
          <Text className="mp-note">Iris 眼底影像判读 · 患者端 0.1.0（体验版）</Text>
          <Text className="mp-note">
            判读与咨询内容由 AI 生成，用于健康参考，不构成医学诊断，也不能替代眼科医生的面诊。
          </Text>
        </View>
      </View>

      <Disclaimer />
    </View>
  )
}
