import { Dialog } from "@base-ui/react/dialog"
import { useLayoutEffect, useRef, useState } from "react"
import { ShieldCheck, X } from "lucide-react"
import { Link, useNavigate } from "react-router-dom"
import { useSession } from "@/lib/session"
import { visibleNavLinks } from "./shell/navLinks"

export function MobileNav() {
  const { user, status, signOut } = useSession()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const app = triggerRef.current?.closest<HTMLElement>("#root")
    if (!open || !app) return
    const wasInert = app.inert
    // Base UI 管理 Tab、Esc 与焦点返回。Portal 在应用根节点外，
    // inert 进一步拦住脚本聚焦和其他背景交互。
    app.inert = true
    return () => { app.inert = wasInert }
  }, [open])

  const authed = status === "authed" && user
  const links = visibleNavLinks(Boolean(authed))
  const isAdmin = authed && user.userRole === "admin"
  const close = () => setOpen(false)

  return (
    <Dialog.Root open={open} onOpenChange={setOpen} modal>
      <Dialog.Trigger ref={triggerRef} className="burger" aria-label="打开导航">
        <span className="burger__bars" aria-hidden="true">
          <span />
          <span />
        </span>
      </Dialog.Trigger>

      {/* Portal 越过玻璃顶栏的 backdrop-filter 包含块。 */}
      <Dialog.Portal>
        <Dialog.Backdrop className="scrim" />
        <Dialog.Popup className="drawer" aria-label="主导航" initialFocus={closeRef}>
          <div className="drawer__head">
            <span className="overline">导航 · NAVIGATION</span>
            <Dialog.Close ref={closeRef} className="drawer__close" aria-label="关闭导航">
              <X size={18} strokeWidth={2} aria-hidden="true" />
            </Dialog.Close>
          </div>

          <nav className="drawer__nav" aria-label="产品">
            {links.map((item) => (
              <Link key={item.to} to={item.to} className="drawer__link" onClick={close}>
                <item.icon size={15} strokeWidth={1.75} aria-hidden="true" />
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="drawer__rule" aria-hidden="true" />

          <nav className="drawer__nav" aria-label="账号">
            {authed ? (
              <>
                <Link to="/profile" className="drawer__link" onClick={close}>
                  个人中心
                </Link>
                {isAdmin && (
                  <Link to="/admin" className="drawer__link" onClick={close}>
                    <ShieldCheck size={15} strokeWidth={1.75} aria-hidden="true" />
                    系统管理
                  </Link>
                )}
                <button
                  type="button"
                  className="drawer__link"
                  onClick={async () => {
                    close()
                    await signOut()
                    navigate("/")
                  }}
                >
                  退出登录
                </button>
              </>
            ) : (
              <Link to="/login" className="drawer__link" onClick={close}>
                登录
              </Link>
            )}
          </nav>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
