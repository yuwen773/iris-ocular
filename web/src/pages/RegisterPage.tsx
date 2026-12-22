import { useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { Button, Input } from "glisse"
import { Eye, EyeOff, Lock, User } from "lucide-react"
import { IrisFormAlert } from "@/components/system/IrisFormAlert"
import { useFormSubmit } from "@/components/system/useFormSubmit"
import { authFormMessage } from "@/lib/authForm"
import { useAuthDraft } from "@/lib/authDraft"
import { register } from "@/lib/api"
import { useSession } from "@/lib/session"
import { safeRedirect } from "@/lib/redirect"
import { faultFromError, validationFault, type Fault } from "@/lib/faults"

export function RegisterPage() {
  const { signIn } = useSession()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const redirect = safeRedirect(params.get("redirect"))
  // 账号和密码与登录表单共用草稿：切形态不丢输入。
  const { account, password, setAccount, setPassword } = useAuthDraft()

  const [showPassword, setShowPassword] = useState(false)
  const [fault, setFault] = useState<Fault | null>(null)
  const [field, setField] = useState<"account" | "password" | null>(null)
  const [pending, setPending] = useState(false)

  const submit = useFormSubmit(async () => {
    if (account.trim().length < 4) {
      setFault(validationFault("账号至少 4 位"))
      setField("account")
      requestAnimationFrame(() => document.getElementById("account")?.focus())
      return
    }
    if (password.length < 8) {
      setFault(validationFault("密码至少 8 位"))
      setField("password")
      requestAnimationFrame(() => document.getElementById("password")?.focus())
      return
    }

    setPending(true)
    setFault(null)
    setField(null)
    try {
      // 后端要求 checkPassword 与密码一致；「再输一遍」有显示密码的眼睛兜底，
      // 核对这件事系统自己做，不让用户多打一遍。
      await register({
        userAccount: account.trim(),
        userPassword: password,
        checkPassword: password,
      })
      // 账号已经建好，手里这对凭据就是刚提交的：直接登录，不再把用户送回去重打。
      try {
        await signIn(account.trim(), password)
        navigate(redirect, { replace: true })
      } catch {
        // 自动登录没成（多半是网络抖了一下）：回登录页，账号还在草稿里。
        navigate(`/login?redirect=${encodeURIComponent(redirect)}`, {
          replace: true,
          state: { created: true },
        })
      }
    } catch (cause) {
      setFault(faultFromError(cause, { intent: "register" }))
      setField(null)
    } finally {
      setPending(false)
    }
  })

  const message = fault ? authFormMessage(fault, "register") : null

  function onFieldChange(
    name: "account" | "password",
    value: string,
    setter: (value: string) => void,
  ) {
    setter(value)
    if (field === name && fault?.kind === "validation") {
      setFault(null)
      setField(null)
    }
  }

  return (
    <>
      <h2 className="sr-only">注册</h2>

      <form className="form auth-form" onSubmit={submit} noValidate>
        {message && !field ? (
          <IrisFormAlert
            severity={message.tone}
            title={message.title}
            detail={message.detail}
          />
        ) : null}

        <div className="field" data-fault={field === "account" ? fault?.severity : undefined}>
          <label className="field__label" htmlFor="account">
            账号
          </label>
          <Input
            id="account"
            className="auth-input"
            icon={<User size={16} />}
            value={account}
            onValueChange={(value) => onFieldChange("account", value, setAccount)}
            autoComplete="username"
            placeholder="至少 4 位"
            aria-invalid={field === "account" || undefined}
            aria-describedby={field === "account" ? "account-error" : undefined}
            size="lg"
          />
          {field === "account" && message ? (
            <IrisFormAlert id="account-error" severity={message.tone} title={message.title} field />
          ) : null}
        </div>

        <div className="field" data-fault={field === "password" ? fault?.severity : undefined}>
          <label className="field__label" htmlFor="password">
            密码
          </label>
          <Input
            id="password"
            className="auth-input"
            icon={<Lock size={16} />}
            type={showPassword ? "text" : "password"}
            value={password}
            onValueChange={(value) => onFieldChange("password", value, setPassword)}
            trailing={
              <button
                type="button"
                className="auth-eye"
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((current) => !current)}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            }
            autoComplete="new-password"
            placeholder="至少 8 位"
            aria-invalid={field === "password" || undefined}
            aria-describedby={field === "password" ? "password-error" : undefined}
            size="lg"
          />
          {field === "password" && message ? (
            <IrisFormAlert id="password-error" severity={message.tone} title={message.title} field />
          ) : null}
        </div>

        <Button
          className="auth-submit"
          type="submit"
          variant="filled"
          size="lg"
          loading={pending}
          disabled={pending}
        >
          {pending ? "正在创建…" : "创建账号"}
        </Button>
      </form>
    </>
  )
}
