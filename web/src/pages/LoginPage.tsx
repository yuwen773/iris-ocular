import { useRef, useState } from "react"
import { useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { Button, Checkbox, Input } from "glisse"
import { ArrowRight, Eye, EyeOff, Lock, User } from "lucide-react"
import { IrisFormAlert } from "@/components/system/IrisFormAlert"
import { useFormSubmit } from "@/components/system/useFormSubmit"
import { authFormMessage } from "@/lib/authForm"
import { useSession } from "@/lib/session"
import { safeRedirect } from "@/lib/redirect"
import { faultFromError, validationFault, type Fault } from "@/lib/faults"

export function LoginPage() {
  const { signIn } = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const redirect = safeRedirect(params.get("redirect"))

  // 注册页回执：成功创建后跳到这里，带着账号与本页提示。
  const receipt = location.state as { created?: boolean; account?: string } | null

  const [account, setAccount] = useState(receipt?.created ? (receipt.account ?? "") : "")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [fault, setFault] = useState<Fault | null>(null)
  const [field, setField] = useState<"account" | "password" | null>(null)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState(
    receipt?.created ? "请用刚才的账号登录。" : null,
  )
  const formRef = useRef<HTMLFormElement>(null)

  const submit = useFormSubmit(async () => {
    if (!account.trim()) {
      setFault(validationFault("请填写账号"))
      setField("account")
      requestAnimationFrame(() => document.getElementById("account")?.focus())
      return
    }
    if (!password) {
      setFault(validationFault("请填写密码"))
      setField("password")
      requestAnimationFrame(() => document.getElementById("password")?.focus())
      return
    }

    setPending(true)
    setFault(null)
    setField(null)
    setNotice(null)
    try {
      await signIn(account.trim(), password)
      navigate(redirect, { replace: true })
    } catch (cause) {
      setFault(faultFromError(cause, { intent: "login" }))
      setField(null)
    } finally {
      setPending(false)
    }
  })

  function onRetry() {
    setFault(null)
    setField(null)
    formRef.current?.requestSubmit()
  }

  const message = fault ? authFormMessage(fault, "login") : null

  return (
    <>
      <h2 className="sr-only">登录</h2>

      <form className="form auth-form" ref={formRef} onSubmit={submit} noValidate>
        {notice && !message ? (
          <IrisFormAlert severity="info" title="账号已创建" detail={notice} />
        ) : null}

        {message && !field ? (
          <IrisFormAlert
            severity={message.tone}
            title={message.title}
            detail={message.detail}
            action={
              message.retryable ? (
                <button className="iris-form-alert__retry" type="button" onClick={onRetry}>
                  再试一次
                </button>
              ) : undefined
            }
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
            onValueChange={(value) => {
              setAccount(value)
              if (field === "account" && fault?.kind === "validation") {
                setFault(null)
                setField(null)
              }
            }}
            autoComplete="username"
            placeholder="请输入账号"
            aria-invalid={field === "account" || undefined}
            aria-describedby={field === "account" ? "account-error" : undefined}
            size="lg"
          />
          {field === "account" && message ? (
            <IrisFormAlert
              id="account-error"
              severity={message.tone}
              title={message.title}
              field
            />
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
            onValueChange={(value) => {
              setPassword(value)
              if (field === "password" && fault?.kind === "validation") {
                setFault(null)
                setField(null)
              }
            }}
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
            autoComplete="current-password"
            placeholder="请输入密码"
            aria-invalid={field === "password" || undefined}
            aria-describedby={`password-hint${field === "password" ? " password-error" : ""}`}
            size="lg"
          />
          {field === "password" && message ? (
            <IrisFormAlert
              id="password-error"
              severity={message.tone}
              title={message.title}
              field
            />
          ) : null}
        </div>

        <div className="auth-remember">
          <label className="auth-remember__label">
            <Checkbox disabled aria-describedby="remember-note" />
            <span>记住我</span>
            <span className="sr-only" id="remember-note">
              暂未开放，登录有效期由服务端统一控制
            </span>
          </label>
          <p className="field__hint auth-remember__note" id="password-hint">
            忘记密码？请联系管理员重置。
          </p>
        </div>

        <Button
          className="auth-submit"
          type="submit"
          variant="filled"
          size="lg"
          loading={pending}
          disabled={pending}
          aria-label={pending ? "正在验证" : "登录"}
        >
          {pending ? (
            "正在验证…"
          ) : (
            <>
              登录 Iris
              <ArrowRight size={18} aria-hidden="true" />
            </>
          )}
        </Button>
      </form>
    </>
  )
}
