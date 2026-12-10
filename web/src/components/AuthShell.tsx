import { useEffect, useRef, type ReactNode } from "react"
import { Link, useNavigate } from "react-router-dom"
import { Glass } from "glisse"
import {
  BookOpen,
  Building2,
  ChevronRight,
  House,
  Image as ImageIcon,
  Info,
  QrCode,
  ShieldCheck,
  Users,
} from "lucide-react"
import { Wordmark } from "@/components/shell/Wordmark"
import { useTheme } from "@/components/theme-provider"
import { SegmentedKeyboard } from "@/components/ui/segmented"
import "@/styles/auth.css"

/**
 * 认证壳：P06 母版的两栏结构。
 *
 * <p>左侧是品牌叙事、三维产品示意与三条信任说明；右侧是一张玻璃卡，登录与
 * 注册用分段控件切换，两个路由共用同一个外壳。顶栏只保留字标与「返回首页」。
 *
 * <p>背景与示意台都是纯 CSS 光学资产：母版里的棱镜光带用大尺寸 conic 环带
 * 加遮罩近似，三维纵深沿用首页 P04 的「同一组透视 + translateZ 分层」手法，
 * 但构图换成母版的「观片台 + 浮起的能力清单」，不复刻首页的三卡布局。
 * 整层 aria-hidden，不承载任何业务信息，也不绑定任何请求状态。
 *
 * <p>登录注册逻辑、重定向、错误反馈与安全机制全部留在页面组件里，这里只
 * 负责外壳排版。
 */

export type AuthMode = "login" | "register"

const TRUST = [
  {
    icon: ImageIcon,
    title: "影像保真",
    detail: "保留关键临床细节，支持高质量判读。",
  },
  {
    icon: BookOpen,
    title: "证据可追溯",
    detail: "关联权威文献与指南，来源清晰可信。",
  },
  {
    icon: ShieldCheck,
    title: "隐私与权限",
    detail: "严格的数据安全与分级访问控制。",
  },
]

export function AuthShell({
  mode,
  redirect,
  children,
}: {
  mode: AuthMode
  redirect: string
  children: ReactNode
}) {
  const navigate = useNavigate()
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === "dark"
  const switchRef = useRef<HTMLDivElement>(null)

  // Glisse 的分段控件按自身宽度等分两段，但缩略块与标签副本的宽度读的是
  // `--lg-tab-width`（库默认 84px）。母版要求整宽两等分，这里按实测宽度
  // 把变量同步成半宽；右侧卡在抽屉/缩放时也会跟着重算。
  useEffect(() => {
    const bar = switchRef.current?.querySelector<HTMLElement>(".lg-segmented")
    if (!bar) return
    const sync = () => {
      bar.style.setProperty("--lg-tab-width", `${bar.clientWidth / 2}px`)
    }
    sync()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(sync)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [])

  function switchMode(next: string) {
    if (next === mode) return
    const path = next === "register" ? "/register" : "/login"
    const query = redirect && redirect !== "/" ? `?redirect=${encodeURIComponent(redirect)}` : ""
    navigate(`${path}${query}`)
  }

  return (
    <div className={"auth-auth " + (dark ? "is-dark" : "is-light")} data-theme={dark ? "dark" : "light"}>
      {/* 光学背景层：全部 aria-hidden，纯装饰，不参与信息。 */}
      <div className="auth-atmosphere" aria-hidden="true">
        <span className="auth-atmosphere__ring auth-atmosphere__ring--back" />
        <span className="auth-atmosphere__ring auth-atmosphere__ring--front" />
        <svg
          className="auth-atmosphere__bands"
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="auth-page-ribbon" x1="0" y1="0" x2="1" y2="0.4">
              <stop offset="0" stopColor="#9fd8ff" stopOpacity="0" />
              <stop offset="0.18" stopColor="#9fd8ff" stopOpacity="0.9" />
              <stop offset="0.4" stopColor="#b7a4ff" stopOpacity="0.92" />
              <stop offset="0.6" stopColor="#ffc1d9" stopOpacity="0.8" />
              <stop offset="0.8" stopColor="#ffd9a8" stopOpacity="0.5" />
              <stop offset="1" stopColor="#ffd9a8" stopOpacity="0" />
            </linearGradient>
            <filter id="auth-page-soft" x="-20%" y="-30%" width="140%" height="160%">
              <feGaussianBlur stdDeviation="26" />
            </filter>
          </defs>
          <g fill="none" strokeLinecap="round">
            <path
              d="M -160 300 C 120 80 470 60 700 220 C 900 360 1160 400 1600 200"
              stroke="#ffffff"
              strokeOpacity="0.16"
              strokeWidth="112"
              filter="url(#auth-page-soft)"
            />
            <path
              d="M -160 300 C 120 80 470 60 700 220 C 900 360 1160 400 1600 200"
              stroke="url(#auth-page-ribbon)"
              strokeWidth="84"
              filter="url(#auth-page-soft)"
              opacity="0.2"
            />
            <path
              d="M -160 300 C 120 80 470 60 700 220 C 900 360 1160 400 1600 200"
              stroke="url(#auth-page-ribbon)"
              strokeWidth="2.4"
              opacity="0.34"
            />
            <path
              d="M -180 800 C 120 560 380 500 650 560 C 930 625 1140 820 1620 620"
              stroke="#ffffff"
              strokeOpacity="0.14"
              strokeWidth="104"
              filter="url(#auth-page-soft)"
            />
            <path
              d="M -180 800 C 120 560 380 500 650 560 C 930 625 1140 820 1620 620"
              stroke="url(#auth-page-ribbon)"
              strokeWidth="76"
              filter="url(#auth-page-soft)"
              opacity="0.17"
            />
            <path
              d="M -180 800 C 120 560 380 500 650 560 C 930 625 1140 820 1620 620"
              stroke="url(#auth-page-ribbon)"
              strokeWidth="2"
              opacity="0.28"
            />
            <path
              d="M 760 960 C 840 640 1100 470 1460 560 C 1620 600 1660 700 1520 800"
              stroke="url(#auth-page-ribbon)"
              strokeWidth="62"
              filter="url(#auth-page-soft)"
              opacity="0.16"
            />
            <path
              d="M 760 960 C 840 640 1100 470 1460 560 C 1620 600 1660 700 1520 800"
              stroke="url(#auth-page-ribbon)"
              strokeWidth="1.8"
              opacity="0.26"
            />
          </g>
        </svg>
        <span className="auth-atmosphere__flare" />
        <span className="auth-atmosphere__veil" />
      </div>

      <header className="auth-top">
        <Link to="/" className="auth-top__brand" aria-label="Iris 首页">
          <Wordmark compact />
        </Link>
        <Link to="/" className="auth-top__home">
          <House size={17} aria-hidden="true" />
          返回首页
        </Link>
      </header>

      <div className="auth-main">
        <div className="auth-main__grid">
          <aside className="auth-hero">
            <h1 className="auth-hero__title">欢迎来到 Iris</h1>
            <p className="auth-hero__sub">
              以眼科影像分析、循证知识为基础，通过智能协作连接医生、研究者与学习者，
              提升诊疗、研究与教学效率。
            </p>

            {/* 三维示意：观片台 + 浮起的能力清单。母版借玻璃展台讲「产品是什么」，
                这里沿用首页的透视分层手法，但换成单一设备与清单的构图。 */}
            <figure className="auth-demo">
              <div className="auth-demo__scene" aria-hidden="true">
                <span className="auth-demo__halo" />
                <svg
                  className="auth-demo__ribbon"
                  viewBox="0 0 672 396"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient id="auth-ribbon" x1="0" y1="0" x2="1" y2="0.35">
                      <stop offset="0" stopColor="#9fd8ff" stopOpacity="0" />
                      <stop offset="0.2" stopColor="#9fd8ff" stopOpacity="0.85" />
                      <stop offset="0.42" stopColor="#b7a4ff" stopOpacity="0.9" />
                      <stop offset="0.62" stopColor="#ffc1d9" stopOpacity="0.8" />
                      <stop offset="0.84" stopColor="#ffd9a8" stopOpacity="0.5" />
                      <stop offset="1" stopColor="#ffd9a8" stopOpacity="0" />
                    </linearGradient>
                    <filter
                      id="auth-ribbon-soft"
                      x="-25%"
                      y="-45%"
                      width="150%"
                      height="190%"
                    >
                      <feGaussianBlur stdDeviation="7" />
                    </filter>
                  </defs>
                  <g fill="none" strokeLinecap="round">
                    <path
                      d="M -70 336 C 70 176 246 84 396 132 C 512 170 594 250 742 214"
                      stroke="#ffffff"
                      strokeOpacity="0.55"
                      strokeWidth="64"
                      filter="url(#auth-ribbon-soft)"
                    />
                    <path
                      d="M -70 336 C 70 176 246 84 396 132 C 512 170 594 250 742 214"
                      stroke="url(#auth-ribbon)"
                      strokeWidth="46"
                      filter="url(#auth-ribbon-soft)"
                      opacity="0.55"
                    />
                    <path
                      d="M -70 336 C 70 176 246 84 396 132 C 512 170 594 250 742 214"
                      stroke="url(#auth-ribbon)"
                      strokeWidth="2.4"
                      opacity="0.9"
                    />
                    <path
                      d="M -60 84 C 130 20 300 96 330 224 C 360 352 520 420 748 330"
                      stroke="#ffffff"
                      strokeOpacity="0.34"
                      strokeWidth="52"
                      filter="url(#auth-ribbon-soft)"
                    />
                    <path
                      d="M -60 84 C 130 20 300 96 330 224 C 360 352 520 420 748 330"
                      stroke="url(#auth-ribbon)"
                      strokeWidth="38"
                      filter="url(#auth-ribbon-soft)"
                      opacity="0.4"
                    />
                    <path
                      d="M -60 84 C 130 20 300 96 330 224 C 360 352 520 420 748 330"
                      stroke="url(#auth-ribbon)"
                      strokeWidth="1.6"
                      opacity="0.7"
                    />
                  </g>
                </svg>
                <span className="auth-demo__plinth" />
                <span className="auth-demo__orbit auth-demo__orbit--glow" />
                <span className="auth-demo__orbit" />

                <div className="auth-demo__rig">
                  <span className="auth-demo__ring auth-demo__ring--back" />

                  {/* 后层卡：从平板右上角后面探出来，只露出小半张，
                      负责第三层的纵深，不承载真实数据。 */}
                  <div className="auth-demo__rear">
                    <span className="auth-demo__rear-head">
                      <BookOpen size={13} aria-hidden="true" />
                      循证证据
                    </span>
                    <span className="auth-demo__rear-line" />
                    <span className="auth-demo__rear-line is-short" />
                    <em className="auth-demo__rear-note">来源可追溯</em>
                  </div>

                  <div className="auth-demo__device">
                    <div className="auth-demo__screen">
                      <span className="auth-demo__chrome">
                        <i />
                        <i />
                        <i />
                        <em />
                      </span>
                      <img
                        className="auth-demo__img"
                        src="/fundus-demo.jpg"
                        alt=""
                        width={640}
                        height={480}
                      />
                      <img
                        className="auth-demo__thumb"
                        src="/fundus-detail-macula.jpg"
                        alt=""
                        width={96}
                        height={96}
                      />
                    </div>
                  </div>

                  {/* 一块玻璃清单整卡压在平板上方：母版里它盖住平板右半，
                      才是「前后两层」而不是并排两张卡。 */}
                  <div className="auth-demo__panel">
                    <span className="auth-demo__row is-active">
                      <i className="auth-demo__row-icon">
                        <ImageIcon size={15} aria-hidden="true" />
                      </i>
                      <span className="auth-demo__row-label">影像分析</span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </span>
                    <span className="auth-demo__progress">
                      <i className="auth-demo__progress-fill" />
                      <em>结构示意</em>
                    </span>
                    <span className="auth-demo__row">
                      <i className="auth-demo__row-icon">
                        <BookOpen size={15} aria-hidden="true" />
                      </i>
                      <span className="auth-demo__row-label">循证知识</span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </span>
                    <span className="auth-demo__row">
                      <i className="auth-demo__row-icon">
                        <Users size={15} aria-hidden="true" />
                      </i>
                      <span className="auth-demo__row-label">智能协作</span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </span>
                  </div>

                  <span className="auth-demo__lip" />
                </div>
              </div>
              <figcaption className="auth-demo__caption">界面示意 · 非真实患者数据</figcaption>
            </figure>

            <ul className="auth-trust">
              {TRUST.map(({ icon: Icon, title, detail }) => (
                <li className="auth-trust__item" key={title}>
                  <span className="auth-trust__head">
                    <Icon size={20} aria-hidden="true" />
                    <span className="auth-trust__title">{title}</span>
                  </span>
                  <span className="auth-trust__detail">{detail}</span>
                </li>
              ))}
            </ul>
          </aside>

          <main id="main-content" tabIndex={-1} className="auth-panel">
            <div className="auth-card">
              <Glass className="auth-card__glass" variant="regular" aria-hidden="true" />
              <div className="auth-card__inner">
                <div className="auth-card__switch" ref={switchRef}>
                  <SegmentedKeyboard
                    items={[
                      { value: "login", label: "登录" },
                      { value: "register", label: "注册" },
                    ]}
                    value={mode}
                    onValueChange={switchMode}
                    size="lg"
                    aria-label="登录或注册"
                  />
                </div>

                {children}

                <button
                  className="auth-secondary"
                  type="button"
                  onClick={() => switchMode(mode === "login" ? "register" : "login")}
                >
                  {mode === "login" ? "创建账号" : "已有账号，去登录"}
                </button>

                {mode === "login" ? (
                  <div className="auth-methods">
                    <p className="auth-methods__divider">
                      <span>或使用其他方式登录</span>
                    </p>
                    <div className="auth-methods__list">
                      <span className="auth-method" title="暂未开放">
                        <i className="auth-method__chip">
                          <QrCode size={20} aria-hidden="true" />
                        </i>
                        <span className="auth-method__label">扫码登录</span>
                        <span className="auth-method__note">暂未开放</span>
                      </span>
                      <span className="auth-method" title="暂未开放">
                        <i className="auth-method__chip">
                          <Building2 size={20} aria-hidden="true" />
                        </i>
                        <span className="auth-method__label">机构账号登录</span>
                        <span className="auth-method__note">暂未开放</span>
                      </span>
                    </div>
                  </div>
                ) : null}

                <p className="auth-legal">
                  <Info size={13} aria-hidden="true" />
                  <span>
                    {mode === "login" ? "登录" : "注册"}即表示你已阅读并同意
                    <b>《Iris 用户协议》</b>与<b>《隐私政策》</b>
                  </span>
                </p>
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  )
}
