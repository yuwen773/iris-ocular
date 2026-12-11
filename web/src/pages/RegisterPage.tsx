import { useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { Button, Input } from "glisse"
import { Eye, EyeOff, Lock, User } from "lucide-react"
import { IrisFormAlert } from "@/components/system/IrisFormAlert"
import { useFormSubmit } from "@/components/system/useFormSubmit"
import { authFormMessage } from "@/lib/authForm"
import { register } from "@/lib/api"
import { safeRedirect } from "@/lib/redirect"
import { faultFromError, validationFault, type Fault } from "@/lib/faults"

export function RegisterPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const redirect = safeRedirect(params.get("redirect"))

  const [account, setAccount] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [fault, setFault] = useState<Fault | null>(null)
  const [field, setField] = useState<"account" | "password" | "confirm" | null>(null)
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
    if (password !== confirm) {
      setFault(validationFault("两次输入的密码不一致"))
      setField("confirm")
      requestAnimationFrame(() => document.getElementById("confirm")?.focus())
      return
    }

    setPending(true)
    setFault(null)
    setField(null)
    try {
      await register({
        userAccount: account.trim(),
        userPassword: password,
        checkPassword: confirm,
      })
      navigate(`/login?redirect=${encodeURIComponent(redirect)}`, {
        replace: true,
        // 注册成功后要给出回执：登录页据此提示「账号已创建」并预填账号。
        state: { created: true, account: account.trim() },
      })
    } catch (cause) {
      setFault(faultFromError(cause, { intent: "register" }))
      setField(null)
    } finally {
      setPending(false)
    }
  })

  const message = fault ? authFormMessage(fault, "register") : null

  function onFieldChange(
    name: "account" | "password" | "confirm",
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
            placeholder="至少 4 位，字母或数字"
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

        <div className="field" data-fault={field === "confirm" ? fault?.severity : undefined}>
          <label className="field__label" htmlFor="confirm">
            确认密码
          </label>
          <Input
            id="confirm"
            className="auth-input"
            icon={<Lock size={16} />}
            type={showConfirm ? "text" : "password"}
            value={confirm}
            onValueChange={(value) => onFieldChange("confirm", value, setConfirm)}
            trailing={
              <button
                type="button"
                className="auth-eye"
                aria-label={showConfirm ? "隐藏确认密码" : "显示确认密码"}
                aria-pressed={showConfirm}
                onClick={() => setShowConfirm((current) => !current)}
              >
                {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            }
            autoComplete="new-password"
            placeholder="再输入一次"
            aria-invalid={field === "confirm" || undefined}
            aria-describedby={field === "confirm" ? "confirm-error" : undefined}
            size="lg"
          />
          {field === "confirm" && message ? (
            <IrisFormAlert id="confirm-error" severity={message.tone} title={message.title} field />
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
