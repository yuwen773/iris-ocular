# web/ · 设计规则速查

> 本目录是 Iris 的**产品前端**（React 19 + Vite + Tailwind v4）。
> 完整设计系统在仓库根的 `DESIGN.md`（**Iris 2.2 · Adaptive Visual System**，目标规范）；
> **色值一律以 `src/styles/tokens.css` 为准**（已实现的事实）。
> 本文只记 `web/` 相关的规则与速查，**不抄数值**——抄下来就会漂。
> 要改样式、不确定写进哪个文件 → `src/styles/README.md`（文件归属 + 共享原语清单）。

## 方向

**同一套品牌身份，四种表达强度；两条视觉产品线**（2026-11-13 Visual Completion）：

- **用户端 = Blue Optical Glass**：`/`、`/news`、`/login`、`/register`、`/diagnosis`、
  `/agent`、`/profile`、`/records` 全部统一蓝青光学玻璃品牌——钴蓝、银蓝、冰青、
  悬浮玻璃导航、光学虹膜标。**场景差异只体现在内容密度与面板材质上，
  不等于品牌身份变化**；不允许通过 scene 变体回退旧仪器视觉（纸面胶囊、
  橙色底线、实体仪器风格）。
- **管理端 = Purple Medical SaaS**：`pages/admin/*` 采用紫白医疗 SaaS 视觉
  （参考代号 G），独立 `--admin-*` 令牌，紫色承担管理品牌/主操作/当前导航/
  精选卡/图表强调；医学严重度仍用 `--risk-*`，紫色不冒充医学风险。

场景决定圆角与动效预算；**没有"全站通用"的一套控件外观**。
细则见根 `DESIGN.md` 的 Overview / Layout / Components。

## 规则（写代码时必须遵守）

1. **先定场景再写样式**：Clinical 用直角 + 信号橙语义（主 CTA 见下条口径，
   RecordSheet 纸面不动）；Management 用 8–12px 圆角 + **管理紫 `--admin-*` 主操作**
   + 分类数据色；Brand 用 24–38px 圆角 + 玻璃材质 + 钴蓝；
   Intelligence 用 12px 圆角 + 运行态蓝/青。**组件规则见根 `DESIGN.md` → Components。**
   **主 CTA 口径：Brand/Intelligence 钴蓝、Management 管理紫；Clinical 分两层——
   `.btn` 基类是墨色，但 Clinical 路由统一带 `.is-brand-page`，实际渲染为钴蓝
   （基类归组件，外壳归场景，两层都不算错；见根 `DESIGN.md` → Components → Buttons）。**
2. **三套语义色互不顶替**：`--signal`（临床重点/当前态）、`--brand-*`（品牌身份）、
   `--risk-*`（医学严重度）。信号橙**不是主 CTA 色**、不大面积填充；
   承载文字时用 `--signal-text`（纸面 `#bd4515`，暗底 `#ef7a45`）——`--signal`
   的对比度不够做正文色。
3. **严重度与品牌解耦**，永远同时给文字标签（`RiskTag`）。颜色不是唯一信息载体。
4. **一切数字用 `--font-mono` + `tabular-nums`**：置信度、概率、计数、耗时、时间戳、哈希。
5. **衬线标题 weight 只允许 400**（`--font-serif`）。禁 700+、禁斜体。
   品牌拉丁字用 `--font-brand`（Manrope，**无汉字，不许兜底中文**）。
6. **圆角只用令牌梯** `--radius-none/hair/sm/chip-xs/chip-sm/md/chip/field/lg/`
   `panel-sm/panel/xl/2xl/pill/circle`，管理端另用 `--admin-radius-control/card/card-lg`；
   按场景取，不写像素自由值，不堆圆角。
7. **发丝线优先于阴影**。需要抬升用极淡的墨色阴影，禁用纯黑投影
   （品牌玻璃用 `--brand-shadow`）。
8. **纸面原语 `--paper-*` 不参与主题翻转**：判读记录在任何主题下都是同一张白纸。
9. **装饰必须服从信息**：不用粒子、扫描线、光环、圆形渐变、居中大标题。
   动效分两类——**氛围动效**（材质自身在动，不要求绑定业务事件，**只限 Brand**，
   渲染开销按下方规则逐场景实测）与**状态动效**（表示系统在做什么，**必须**绑定
   真实后端事件/请求状态）。状态动效**四个场景都允许**：Clinical 与 Auth 的上传、
   提交、保存、加载、错误反馈同样是真实状态，只是表现更克制；
   **任何场景都禁止假进度、虚构执行状态与无意义的伪加载**。
   **GPU 数量、离屏停帧、动效偏好的实时订阅、手动暂停这四项按场景实测评估**
   （2026-12-08 首批改版，不再全站一刀切）：每个场景写清自己用了几条渲染循环、
   帧在什么条件下停、偏好变化怎么生效、能不能手动停。两条底线不变：
   **降级后控件仍可操作**（WebGL 不可用 / 上下文丢失 / 减少动效时不能留下点不动的
   控件或空白画布），**状态动效继续绑定真实请求或事件**。
   见根 `DESIGN.md` → Components → Named Rules（The Measured Motion Budget Rule）。
10. **不虚构业务能力**：界面上的每个数字都能追到后端端点与口径；
    **设计稿里有 ≠ 产品里有**。
11. **术语**：界面用「判读」，不是「诊断」；只有「诊断 Agent」保留为产品名。
12. **口径**：置信度一律百分比一位小数，缺省 `—`；分页量与全量不得混排而不标注。
13. **页面骨架按页面类型选**：只有台账页（`RecordsPage`、`pages/admin/` 下的
    列表页 users/news/diagnosis/knowledge）用「KPI 条 + 章节说明 + 台账行」；
    管理端概览页以 KPI 与趋势为主；**数据分析页（B2，2026-11-22）是工作台**——
    首屏是「数据可用性摘要 + 分区标签」，四个分区（分析概览 / 判读与复核 /
    模型与图像质量 / 数据质量）各自回答一个问题，读数可逐个展开口径；
    它**不再复刻仪表盘 KPI，也不做无口径的图表陈列**。新闻编辑页以表单为主，
    别给 `pages/admin/*` 每页都加四列 KPI；登录/注册是品牌双栏，
    个人中心是资料区 + 读数卡，资讯是编辑式列表，诊断页是上传槽 → 记录纸。
    逐路由归属见根 `DESIGN.md` → Layout；加载/错误/空态见根 `DESIGN.md` → Components → States。
14. **品牌首屏**：外层画布全幅，玻璃外壳在 1240px 版心内，光带裁在壳里（根 `DESIGN.md` → Layout）。
15. **公开路由共用一个产品外壳**（R2.5，根 `DESIGN.md` → Components → Navigation）：`/`、`/news`、
    `/diagnosis`、`/agent`、`/profile`、`/records` 用同一个顶栏组件与导航数据。
   **首批改版（2026-12-08）**：桌面按 DS-00 母版排列——品牌在左、跨产品目的地居中、
   右侧只有「主题切换 / 通知 / 账号」。**顶栏不再放主 CTA**（「开始判读」在首页首屏与
   判读页任务条上）；「记录」与通知只在登录后出现，多智能体协作仍受
   `VITE_COLLABORATION_ENABLED` 控制；手机保留侧边抽屉，账户菜单与浮层沿用现有行为。
    **U2 收紧（Visual Completion）**：scene 只允许改背景透明度与空间密度，
    **不允许**通过 `scene="clinical"` / `scene="intelligence"` 换回旧版纸面胶囊、
    橙色底线、实体仪器风格；所有用户端主页面的导航视觉必须连续。
    **不许再新增第二个顶栏实现**；管理端保留独立紫色 SaaS 侧栏，认证页不塞产品导航
    （但共享品牌身份：光学虹膜标、Manrope 字标、蓝青光学背景，U6）。
    页脚按页面性质取完整 / 精简 / 免责 / 不展示，不强行占用工作区。
16. **图标统一走 lucide-react**（2026-11-13 全站治理）：通用 UI 图标一律用
    `lucide-react` 的**静态命名导入**（保持 tree-shaking，不装第二套图标库）。
    常用尺寸 12/14/16/18/20px、`strokeWidth` 1.75–2.5 按语境取；颜色走
    `currentColor` 或语义令牌，不写独立色值。纯装饰图标必须 `aria-hidden`，
    图标按钮必须有可访问名称。**自定义 SVG 仅用于**：品牌图形（Prism 静态降级；
    光学虹膜标自 v1.0 起用品牌包 PNG，不再手写 SVG）、医学图形（AssistantMessage 眼形标、上传槽取景框）、
    数据可视化（ConfidenceDial）或 Lucide 无法满足的特定设计需求；
    新增手写功能性图标必须在此说明理由。品牌验收过的精细图形（主题切换
    半满读数环）不替换。
17. **滚动条全站一套，不在页面里另写**：透明轨道 + 从 `--fg` 派生的胶囊滑块，
    尺寸与浓度由 `--scrollbar-*` 令牌控制（根 `DESIGN.md` → Elevation & Depth）。页面级滚动、
    弹层正文、侧栏、消息流、输入框自动一致；只有滚动驱动动画容器
    （`ScrollExpand`）显式隐藏。**禁止**在页面文件里写 `::-webkit-scrollbar`
    或 `scrollbar-color`，否则会出现第二套滚动条。
18. **组件底座是 Base UI，`components.json` 是生成约束不是现状**：
    `src/components/ui/` 里的 `dialog.tsx` / `menu.tsx` 是 Base UI 的薄封装，
    **不是** shadcn 生成物；本项目不装 shadcn 生成的组件，也不再装 CVA /
    `tw-animate-css`。但 `components.json`（style `base-nova`、`iconLibrary:
    lucide`、`aliases` 指向 `@/components` 与 `@/lib/utils`）要留着——
    它约束「将来用 `shadcn` CLI 起手时生成什么、落在哪、用哪套图标」。
    `src/lib/utils.ts` 的 `cn` 仅为 CLI 的落点而存在，**不是**运行时依赖。
    生成出来的组件必须按本文件的令牌与语义色改写后才算完成，
    不允许直接进代码库就算数。

19. **首批统一控件走 Glisse**（2026-12-08 首批 UI 改版）：**按钮、分段控件、工具条**
    用 `glisse@1.0.2`（MIT，许可登记在 `src/components/brand/THIRD-PARTY-NOTICES.md`）。
    - 颜色与材质一律走 Iris 令牌：映射写在 `src/styles/glisse.css`（`--lg-*` → `--brand-*`），
      **上游默认色值不进产品**；该文件零字面色。
    - 主题真源仍是 `<html class="dark">`；`data-theme` 是同步给 Glisse 的同一份结果
      （`theme-provider.tsx` 与 `index.html` 防闪烁脚本同帧写两个属性）。
    - 本批控件统一 44px 触控底线（Glisse 的 lg 档是 40px，已在 `glisse.css` 抬高）。
    - **不用它做导航**：`TabBar` / `Toolbar` 的链接是原生 `<a href>`，会整页刷新；
      跨产品目的地继续用 react-router 的 `NavLink`。
    - 折射玻璃需要 WebGL2，不可用或 `webglcontextlost` 时回退 CSS 玻璃，控件仍可操作；
      本批不把玻璃压在影像上，判读原图不受影响。

20. **顶栏 dock 是整块玻璃，不是「透明栏 + 玻璃胶囊」**（2026-12-08，A+）：
    公开路由顶栏用 `src/components/liquid-glass/glass-card.tsx` 的 `GlassCard` 包住
    品牌、导航、右侧控件，参数在 `ProductHeader.tsx` 的 `DOCK_OPTICS_BASE`
    （`bendMode: "bezel"` + 1.6 折射 + 0.9 rim shine）。带顶栏的路由由 App 外壳常驻挂载，
    页面切换只更换内容与右侧菜单状态。
    - 这套玻璃基于 `bilalgursen/liquid-glass`（MIT），本仓维护降级、监听器清理和 React 生命周期适配。
      源码纳入本仓 TypeScript 与 ESLint 检查，许可登记在
      `src/components/brand/THIRD-PARTY-NOTICES.md`。
    - 它与 Glisse 是两套引擎，各自负责一段：dock 用 GlassCard，按钮 / 分段 / 工具条用 Glisse。
      **不要**把两者混在同一个元素上。
    - 引擎绘制时解析 `--dock-*` 令牌，主题切换由 `<html class="dark">` 驱动。
    - dock 在页面连续滚动时暂停 WebGL 和背景模糊，滚动停稳后按当前位置恢复折射。
      空闲时停帧，减弱动效或减弱透明时使用静态外观。
    - **tint 由可读性定，不由「越透越好看」定**：浅色 0.8、深色 0.75，配合未选中项
      加深一档的 `color-mix`，保证导航压在眼底影像这类明暗反差极大的背景上仍有
      ≥5:1（实测 5.16–7.3 / 7.9–10.1）。再往下调就会跌破 4.5。

## 上下文令牌

组件只消费 `--fg / --fg-2 / --fg-3 / --bg / --hr / --hr-strong` 这组别名，
它们由 `.is-field / .is-sheet / .is-dark / .is-night` 定义。
**不要**在组件里直接读 `--ink / --line`（那会绕过主题与纸面翻转）。
品牌视觉容器另加 `.iris2` 语境类——它**只是容器**，只用在首页首屏（`.home-hero` /
`HeroCompareStage`）；认证页用 `AuthShell` 的 `.auth-auth`，不是 `.iris2`。
`--brand-*` 是**跨场景的令牌**（Agent 运行态、品牌强调都可取用），
两者不是一回事，别把 `.iris2` 当成"用品牌色的开关"。
管理面 `.is-admin` **已落地**（含 `--admin-*` 令牌）；
工作台面 `.is-console` 尚未实现，别提前写依赖它的样式。

## 已知债务

完整清单见本节；旧版偏差表见 `git show 34e94c9a:DESIGN.md` 的 §8。
改到这些地方时顺手修，不要照着复刻：

- ~~Tailwind v4 的 `.overline` 工具类给眉线多加一条上划线~~：**已修 2026-11-13（R2.5-06）**——
  `app.css` 的 `.overline` 显式写了 `text-decoration-line: none`（未分层，优先级高于
  Tailwind 的 utilities 层）；不要照着复刻旧写法，也不要再写新的 `.overline` 变体；
- 断点未完全收敛（2026-11-21 快照：900px 为主断点，640 / 768 次之，另有 480–1600
  之间的历史取值），新写样式只用 390 / 768 / 900，验收过 390 / 768 / 820 / 900 /
  1440 / 1920 六档（根 `DESIGN.md` → Layout 的断点段）；
- ~~管理端仍是旧 B 档外观（主按钮墨色、0 圆角；信号橙只做当前态与焦点环），
  与新规范不一致——Visual Completion 工作包 C（Purple SaaS）落地 `--admin-*`~~：
  **已修 2026-11-13（工作包 C 落地）**——`--admin-*` 令牌、紫色 SaaS 侧栏、
  管理紫主操作与当前导航态均已实现（`tokens.css` + `admin.css`）；
  七页**视觉质量**升级已完成（Bento 构图、台账行操作、Markdown 编辑工作流），证据见
  `docs/design/admin-redesign-after/r1/`；视觉验收仍待人工复核；
- ~~用户端 scene 变体仍存在旧仪器回退~~：**已修**——`ProductHeader` 的 `scene` 只标记
  语境与密度，不再切换旧仪器皮肤（`data-scene` 已无回退样式）；
- ~~认证页仍是橙色 LaserFlow + 暗房叙事~~：**已修 2026-11-13（U6）**，AuthShell
  改为蓝青光学 CSS 背景，LaserFlow 死组件已删除；
- **首页首屏不再挂 GPU 主视觉**（2026-12-08 首批改版；2026-12-09 恢复长页）：
  `/` 的顺序是「中文首屏 → 三张任务卡 → 01 输入 → 02 模型读的结构 → 03 怎么用 →
  04 判读记录 → 05 Agent → 研究与动态 → 信任条 → 判读边界 → 06 开始判读」。
  长页章节沿用改版前的叙事顺序，控件换成 Glisse、颜色全走 `--brand-*`，
  章节骨架是 `.home-chapter`（编号 + 标题 + 注脚 + 发丝线），不各造一套头部。
  首屏三联画面是 CSS + 现有示例素材，
  **没有 WebGL**。首屏右侧的三维纵深由一层 `perspective` + 整组 `rotateY` + 逐卡
  `translateZ` 完成（`.home-stage` / `.home-triptych`），底下的光学弧带是旋转到水平面的
  椭圆 `conic-gradient` 光带 + 外沿高光（`.home-stage__arc`）；两者都是 CSS，**不吃 GPU**。
  卡片边缘被真正折射、平台上的焦散需要 WebGL，本轮**不做**——首屏不再挂第二个渲染器。
  窄屏（<1080px）退回平铺网格，弧带隐藏。因此 `LandingHero` / `ScrollExpand` / `TargetCursor` / `AgentComposer` /
  `AgentScreenDeck` 在生产路由上**已无引用**（`HeroCompareStage` 仍只在开发期
  `/design/hero-compare` 用）。删除它们需要单独授权，本轮只登记；
- 认证页背景（**2026-11-21 修订**，PR #137）：允许引入**一个** GPU 渲染器（当前为
  React Bits · Threads，裸 WebGL2，许可见 `web/src/components/brand/THIRD-PARTY-NOTICES.md`）。
  条件是**四条同时成立**：全页只有一个、画布 `aria-hidden` 纯装饰、WebGL2 不可用 /
  着色器编译失败 / `webglcontextlost` 时退回纯 CSS 光学资产、离屏或标签页隐藏停帧且
  `prefers-reduced-motion` 期间**不续帧也不唤醒**（指针滑过也不行）。
  **2026-12-08 起**，「全页只有一个」「其余页面不允许新增」这类**数量**规定改为
  **按场景实测评估**（根 `DESIGN.md` → The Measured Motion Budget Rule）；
  上面这四条降级条件保留为**该场景自己的实测结论**，新场景要自己测、自己写。
- ~~**两套顶栏并存**（`BrandHeader` / `SiteHeader`）~~：R2.5-01 已收敛为单一
  `ProductHeader` + `scene` 变体；任何新页面都不要再写第三套；
- ~~`--brand-*` 令牌、`.iris2` 容器类与 `--radius-xl/2xl` 只在 PR #52 里~~：
  **已落地**——均在 `tokens.css` 定义，可直接引用；
- **仍有 8 处 `outline: none`（2026-11-21 快照）**：`admin-redesign.css`（2）、
  `admin.css`（2，含 Recharts 图表 wrapper）、`agent.css`（2）、`app.css`（1）、
  `diagnosis.css`（1）。其余多为装饰/弹层容器（焦点不在其上）；
  **Recharts 那处会让图表聚焦时没有可见焦点环**——要改成可见焦点样式，不要留着；
- **管理端仍有 10.5px 大写标签**（`DataTable` 表头、筛选组标签等），
  低于 11px 下限；新增标签一律 ≥11px，改到旧标签时顺手提到 11px。

2026-11-10 验收批次已修掉的（别再当成债，也别照着复刻旧写法）：

- 正文三级色曾只有 2.89:1——现已提到 4.5:1（`--paper-ink-3: #676e72`，
  `--on-dark-3: #8d948f`）；
- 橙色文字改走 `--signal-text`（纸面 `#bd4515`），`--signal` 只做标记与边框。
