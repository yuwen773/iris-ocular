import { createContext, useContext, useMemo, useState, type ReactNode } from "react"

/**
 * 登录与注册共用的输入草稿。
 *
 * <p>两个表单是同一张卡的两种形态：用户切过去只是想看一眼另一种形态要填什么，
 * 回来时账号和密码不该清空。草稿只存在内存里，认证页卸载即消失，不写进 storage。
 */
type AuthDraft = {
  account: string
  password: string
  setAccount: (value: string) => void
  setPassword: (value: string) => void
}

const AuthDraftContext = createContext<AuthDraft | null>(null)

export function AuthDraftProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState("")
  const [password, setPassword] = useState("")
  const value = useMemo(
    () => ({ account, password, setAccount, setPassword }),
    [account, password],
  )
  return <AuthDraftContext.Provider value={value}>{children}</AuthDraftContext.Provider>
}

/**
 * 读草稿。没有 Provider 时（单页测试、单独挂载）退回组件自己的 state：
 * hook 的调用顺序不变，只是这份草稿不跨表单共享。
 */
export function useAuthDraft(): AuthDraft {
  const shared = useContext(AuthDraftContext)
  const [account, setAccount] = useState("")
  const [password, setPassword] = useState("")
  return shared ?? { account, password, setAccount, setPassword }
}
