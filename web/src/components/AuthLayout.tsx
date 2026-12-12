import { Outlet, useLocation, useSearchParams } from "react-router-dom"
import { AuthShell } from "@/components/AuthShell"
import { AuthDraftProvider } from "@/lib/authDraft"
import { safeRedirect } from "@/lib/redirect"

/**
 * 登录 / 注册共用的路由布局。
 *
 * <p>两个路由是同一张卡的两个形态：外层壳、三维示意与顶栏必须常驻，
 * 切换只换 Outlet 里的表单。否则整页会随 pathname 重挂，看上去像刷新。
 * 已经输入的账号和密码也留在草稿里，切形态不丢。
 */
export function AuthLayout() {
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const redirect = safeRedirect(params.get("redirect"))

  return (
    <AuthShell mode={pathname === "/register" ? "register" : "login"} redirect={redirect}>
      <AuthDraftProvider>
        <Outlet />
      </AuthDraftProvider>
    </AuthShell>
  )
}
