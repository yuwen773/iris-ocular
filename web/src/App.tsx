import { lazy, Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from "react"
import {
  BrowserRouter, createRoutesFromElements, matchRoutes, Navigate,
  Route, useLocation, useNavigate, useRoutes,
} from "react-router-dom"
import { ThemeProvider } from "@/components/theme-provider"
import { FaultProvider, FaultToaster } from "@/components/fault"
import { SessionProvider, useSession } from "@/lib/session"
import { AUTH_EXPIRED_EVENT } from "@/lib/api"
import { PageSkeleton } from "@/components/PageSkeleton"
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary"
import { SkipLink } from "@/components/SkipLink"
import { NotFoundPage } from "@/components/system/IrisStates"
import { ProductHeader, type ProductScene } from "@/components/shell/ProductHeader"
import { scrollBehavior } from "@/lib/motion"
import { LandingPage } from "@/pages/LandingPage"

// 首页保持同步：它是第一屏，分包只会多一次往返。其余路由按需下载——
// 管理端（含 Recharts）、Agent（含 CodeMirror 之外的视觉组件）与认证页
// 各自成块，别让没进后台的人先付这份体积。
const DiagnosisPage = lazy(() =>
  import("@/pages/DiagnosisPage").then((m) => ({ default: m.DiagnosisPage })),
)
const AgentPage = lazy(() =>
  import("@/pages/AgentPage").then((m) => ({ default: m.AgentPage })),
)
const CollaborationPage = lazy(() =>
  import("@/pages/CollaborationPage").then((m) => ({ default: m.CollaborationPage })),
)
const DoctorReviewsPage = lazy(() =>
  import("@/pages/DoctorReviewsPage").then((m) => ({ default: m.DoctorReviewsPage })),
)
const NewsPage = lazy(() =>
  import("@/pages/NewsPage").then((m) => ({ default: m.NewsPage })),
)
const NewsDetailPage = lazy(() =>
  import("@/pages/NewsDetailPage").then((m) => ({ default: m.NewsDetailPage })),
)
const ProfilePage = lazy(() =>
  import("@/pages/ProfilePage").then((m) => ({ default: m.ProfilePage })),
)
const RecordsPage = lazy(() =>
  import("@/pages/RecordsPage").then((m) => ({ default: m.RecordsPage })),
)
const RecordDetailPage = lazy(() =>
  import("@/pages/RecordDetailPage").then((m) => ({ default: m.RecordDetailPage })),
)
const FeedbackPage = lazy(() =>
  import("@/pages/FeedbackPage").then((m) => ({ default: m.FeedbackPage })),
)
const NotificationsPage = lazy(() =>
  import("@/pages/NotificationsPage").then((m) => ({ default: m.NotificationsPage })),
)
const LoginPage = lazy(() =>
  import("@/pages/LoginPage").then((m) => ({ default: m.LoginPage })),
)
// 认证壳与两个页面同属一个分包：首屏不为未登录入口多付体积。
const AuthLayout = lazy(() =>
  import("@/components/AuthLayout").then((m) => ({ default: m.AuthLayout })),
)
const RegisterPage = lazy(() =>
  import("@/pages/RegisterPage").then((m) => ({ default: m.RegisterPage })),
)
const AdminGate = lazy(() =>
  import("@/components/admin/AdminGate").then((m) => ({ default: m.AdminGate })),
)
const AdminLayout = lazy(() =>
  import("@/components/admin/AdminLayout").then((m) => ({ default: m.AdminLayout })),
)
const AdminDashboardPage = lazy(() =>
  import("@/pages/admin/AdminDashboardPage").then((m) => ({ default: m.AdminDashboardPage })),
)
const AdminUsersPage = lazy(() =>
  import("@/pages/admin/AdminUsersPage").then((m) => ({ default: m.AdminUsersPage })),
)
const AdminNewsPage = lazy(() =>
  import("@/pages/admin/AdminNewsPage").then((m) => ({ default: m.AdminNewsPage })),
)
const AdminNewsWorkbenchPage = lazy(() =>
  import("@/pages/admin/AdminNewsWorkbenchPage").then((m) => ({
    default: m.AdminNewsWorkbenchPage,
  })),
)
const AdminDiagnosisPage = lazy(() =>
  import("@/pages/admin/AdminDiagnosisPage").then((m) => ({ default: m.AdminDiagnosisPage })),
)
const AdminKnowledgePage = lazy(() =>
  import("@/pages/admin/AdminKnowledgePage").then((m) => ({ default: m.AdminKnowledgePage })),
)
const AdminDataAnalysisPage = lazy(() =>
  import("@/pages/admin/AdminDataAnalysisPage").then((m) => ({ default: m.AdminDataAnalysisPage })),
)
const AdminNewsEditPage = lazy(() =>
  import("@/pages/admin/AdminNewsEditPage").then((m) => ({ default: m.AdminNewsEditPage })),
)
const AdminFeedbackPage = lazy(() =>
  import("@/pages/admin/AdminFeedbackPage").then((m) => ({ default: m.AdminFeedbackPage })),
)

/**
 * E-09 设计对照台：**只在开发期或显式打开 `VITE_DESIGN_PREVIEW=true` 的构建里注册**。
 * 正式生产构建两条都不满足，`/design/hero-compare` 会落到 404 路由，
 * 不会把设计选择器暴露给线上用户。
 */
const DESIGN_PREVIEW_ENABLED =
  import.meta.env.DEV || import.meta.env.VITE_DESIGN_PREVIEW === "true"

const DesignHeroComparePage = DESIGN_PREVIEW_ENABLED
  ? lazy(() =>
      import("@/pages/DesignHeroComparePage").then((m) => ({
        default: m.DesignHeroComparePage,
      })),
    )
  : null

function ScrollToTop() {
  const { pathname, hash } = useLocation()
  const previous = useRef(pathname)

  useEffect(() => {
    const wasAuth = previous.current === "/login" || previous.current === "/register"
    const isAuth = pathname === "/login" || pathname === "/register"
    previous.current = pathname
    // 登录 / 注册是同一页的两种形态，切形态不把已经滚到表单的人弹回顶部。
    if (wasAuth && isAuth) return

    if (hash) {
      const node = document.getElementById(hash.slice(1))
      if (node) {
        node.scrollIntoView({ behavior: scrollBehavior(), block: "start" })
        return
      }
    }
    window.scrollTo({ top: 0 })
  }, [pathname, hash])

  return null
}

/**
 * 任何业务接口报未登录时，把人送回登录页，并记住来路——
 * 登录成功后直接回到刚才要去的页面，而不是把人丢回首页。
 *
 * 40100 一律跳；40101 只在「本来就没登录」时跳——已登录却撞上 40101
 * 是访问了别人的会话，那是权限问题，不该把人送去登录页。
 */
export function AuthRedirect() {
  const navigate = useNavigate()
  const location = useLocation()
  const { status } = useSession()

  useEffect(() => {
    function onExpired(event: Event) {
      const code = (event as CustomEvent<{ code?: number }>).detail?.code
      if (code !== 40100 && !(code === 40101 && status === "anon")) return
      // 已经在登录/注册页就别再跳，否则会自己跟自己打转
      if (location.pathname === "/login" || location.pathname === "/register") return
      const back = `${location.pathname}${location.search}`
      // 本来登录着、现在失效了：落地页要能解释「为什么被送到这里」。
      const reason = code === 40100 && status === "authed" ? "&reason=expired" : ""
      navigate(`/login?redirect=${encodeURIComponent(back)}${reason}`, { replace: true })
    }
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired)
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired)
  }, [navigate, location, status])

  return null
}

/**
 * 把错误边界绑到当前路由上：换页自动复位，不会把上一页的崩溃状态带过去。
 */
function RouteBoundary({ children }: { children: ReactNode }) {
  const location = useLocation()
  return (
    <RouteErrorBoundary resetKey={`${location.pathname}${location.search}`}>
      {children}
    </RouteErrorBoundary>
  )
}

const appRoutes = createRoutesFromElements(
  <>
    <Route path="/" handle={{ title: "Iris · 眼底影像判读", scene: "brand" }} element={<LandingPage />} />
    <Route path="/diagnosis" handle={{ title: "眼底影像判读 · Iris", scene: "clinical" }} element={<DiagnosisPage />} />
    <Route path="/agent" handle={{ title: "诊断 Agent · Iris" }} element={<AgentPage />} />
    <Route path="/agent/collaboration" handle={{ title: "多智能体协作 · Iris", scene: "intelligence" }} element={<CollaborationPage />} />
    <Route path="/doctor-reviews" handle={{ title: "医生复核 · Iris", scene: "intelligence" }} element={<DoctorReviewsPage />} />
    <Route path="/news" handle={{ title: "科研资讯 · Iris", scene: "editorial" }} element={<NewsPage />} />
    <Route path="/news/:id" handle={{ title: "资讯详情 · Iris", scene: "editorial" }} element={<NewsDetailPage />} />
    <Route path="/profile" handle={{ title: "个人中心 · Iris", scene: "clinical" }} element={<ProfilePage />} />
    <Route path="/records" handle={{ title: "判读记录 · Iris", scene: "clinical" }} element={<RecordsPage />} />
      <Route path="/records/:id" handle={{ title: "判读报告 · Iris", scene: "clinical" }} element={<RecordDetailPage />} />
    <Route path="/feedback" handle={{ title: "使用反馈 · Iris", scene: "clinical" }} element={<FeedbackPage />} />
    <Route path="/notifications" handle={{ title: "通知 · Iris", scene: "clinical" }} element={<NotificationsPage />} />
    {/* 登录与注册共用一套壳：切换只换表单，顶栏、三维示意与玻璃卡保持挂载。 */}
    <Route element={<AuthLayout />}>
      <Route path="/login" handle={{ title: "登录 · Iris" }} element={<LoginPage />} />
      <Route path="/register" handle={{ title: "注册 · Iris" }} element={<RegisterPage />} />
    </Route>

    <Route
      path="/admin" handle={{ title: "管理后台 · Iris" }}
      element={
        <AdminGate>
          <AdminLayout />
        </AdminGate>
      }
    >
      <Route index element={<Navigate to="/admin/dashboard" replace />} />
      <Route
        path="dashboard" handle={{ title: "管理仪表盘 · Iris" }}
        element={<AdminDashboardPage />}
      />
      <Route
        path="users" handle={{ title: "用户管理 · Iris" }}
        element={<AdminUsersPage />}
      />
      <Route
        path="news" handle={{ title: "资讯管理 · Iris" }}
        element={<AdminNewsPage />}
      />
      <Route
        path="diagnosis" handle={{ title: "判读管理 · Iris" }}
        element={<AdminDiagnosisPage />}
      />
      <Route
        path="knowledge" handle={{ title: "知识库 · Iris" }}
        element={<AdminKnowledgePage />}
      />
      <Route
        path="data-analysis" handle={{ title: "数据分析 · Iris" }}
        element={<AdminDataAnalysisPage />}
      />
      <Route
        path="feedback" handle={{ title: "反馈管理 · Iris" }}
        element={<AdminFeedbackPage />}
      />
      <Route
        path="news/:id/edit" handle={{ title: "资讯编辑 · Iris" }}
        element={<AdminNewsEditPage />}
      />
      <Route
        path="news-workbench" handle={{ title: "资讯引擎工作台 · Iris" }}
        element={<AdminNewsWorkbenchPage />}
      />
    </Route>

    <Route path="*" handle={{ title: "页面未找到 · Iris", scene: "brand" }} element={<NotFoundPage />} />
    {DesignHeroComparePage ? (
      <Route path="/design/hero-compare" handle={{ title: "首页设计对照 · Iris", scene: "brand" }} element={<DesignHeroComparePage />} />
    ) : null}
  </>,
)

function refreshRouteBackdrop(stage: HTMLDivElement | null) {
  if (stage) document.querySelector(".product-head__inner")?.dispatchEvent(new Event("glass-measure"))
}

function AppRoutes() {
  const location = useLocation()
  const handle: { title: string; scene?: ProductScene } | undefined =
    matchRoutes(appRoutes, location)?.at(-1)?.route.handle
  const title = handle?.title ?? "Iris · 眼底影像判读"
  const content = useRoutes(appRoutes)

  // 标题跟随匹配结果，页面懒加载或渲染失败时也能更新。
  useLayoutEffect(() => {
    document.title = title
  }, [title])

  // 路由顶层段作为入场过渡键：管理后台内子页切换保持侧栏不动，公开路由切换柔和过渡。
  // 登录 / 注册是同一页的两种形态，也必须共用同一个键，避免整页重挂。
  const isAuthRoute = location.pathname === "/login" || location.pathname === "/register"
  const routeStageKey = location.pathname.startsWith("/admin")
    ? "/admin"
    : isAuthRoute
      ? "/auth"
      : location.pathname

  return (
    <RouteBoundary>
      {handle?.scene ? <ProductHeader scene={handle.scene} /> : null}
      <Suspense fallback={<PageSkeleton />}>
        <div key={routeStageKey} ref={refreshRouteBackdrop} className="route-stage">
          {content}
        </div>
      </Suspense>
    </RouteBoundary>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <SessionProvider>
        {/* 故障提示宿主：一处渲染，全站任何一次失败都从这儿浮出来。 */}
        <FaultProvider>
        {/* 键盘第一站：跳过导航直达 <main>（各页面地标的 id 见 #main-content）。 */}
        <SkipLink />
        <ScrollToTop />
        <AuthRedirect />
        <AppRoutes />
        <FaultToaster />
        </FaultProvider>
        </SessionProvider>
      </ThemeProvider>
    </BrowserRouter>
  )
}

export default App
