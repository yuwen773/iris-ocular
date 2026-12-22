import "@/styles/profile.css"

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react"
import {
  ArrowRight,
  ArrowUpRight,
  Camera,
  Check,
  ChevronRight,
  CircleUserRound,
  Database,
  KeyRound,
  Laptop,
  Mail,
  MessageSquareText,
  Monitor,
  Moon,
  ScanEye,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  UserRound,
} from "lucide-react"
import { Link, useNavigate } from "react-router-dom"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Button, Glass, Input, Select } from "glisse"

import { DisclaimerBar } from "@/components/DisclaimerBar"
import { EmptyFrame } from "@/components/EmptyFrame"
import { RiskTag } from "@/components/RiskTag"
import { useFault } from "@/components/fault"
import { SegmentedKeyboard } from "@/components/ui/segmented"
import { useTheme } from "@/components/theme-provider"
import {
  describeError,
  listMyDiagnoses,
  updateProfile,
  uploadAvatar,
} from "@/lib/api"
import {
  confidencePercent,
  formatTimestamp,
  severityLabel,
  severityRisk,
  summaryProbabilityReading,
} from "@/lib/domain"
import { faultFromError, infoFault, validationFault } from "@/lib/faults"
import { queryKeys } from "@/lib/queryKeys"
import {
  highRiskCell,
  loadServerStats,
  resolveScopedStats,
} from "@/lib/records"
import { useSession } from "@/lib/session"
import {
  ACCEPTED_PICTURE_TYPES,
  exceedsUploadLimit,
  uploadLimitError,
} from "@/lib/uploadLimits"

const ROLE_LABEL: Record<string, string> = {
  admin: "管理员",
  doctor: "医生账号",
  user: "注册用户",
}

const PROFILE_SAMPLE = 10

const THEME_OPTIONS = [
  {
    value: "light",
    label: "浅色",
    icon: <Sun size={16} strokeWidth={1.8} aria-hidden="true" />,
  },
  {
    value: "dark",
    label: "深色",
    icon: <Moon size={16} strokeWidth={1.8} aria-hidden="true" />,
  },
  {
    value: "system",
    label: "跟随系统",
    icon: <Monitor size={16} strokeWidth={1.8} aria-hidden="true" />,
  },
]

function SectionTitle({
  title,
  sub,
}: {
  title: string
  sub: string
}) {
  return (
    <div className="profile-section__head">
      <div>
        <h2>{title}</h2>
        <p>{sub}</p>
      </div>
    </div>
  )
}

export function ProfilePage() {
  const { user, status, scope, refresh, signOut } = useSession()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { push } = useFault()
  const { theme, setTheme } = useTheme()
  const authed = status === "authed"

  const [activeSection, setActiveSection] = useState("account")
  const sectionLock = useRef(0)
  const selectSection = (id: string) => {
    setActiveSection(id)
    // 锚点滚动到最后一屏时目标不一定能贴顶；以点击意图为准，短暂锁住滚动推断。
    sectionLock.current = Date.now() + 900
  }
  useEffect(() => {
    if (!authed) return
    const sections = ["account", "security", "preferences", "privacy"]
      .map((id) => document.getElementById(id))
      .filter((element): element is HTMLElement => element !== null)
    if (sections.length === 0) return

    let frame = 0
    const update = () => {
      frame = 0
      if (Date.now() < sectionLock.current) return
      const line = Math.max(
        24,
        (document.querySelector(".product-head")?.getBoundingClientRect()
          .height ?? 72) + 20
      )
      const atBottom =
        window.scrollY + window.innerHeight >=
        document.documentElement.scrollHeight - 2
      const current = sections
        .map((section) => ({
          id: section.id,
          top: section.getBoundingClientRect().top,
        }))
        .sort(
          (left, right) =>
            Math.abs(left.top - line) - Math.abs(right.top - line)
        )[0]
      if (atBottom) setActiveSection("privacy")
      else if (current) setActiveSection(current.id)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule, { passive: true })
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
    }
  }, [authed])

  const name = user?.userName || user?.userAccount || "账号"
  const roleLabel = user?.userRole
    ? (ROLE_LABEL[user.userRole] ?? user.userRole)
    : "—"

  const sampleKey = queryKeys.records.mine(scope, {
    current: 1,
    pageSize: PROFILE_SAMPLE,
  })
  const sampleQuery = useQuery({
    queryKey: sampleKey,
    queryFn: ({ signal }) =>
      listMyDiagnoses({ current: 1, pageSize: PROFILE_SAMPLE }, signal),
    enabled: authed && !!user,
  })
  const sample = sampleQuery.data

  const statsQuery = useQuery({
    queryKey: queryKeys.records.stats(scope),
    queryFn: ({ signal }) => loadServerStats(signal),
    enabled: authed && !!user,
  })

  const [nameDraft, setNameDraft] = useState("")
  const [profileDraft, setProfileDraft] = useState("")
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [signingOut, setSigningOut] = useState(false)

  const alignedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!user) return
    const token = String(user.id ?? user.userAccount ?? "")
    if (alignedRef.current === token) return
    alignedRef.current = token
    setNameDraft(user.userName ?? "")
    setProfileDraft(user.userProfile ?? "")
  }, [user])

  async function saveProfile(event: FormEvent) {
    event.preventDefault()
    if (!user) return
    const nextName = nameDraft.trim()
    if (!nextName) {
      push(validationFault("昵称不能是空的——账号总得有个称呼"))
      return
    }

    setSaving(true)
    try {
      await updateProfile({
        userName: nextName,
        userProfile: profileDraft.trim() || undefined,
      })
      await refresh()
      void queryClient.invalidateQueries({ queryKey: ["records"] })
      push(infoFault("资料已更新"))
      setEditing(false)
    } catch (cause) {
      push(faultFromError(cause, { intent: "generic" }))
    } finally {
      setSaving(false)
    }
  }

  const fileRef = useRef<HTMLInputElement | null>(null)
  const [uploading, setUploading] = useState(false)

  async function onAvatarChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return

    if (
      !ACCEPTED_PICTURE_TYPES.includes(
        file.type as (typeof ACCEPTED_PICTURE_TYPES)[number]
      )
    ) {
      push(validationFault("头像只支持 JPG、PNG 或 WebP"))
      return
    }
    if (exceedsUploadLimit(file.size)) {
      push(validationFault(uploadLimitError("图片")))
      return
    }

    setUploading(true)
    try {
      await uploadAvatar(file)
      await refresh()
      void queryClient.invalidateQueries({ queryKey: ["records"] })
      push(infoFault("头像已更新"))
    } catch (cause) {
      push(faultFromError(cause, { intent: "upload" }))
    } finally {
      setUploading(false)
    }
  }

  async function handleSignOut() {
    setSigningOut(true)
    try {
      await signOut()
      navigate("/", { replace: true })
    } catch (cause) {
      push(faultFromError(cause, { intent: "generic" }))
    } finally {
      setSigningOut(false)
    }
  }

  const sampleFault = sampleQuery.error
    ? describeError(sampleQuery.error)
    : null
  const statsLoading = sampleQuery.isPending || statsQuery.isPending
  const serverStats = statsQuery.data ?? null
  const scoped = resolveScopedStats(
    serverStats,
    sample?.records ?? [],
    sample?.total ?? 0
  )
  const stats = scoped.stats
  const pageScope = scoped.scope === "page"
  const hasStats = serverStats !== null || sample !== undefined
  const risk = highRiskCell(stats, scoped.scope, `近 ${PROFILE_SAMPLE} 条`)

  const recent = useMemo(() => {
    const list = [...(sample?.records ?? [])]
    list.sort((a, b) => (b.createTime ?? "").localeCompare(a.createTime ?? ""))
    return list.slice(0, 3)
  }, [sample])

  if (!user) {
    return (
      <div className="is-field is-brand-page profile-page">
        <main
          id="main-content"
          tabIndex={-1}
          className="wrap profile-page__main"
        >
          <div className="profile-empty">
            <EmptyFrame label="未登录" />
            <p className="profile-empty__title">登录后才能查看个人中心</p>
            <p className="profile-empty__body">资料与判读统计都跟着账号走。</p>
            <Link className="btn" to="/login?redirect=%2Fprofile">
              去登录{" "}
              <ArrowUpRight size={13} strokeWidth={2} aria-hidden="true" />
            </Link>
          </div>
        </main>
        <DisclaimerBar />
      </div>
    )
  }

  return (
    <div className="is-field is-brand-page profile-page">
      <main id="main-content" tabIndex={-1} className="wrap profile-page__main">
        <h1 className="sr-only">个人中心</h1>
        <div className="profile-shell">
          <aside className="profile-nav" aria-label="个人中心分区">
            <div className="profile-nav__brand">
              <span aria-hidden="true">
                <CircleUserRound size={19} strokeWidth={1.7} />
              </span>
              个人中心
            </div>
            <nav>
              <a
                href="#account"
                className={`profile-nav__link ${activeSection === "account" ? "is-current" : ""}`}
                aria-current={
                  activeSection === "account" ? "location" : undefined
                }
                onClick={() => selectSection("account")}
              >
                <UserRound size={16} strokeWidth={1.8} aria-hidden="true" />
                账号与资料
                <ChevronRight size={14} strokeWidth={1.8} aria-hidden="true" />
              </a>
              <a
                href="#security"
                className={`profile-nav__link ${activeSection === "security" ? "is-current" : ""}`}
                aria-current={
                  activeSection === "security" ? "location" : undefined
                }
                onClick={() => selectSection("security")}
              >
                <ShieldCheck size={16} strokeWidth={1.8} aria-hidden="true" />
                安全与登录
                <ChevronRight size={14} strokeWidth={1.8} aria-hidden="true" />
              </a>
              <a
                href="#preferences"
                className={`profile-nav__link ${activeSection === "preferences" ? "is-current" : ""}`}
                aria-current={
                  activeSection === "preferences" ? "location" : undefined
                }
                onClick={() => selectSection("preferences")}
              >
                <SlidersHorizontal
                  size={16}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                偏好设置
                <ChevronRight size={14} strokeWidth={1.8} aria-hidden="true" />
              </a>
              <a
                href="#privacy"
                className={`profile-nav__link ${activeSection === "privacy" ? "is-current" : ""}`}
                aria-current={
                  activeSection === "privacy" ? "location" : undefined
                }
                onClick={() => selectSection("privacy")}
              >
                <Database size={16} strokeWidth={1.8} aria-hidden="true" />
                隐私与数据
                <ChevronRight size={14} strokeWidth={1.8} aria-hidden="true" />
              </a>
            </nav>
            <div className="profile-nav__session">
              <span className="profile-chip profile-chip--ok">
                <Check size={12} strokeWidth={2.4} aria-hidden="true" />
                已登录
              </span>
              <span className="profile-nav__account num">
                {user.userAccount}
              </span>
              <Button
                type="button"
                variant="glass"
                size="sm"
                loading={signingOut}
                onClick={() => void handleSignOut()}
              >
                退出登录
              </Button>
            </div>
            <Link className="profile-nav__back" to="/">
              <ArrowRight size={14} strokeWidth={1.8} aria-hidden="true" />
              返回首页
            </Link>
          </aside>

          <div className="profile-content">
            <section id="account" className="profile-section profile-account">
              <Glass
                variant="regular"
                className="profile-section__surface"
                aria-hidden="true"
              />
              <div className="profile-section__body">
                <SectionTitle
                  title="账号与资料"
                  sub="管理个人信息、身份与账号设置。"
                />
                <div className="profile-identity">
                  <span
                    className="profile__avatar profile__avatar--lg"
                    aria-hidden="true"
                  >
                    {user.userAvatar ? (
                      <img key={user.userAvatar} src={user.userAvatar} alt="" />
                    ) : (
                      <span className="profile__avatar-fallback">
                        {name.slice(0, 1)}
                      </span>
                    )}
                  </span>
                  <div className="profile-identity__copy">
                    <div className="profile-identity__name-row">
                      <h2>{name}</h2>
                      <span className="profile-role">{roleLabel}</span>
                    </div>
                    <p className="profile-identity__profile">
                      {user.userProfile || "还没有填写简介。"}
                    </p>
                    <div className="profile-identity__meta">
                      <span className="num">{user.userAccount}</span>
                      {user.createTime ? (
                        <>
                          <i aria-hidden="true" />
                          <span className="num">
                            注册于 {formatTimestamp(user.createTime)}
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <div className="profile-identity__actions">
                    <Button
                      type="button"
                      variant="glass"
                      size="lg"
                      icon={
                        <Camera
                          size={15}
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      }
                      disabled={uploading}
                      onClick={() => fileRef.current?.click()}
                    >
                      {uploading ? "上传中…" : "更换头像"}
                    </Button>
                    <input
                      ref={fileRef}
                      type="file"
                      tabIndex={-1}
                      aria-hidden="true"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(event) => void onAvatarChange(event)}
                    />
                    <Button
                      type="button"
                      variant="filled"
                      size="lg"
                      onClick={() => setEditing((value) => !value)}
                    >
                      {editing ? "收起编辑" : "编辑资料"}
                    </Button>
                  </div>
                </div>

                <div className="profile-account__facts">
                  <div>
                    <span>账号</span>
                    <strong className="num">{user.userAccount ?? "—"}</strong>
                  </div>
                  <div>
                    <span>账号角色</span>
                    <strong>{roleLabel}</strong>
                  </div>
                  <div>
                    <span>注册时间</span>
                    <strong className="num">
                      {user.createTime ? formatTimestamp(user.createTime) : "—"}
                    </strong>
                  </div>
                  <div>
                    <span>工号</span>
                    <strong>待接入</strong>
                  </div>
                  <div>
                    <span>执业证号</span>
                    <strong>待接入</strong>
                  </div>
                  <div>
                    <span>科室</span>
                    <strong>待接入</strong>
                  </div>
                  <div>
                    <span>职称</span>
                    <strong>待接入</strong>
                  </div>
                  <div>
                    <span>机构</span>
                    <strong>待接入</strong>
                  </div>
                </div>
                <p className="profile-identity__stats profile__identity-stats">
                  {statsLoading
                    ? "判读概览读取中…"
                    : hasStats
                      ? `${stats.total} 条判读记录 · ${risk.label} ${risk.value}`
                      : "判读概览暂不可用"}
                </p>
                {editing ? (
                  <form
                    className="profile-form"
                    onSubmit={(event) => void saveProfile(event)}
                  >
                    <div className="profile-form__grid">
                      <label className="profile-field">
                        <span>昵称</span>
                        <Input
                          value={nameDraft}
                          onValueChange={setNameDraft}
                          maxLength={30}
                          placeholder="怎么称呼你"
                          size="lg"
                          aria-label="昵称"
                        />
                      </label>
                      <label className="profile-field">
                        <span>简介</span>
                        <textarea
                          className="profile-input profile-input--area"
                          value={profileDraft}
                          maxLength={200}
                          rows={3}
                          onChange={(event) =>
                            setProfileDraft(event.target.value)
                          }
                          placeholder="一句话介绍（选填）"
                          aria-label="简介"
                        />
                      </label>
                    </div>
                    <div className="profile-form__foot">
                      <Button
                        type="submit"
                        variant="filled"
                        size="lg"
                        loading={saving}
                      >
                        保存资料
                      </Button>
                      <button
                        type="button"
                        className="profile-text-button"
                        onClick={() => {
                          setEditing(false)
                          setNameDraft(user.userName ?? "")
                          setProfileDraft(user.userProfile ?? "")
                        }}
                      >
                        取消
                      </button>
                      <span>账号与角色不可自行修改。</span>
                    </div>
                  </form>
                ) : null}
              </div>
            </section>

            <div className="profile-primary">
              <div className="profile-primary__main">
                <section id="security" className="profile-section">
                  <Glass
                    variant="regular"
                    className="profile-section__surface"
                    aria-hidden="true"
                  />
                  <div className="profile-section__body">
                    <SectionTitle
                      title="安全与登录"
                      sub="保障账号安全，管理登录方式与设备。"
                    />
                    <div className="profile-list">
                      <div className="profile-list__row is-muted">
                        <span className="profile-list__icon" aria-hidden="true">
                          <ShieldCheck size={17} strokeWidth={1.7} />
                        </span>
                        <div>
                          <strong>登录密码</strong>
                          <span>当前版本没有开放自助改密接口。</span>
                        </div>
                        <span className="profile-chip">暂未开放</span>
                      </div>
                      <div className="profile-list__row is-muted">
                        <span className="profile-list__icon" aria-hidden="true">
                          <ScanEye size={17} strokeWidth={1.7} />
                        </span>
                        <div>
                          <strong>手机验证</strong>
                          <span>用于安全验证与重要操作确认。</span>
                        </div>
                        <span className="profile-chip">待接入</span>
                      </div>
                      <div className="profile-list__row is-muted">
                        <span className="profile-list__icon" aria-hidden="true">
                          <Mail size={17} strokeWidth={1.7} />
                        </span>
                        <div>
                          <strong>邮箱验证</strong>
                          <span>用于安全通知与账号验证。</span>
                        </div>
                        <span className="profile-chip">待接入</span>
                      </div>
                      <div className="profile-list__row is-muted">
                        <span className="profile-list__icon" aria-hidden="true">
                          <Laptop size={17} strokeWidth={1.7} />
                        </span>
                        <div>
                          <strong>登录设备管理</strong>
                          <span>查看并管理当前账号的登录设备。</span>
                        </div>
                        <span className="profile-chip">待接入</span>
                      </div>
                      <div className="profile-list__row is-muted">
                        <span className="profile-list__icon" aria-hidden="true">
                          <KeyRound size={17} strokeWidth={1.7} />
                        </span>
                        <div>
                          <strong>两步验证（2FA）</strong>
                          <span>需要服务端会话管理与二次验证能力。</span>
                        </div>
                        <span className="profile-chip">暂未开放</span>
                      </div>
                    </div>
                  </div>
                </section>
              </div>

              <div className="profile-primary__aside">
                <section id="preferences" className="profile-section">
                  <Glass
                    variant="regular"
                    className="profile-section__surface"
                    aria-hidden="true"
                  />
                  <div className="profile-section__body">
                    <SectionTitle
                      title="偏好设置"
                      sub="自定义使用体验。"
                    />
                    <div className="profile-preference">
                      <div className="profile-preference__row">
                        <span className="profile-list__icon" aria-hidden="true">
                          <Monitor size={17} strokeWidth={1.7} />
                        </span>
                        <div>
                          <strong>界面主题</strong>
                          <span>浅色、深色或跟随系统。</span>
                        </div>
                        <div className="profile-theme">
                          <SegmentedKeyboard
                            fill
                            className="profile-theme__control"
                            items={THEME_OPTIONS}
                            value={theme}
                            onValueChange={(value) =>
                              setTheme(value as "light" | "dark" | "system")
                            }
                            size="lg"
                            aria-label="界面主题"
                          />
                        </div>
                      </div>
                      <div className="profile-preference__row">
                        <span className="profile-list__icon" aria-hidden="true">
                          <Monitor size={17} strokeWidth={1.7} />
                        </span>
                        <div>
                          <strong>减少动态效果</strong>
                          <span>跟随系统设置，应用不单独覆盖。</span>
                        </div>
                        <span className="profile-chip">跟随系统</span>
                      </div>
                      <div className="profile-preference__row">
                        <span className="profile-list__icon" aria-hidden="true">
                          <UserRound size={17} strokeWidth={1.7} />
                        </span>
                        <div>
                          <strong>语言</strong>
                          <span>选择界面显示语言。</span>
                        </div>
                        <Select
                          className="profile-select"
                          aria-label="界面语言"
                          items={[{ value: "zh-CN", label: "简体中文" }]}
                          defaultValue="zh-CN"
                          size="lg"
                        />
                      </div>
                      <div className="profile-preference__row">
                        <span className="profile-list__icon" aria-hidden="true">
                          <ScanEye size={17} strokeWidth={1.7} />
                        </span>
                        <div>
                          <strong>影像默认视图</strong>
                          <span>原始影像在观片框中的默认缩放。</span>
                        </div>
                        <Select
                          className="profile-select"
                          aria-label="影像默认视图"
                          items={[{ value: "fit", label: "适应视口" }]}
                          defaultValue="fit"
                          disabled
                          size="lg"
                        />
                      </div>
                      <div className="profile-preference__row">
                        <span className="profile-list__icon" aria-hidden="true">
                          <Monitor size={17} strokeWidth={1.7} />
                        </span>
                        <div>
                          <strong>默认工作台</strong>
                          <span>登录后优先进入的业务页面。</span>
                        </div>
                        <Select
                          className="profile-select"
                          aria-label="默认工作台"
                          items={[{ value: "diagnosis", label: "影像判读" }]}
                          defaultValue="diagnosis"
                          disabled
                          size="lg"
                        />
                      </div>
                    </div>
                  </div>
                </section>

                <section id="privacy" className="profile-section">
                  <Glass
                    variant="regular"
                    className="profile-section__surface"
                    aria-hidden="true"
                  />
                  <div className="profile-section__body">
                    <SectionTitle
                      title="隐私与数据"
                      sub="管理个人数据与使用授权。"
                    />
                    <div className="profile-links">
                      <Link to="/records">
                        <Database
                          size={17}
                          strokeWidth={1.7}
                          aria-hidden="true"
                        />
                        我的判读数据
                        <ChevronRight
                          size={15}
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      </Link>
                      <Link to="/feedback">
                        <MessageSquareText
                          size={17}
                          strokeWidth={1.7}
                          aria-hidden="true"
                        />
                        意见与处理进度
                        <ChevronRight
                          size={15}
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      </Link>
                      <span className="is-muted">
                        <ShieldCheck
                          size={17}
                          strokeWidth={1.7}
                          aria-hidden="true"
                        />
                        隐私政策<span className="profile-chip">暂未开放</span>
                      </span>
                      <span className="is-muted">
                        <ShieldCheck
                          size={17}
                          strokeWidth={1.7}
                          aria-hidden="true"
                        />
                        服务条款<span className="profile-chip">暂未开放</span>
                      </span>
                    </div>
                  </div>
                </section>
              </div>
            </div>

            <section className="profile-section profile__card--recent">
              <Glass
                variant="regular"
                className="profile-section__surface"
                aria-hidden="true"
              />
              <div className="profile-section__body">
                <div className="profile-recent__head">
                  <SectionTitle
                    title="判读概览与最近记录"
                    sub="与判读记录页使用同一份真实数据。"
                  />
                  <Link className="profile-summary__link" to="/records">
                    查看全部判读记录
                    <ArrowRight
                      size={14}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                  </Link>
                </div>
                <div className="profile-summary__grid">
                  <div>
                    <span>全部记录</span>
                    <strong className="num">
                      {statsLoading ? "—" : hasStats ? stats.total : "—"}
                    </strong>
                  </div>
                  <div>
                    <span>
                      {pageScope
                        ? `最近 ${PROFILE_SAMPLE} 条待复核`
                        : "待人工复核"}
                    </span>
                    <strong className="num">
                      {statsLoading
                        ? "—"
                        : hasStats
                          ? stats.awaitingReview
                          : "—"}
                    </strong>
                  </div>
                  <div>
                    <span>
                      {pageScope
                        ? `最近 ${PROFILE_SAMPLE} 条高风险`
                        : "高风险"}
                    </span>
                    <strong className="num">
                      {statsLoading ? "—" : hasStats ? risk.value : "—"}
                    </strong>
                  </div>
                </div>
                <p className="profile-summary__note">
                  {pageScope
                    ? `全部记录为服务端总数；其余两项只统计最近 ${PROFILE_SAMPLE} 条${risk.note ? `（${risk.note}）` : ""}。`
                    : (risk.note ?? "数字来自服务端全量聚合。")}
                </p>
                {!statsLoading && serverStats === null && hasStats ? (
                  <p className="profile-summary__note">
                    服务端聚合暂不可用，高风险与待复核只统计最近{" "}
                    {PROFILE_SAMPLE} 条。
                  </p>
                ) : null}
                <div className="profile-recent__body">
                  <div className="profile-recent__title">
                    <h3>最近判读</h3>
                    <span>按时间倒序展示最近三条</span>
                  </div>
                  {sampleFault && recent.length === 0 ? (
                    <p className="profile-recent__empty">
                      判读记录这会儿没读出来，稍后再来，或去
                      <button
                        type="button"
                        className="profile-text-button"
                        onClick={() => {
                          void sampleQuery.refetch()
                          void statsQuery.refetch()
                        }}
                      >
                        重试
                      </button>
                      。
                    </p>
                  ) : recent.length === 0 ? (
                    <p className="profile-recent__empty">
                      {sampleQuery.isPending ? "读取中…" : "还没有判读记录。"}
                    </p>
                  ) : (
                    <ul className="profile__recent">
                      {recent.map((item) => {
                        const reading = summaryProbabilityReading(item)
                        return (
                          <li key={item.id} className="profile__recent-item">
                            <Link
                              className="profile__recent-link"
                              to={`/records/${item.id}`}
                            >
                              <span className="profile__recent-name">
                                {item.aiRejected
                                  ? "AI 拒识"
                                  : item.result || "未给出判读结果"}
                              </span>
                              <span className="profile__recent-meta">
                                <span className="num">
                                  {formatTimestamp(item.createTime)}
                                </span>
                                {!item.aiRejected ? (
                                  <>
                                    <span className="profile__recent-conf">
                                      <span className="readout__label">
                                        {reading.label}
                                      </span>
                                      <span className="num">
                                        {confidencePercent(reading.value)}
                                      </span>
                                    </span>
                                    <RiskTag
                                      risk={severityRisk(
                                        item.severity ?? undefined
                                      )}
                                    >
                                      {severityLabel(
                                        item.severity ?? undefined
                                      )}
                                    </RiskTag>
                                  </>
                                ) : null}
                              </span>
                              <ChevronRight
                                className="profile__recent-arrow"
                                size={15}
                                strokeWidth={1.8}
                                aria-hidden="true"
                              />
                            </Link>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>
      <DisclaimerBar />
    </div>
  )
}
