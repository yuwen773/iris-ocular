# Iris DS-01 · 设计系统只读深度审计

日期：2026-11-30 ｜ 状态：DS-01_COMPLETE（只读审计完成，未修改 Iris 仓库）
基线：`t3/ds01-design-system-audit` @ `16cc65b8`（`master` 上 #177 之后的 HEAD）｜ `web/` 版本 1.1.0

本报告回答三个问题，顺序不能颠倒：

1. **现有代码里哪些东西值得保留**（新规范应继承的资产）；
2. **哪些东西必须替换**（与 DS-00 方向冲突的视觉/参数层）；
3. **哪些东西是历史技术债**（不是方向问题，是执行债，改到哪修到哪）。

最后给出 DS-02 的输入：需要 owner 裁定的方向问题、令牌域候选、组件/页面新建清单、工程优先级。
**本阶段没有修改任何代码、令牌、文档、CI、权限或发布状态；没有采集运行截图。** 报告写在交接包内，
Iris 仓库保持干净。

---

## 0. 结论摘要

**一句话判断：现有系统不是“推倒重来”的对象，而是“语义分层正确、参数层未令牌化、视觉执行分两代”的系统。**
新版设计规范应当**继承 `tokens.css` 的架构**，而不是另起一套；真正的新建集中在 6 个令牌域和 5 类页面原语。

### 0.1 五个值得保留的资产

| # | 资产 | 为什么保留 | 证据 |
|---|---|---|---|
| K1 | **令牌真源 + 上下文别名**（`--fg/--bg/--hr` 由 `.is-*` 语境类定义） | 新方向仍需要同样的主题/语境切换；重写等于重付一遍双主题成本 | `web/src/styles/tokens.css:14-163`、`:316-487` |
| K2 | **纸面原语 `--paper-*` 永不随主题翻转** | 与 DS-00 A07「M0 医学实体表面」完全同向；是安全底线，不是审美偏好 | `tokens.css:21-34`、`:331-360`、`:652-654` |
| K3 | **语义轴分离**（signal / brand / risk / admin / danger / viz） | DS-00 A08 要求的正是“操作危险、任务状态、医学风险、复核语义”分开；现有系统已有骨架，只缺两条轴 | `tokens.css:47-89`、`:163-287` |
| K4 | **对比度测试 + 硬编码色棘轮** | 现有系统已有真门禁（50 个对比度断言 + 按文件计数棘轮），新规范可以直接扩展而不是从零建 | `tokens.contrast.test.ts:61-410`、`hardcoded-colors.test.ts:16-80` |
| K5 | **签名组件与外壳**：`RecordSheet`、`RiskTag`、`ConfidenceDial`、`ClassScale`、`ProductHeader`、`AuthShell`、`AdminLayout`、Base UI 弹层 | 这些是产品的“识别度”和真实业务语义所在；重写风险高、收益低 | `RecordSheet.tsx:71`、`RiskTag.tsx:4`、`ProductHeader.tsx:29`、`AuthShell.tsx:46`、`AdminLayout.tsx:75` |

### 0.2 五个主要的方向性替换层（另有 R6 材质、R7 品牌标，见 §3.2）

| # | 替换项 | 现状 → 目标 | 依据 |
|---|---|---|---|
| R1 | **浅色中性色温** | 暖骨白/绿灰（`--field #f3f4f1`、`--surface-2 #e9ebe6`）→ 银蓝中性（DS-00 N0–N800） | `tokens.css:15-19`；DS-00 F01 `01 Color System` |
| R2 | **深色基底** | 绿黑（`--night-bg #0b0d0c`、`--surface #1d2220`）→ 深海蓝（DS-00 BG 950 `#0B1220` / BG 900 `#0F1A2B`） | `tokens.css:99-101`、`:524-528`；DS-00 F02/T04 |
| R3 | **字体层级** | 衬线领衔（Display/Headline 均为 Noto Serif）+ 正文 15px → 无衬线领衔（H1 32/48、H2 24/36、Body 14/16） | `tokens.css:104-114`；`DESIGN.md:74-130`；DS-00 F01/F02 `02 Typography` |
| R4 | **圆角梯** | 19 个令牌、18 个不同值（0/2/3/4/5/7/8/9/10/11/12/18/20/22/24/38/999/50%）→ 5 档（4/8/12/16/24）+ pill/circle + 临床 0 | `tokens.css:129-148`；DS-00 F01/F02 `03 Geometry`；A06 |
| R5 | **语义色集合** | 3 条轴（signal/brand/risk）+ admin/danger/viz → 增加**操作状态**（success/info/warning）与**AI/智能体身份**两条轴；风险色保留 ink 变体 | `tokens.css:47-89`；DS-00 F01/F02 `Color System`、A08 |

> 注：DS-00 F01 与 F02 自身在字阶（32/24/14 vs 48/36/16）、间距（含 64 vs 含 48）、主色（#285AC5 vs #3B82F6）
> 上并不一致（DS-00 A04/A05 已登记）。本报告只登记“方向”，具体值必须由 DS-02 统一后用对比度实测锁定。

### 0.3 七类历史技术债（不是方向问题）

| # | 债务 | 量化 | 证据 |
|---|---|---|---|
| D1 | 硬编码颜色 | 217 处（app 97、brand 75、auth 22、admin 13 为主） | `hardcoded-colors.test.ts:16-44`；CSS 审计计数 |
| D2 | 字号未令牌化 | 899 条 `font-size`、71 个值、0 个字号令牌；6 处 <11px | `tokens.css` 无字号；`admin-redesign.css:1860`、`agent.css:2398/2422`、`brand.css:951`、`fault.css:440/532` |
| D3 | 间距未令牌化 | 2,156 条 padding/margin/gap、约 30 个像素值、0 个间距令牌 | 全量 `web/src/styles/*.css` |
| D4 | 断点碎片化 | 122 个 `@media`（其中 97 个带宽度）；标准 900(25)/768(10)/390(3)，另有 20 个非标准/未收敛宽度值（480–1600；640 被文档列为次要档）；Agent 另用 1023 | `AgentPage.tsx:54`、`agent.css:2544`、`DESIGN.md:328` |
| D5 | 两代状态视觉并存 | `fault.css`（577 行）+ `system-states.css`（691 行）；`FaultNote` 15 个调用点；`IrisSectionError` 仅资讯线 | `FaultPanel.tsx:37`、`IrisSectionState.tsx:19`、`NewsPage.tsx:155` |
| D6 | 历史层反压当前层 | `admin-redesign.css`（1,971 行）在 `admin.css` 之后加载，覆盖 `.admin-btn`/`.admin-dt`/`.panel`；`.feature-card` 约 20 条规则零引用 | `AdminLayout.tsx:1-3`、`admin-redesign.css:108/336/822/851-937` |
| D7 | 文档与代码漂移 | `DESIGN.md` 说 `/diagnosis` 带 `.is-sheet`（实际没有）；说表头 10.5px（实际已 11px）；CSS 契约文档基线是 `origin/ui@b805377f` 且声称的 `@theme` 桥接在当前 HEAD 不存在 | `DESIGN.md:317/414`；`styles/README.md:33`；`docs/architecture/css-architecture-contract.md:6/54` |

### 0.4 三个必须先裁定的方向问题

1. **字体方向**：产品 UI 是否全面转向无衬线（DS-00 F01/F02），衬线只保留在判读报告/长文？
   这决定 899 条字号声明怎么收敛，也决定 `RecordSheet` 的身份是否保留。
2. **中性色温与深色基底**：是否接受“银蓝光境 / 深海光域”，把现有暖骨白与绿黑基底整体换掉？
   这是全站最大的一次视觉迁移，必须 DS-04 真浏览器对比后再冻结。
3. **场景模型**：继续维持文档里的四场景（Brand/Management/Intelligence/Clinical），还是承认代码事实
   ——两条产品线（用户端蓝玻璃 / 管理端紫 SaaS）+ 密度变体？当前所有用户路由都挂同一组
   `is-field is-brand-page`，场景只存在于各页 CSS 文件里（见 §2.2）。

### 0.5 复用账（“减少返工”的具体含义）

| 处置 | 范围 | 估算 |
|---|---|---|
| **原样复用** | 令牌架构、纸面原语、语义轴骨架、`RecordSheet`/`RiskTag`/`ConfidenceDial`/`ClassScale`、`ProductHeader`/`AuthShell`/`AdminLayout`、Base UI、对比度测试、字体子集、主题切换、状态语义、品牌视觉守卫 | 组件与基础设施的绝大多数 |
| **只换皮（不动 DOM/API）** | 按钮、卡片、表格、导航、页面骨架、状态组件、图表容器 | 大多数页面 |
| **新增** | 6 个令牌域（space/text/elevation/status/ai/material）+ 5 类页面原语（workbench/forms/controls/unauthorized/filters） | 有限新增 |
| **重写** | 没有必须整组件重写的对象；`DoctorReviewsPage` 是唯一需要“补结构”的页面，但它默认关闭且可增量改 | 极少 |

这就是“继承 `tokens.css` 架构”与“另起一套”的差别：前者新增量有限，后者会把 228 条颜色、19 个圆角、
现有语境类与测试全部变成双轨，返工面立刻放大。

---

## 1. 基线与方法

### 1.1 基线

| 项 | 值 |
|---|---|
| 工作树 | `D:/Dev/worktrees/eye-diagnosis/t3-ee625cd1-c7d4fad25d5eccba` |
| 分支 | `t3/ds01-design-system-audit` |
| HEAD | `16cc65b8 feat: 打通资讯精选的管理员运行时入口与工作台交互（N1/N2 · 含免费额度分类） (#177)` |
| 工作区 | clean（审计开始时） |
| 产品前端 | `web/`：React 19 + TypeScript + Vite + Tailwind v4；`package.json` version 1.1.0 |
| 设计规范 | 根 `DESIGN.md`（461 行，Iris 2.2 目标规范）+ `web/DESIGN.md`（155 行，速查） |
| 令牌事实 | `web/src/styles/tokens.css`（655 行） |
| 样式体量 | 27 个 CSS 文件、27,077 行；`web/src` 下 350 个 TS/TSX/CSS 文件 |
| 组件体量 | 96 个非测试 TSX 组件、41 个组件测试文件 |

### 1.2 范围与排除

**纳入**：`web/src` 全部样式、组件、页面、路由；根 `DESIGN.md` / `web/DESIGN.md` / `styles/README.md` /
`docs/architecture/css-architecture-contract.md`；后端真实契约（实体、枚举、VO、迁移、控制器）；
`miniapp/scripts/gen-tokens.mjs` 的令牌消费方式。

**排除**：`frontend/`（Vue，已弃用，2026-11-10 起不再开发）、`algorithm/` 的 ML 实现、
管理端紫色品牌风格本身（DS-00 D06 明确保留，只审共享基础设施与语义冲突）。

### 1.3 证据与限制

- 本报告的证据全部来自 **HEAD 的静态代码**；文件行号以该 HEAD 为准。
- **没有运行应用、没有采集截图、没有做真实字体渲染/最差底图对比度/窄屏交互验证**。
  本工作树未安装 `web/node_modules`；DS-00 §7 允许在环境不可用时标注静态核查限制，
  这些留到 DS-04（真浏览器对照）。
- 后端能力映射是静态代码审计；“接口存在”不等于“生产已启用”（协作、医生复核等均有开关）。
- DS-00 图稿中的色值、字号、间距是**候选参数**，不是冻结令牌；本报告引用它们只用于说明方向。

---

## 2. 现有系统解剖

### 2.1 分层

```
web/src/index.css
  @import "tailwindcss" + tokens.css + app.css + shell.css + disclaimer.css + fault.css + system-states.css + markdown.css
       ↓
web/src/styles/*.css        27 个文件，按页面/领域拆分
       ↓
web/src/components/*.tsx    96 个组件；样式通过 className 消费 CSS 类
       ↓
web/src/pages/*.tsx         14 个公开路由 + 9 个管理端路由
```

关键事实：

- **Tailwind 基本只做布局辅助**：`docs/architecture/css-architecture-contract.md` 的 2026-11-18 实测
  显示真实 utility 接近只有 `sr-only`（本次未重跑该脚本）；当前 HEAD 没有 `@theme inline` 语义桥接，
  也没有任何 `@layer` 块（`grep -rn "@theme\|@layer" web/src` 无结果）。CSS 契约文档里描述的桥接
  在当前 HEAD 不存在，属于文档漂移。
- 管理端 CSS 的加载顺序是 `admin.css` → `admin-redesign.css` → `admin-visual.css`
  （`AdminLayout.tsx:1-3`）。`styles/README.md:15,34` 说 `admin-redesign.css` 是“只读历史层”，
  但它**后加载**，在同特异性下覆盖当前层（见 D6）。
- 页面级样式在路由模块中按需引入（`index.css` 注释），首屏只加载全局层。

### 2.2 四场景的实际编码

`DESIGN.md:310-326` 给出逐路由场景表；代码事实是：

- **所有用户路由**（`/`、`/diagnosis`、`/agent`、`/agent/collaboration`、`/doctor-reviews`、`/news`、
  `/profile`、`/records`、`/feedback`、`/notifications`）都使用同一组根类
  `is-field is-brand-page`，只有落地页在暗色下换成 `is-night is-brand-page`。
  证据：`DiagnosisPage.tsx:262`、`AgentPage.tsx:625/637`、`RecordsPage.tsx:126/145`、
  `ProfilePage.tsx:170/189`、`NewsPage.tsx:110`、`LandingPage.tsx:251`。
- **场景差异不在根类**，而在 `ProductHeader` 的 `scene` 属性（只写 `data-scene`，无回退样式，
  `ProductHeader.tsx:37`）和各页自己的 CSS 文件里。
- **文档漂移**：`DESIGN.md:317` 说 `/diagnosis` 带 `.is-sheet`；实际 `.is-sheet` 只出现在
  `RecordSheet.tsx:91`，经 `/records/:id` 到达。`/diagnosis` 是“步骤条 + 双栏 + 内联摘要”，
  不是记录纸（`DiagnosisPage.tsx:274-603`）。

**含义**：如果新规范继续用“四场景”作为组织语言，必须先把场景落到**可验证的根类或数据属性**上；
否则它只是文档概念，工程无法据此做约束。如果承认现状，则应改成“两条产品线 + 密度/材质变体”，
并删除四场景里无法落地的承诺。

### 2.3 两条产品线

| 产品线 | 令牌 | 外壳 | 状态 |
|---|---|---|---|
| 用户端 Blue Optical Glass | `--brand-*`、`--paper-*`、`--signal`、`--risk-*` | `ProductHeader`（唯一顶栏）+ `AuthShell` | 生产 |
| 管理端 Purple Medical SaaS | `--admin-*` 全套 + 共享 `--risk-*` | `AdminLayout` + `AdminGate` + 9 页 | 生产，独立风格保留 |

管理端不是“待迁移到蓝色”的对象（DS-00 D06）；它只共享令牌机制、状态语义与部分基础组件
（`DataTable`、`StatTile`、`Base UI` 弹层）。

### 2.4 主题与纸面

- 主题真源是 `<html class="dark">`，不是系统偏好：`index.html` 预涂 + `theme-provider.tsx:156-174`
  运行时切换 + `index.css:18` 把 Tailwind `dark:` 改绑到 class。
- `tokens.css:524-648` 翻转 surface/signal/risk/danger/viz/brand/admin；`tokens.css:652-654`
  在暗主题下把纸面钉回白色。
- 五个局部语境：`.is-field`、`.is-sheet`、`.is-dark/.is-night`、`.is-brand-page`、`.is-admin`
  （`tokens.css:316-500`）。其中 `.is-brand-page` 只换画布与发丝线，不碰文字色/临床语义/纸面，
  设计意图正确（`tokens.css:405-443`）。
- **结论：主题架构 KEEP**；主要问题是深色中性基底的色相（绿黑 vs 深海蓝，R2）。

### 2.5 消费方

- `web/` 是主消费方。
- `miniapp/` 通过 `miniapp/scripts/gen-tokens.mjs` 从 `tokens.css` 生成 `tokens.scss`；
  它会跳过 `color-mix()` / `clamp()` / `light-dark()` 令牌（当前只跳过 `--admin-ambient`），
  并从令牌解析 `theme.json` 的导航栏/窗口底色。**新令牌如果大量使用 `color-mix`，小程序会静默缺值。**
- `frontend/`（Vue）使用独立的旧青绿 `--iris-*`，已弃用，不属于新体系。

---

## 3. 资产分类：KEEP / REPLACE / DEBT / NEW

### 3.1 KEEP：新规范应继承的资产

#### K1 令牌架构与上下文别名 —— KEEP

`tokens.css` 的三层结构（原始值 → 语义别名 → 语境类覆盖）是这套系统最值钱的部分：

- 原始值：`--paper-*`、`--brand-*`、`--admin-*`、`--viz-*`。
- 上下文别名：`--bg/--fg/--hr`（组件只消费这一层，`web/DESIGN.md:101-109`）。
- 语境类：`.is-field/.is-sheet/.is-dark/.is-night/.is-brand-page/.is-admin`。
- 228 条颜色声明、19 个圆角令牌、7 个阴影令牌、6 个动效令牌（`tokens.css:14-287`）。

**新规范不应另起变量命名体系**；应在此结构上增加 `--space-*`、`--text-*`、`--elevation-*`、
`--material-*`、`--status-*`、`--ai-*` 等域，而不是把现有 228 条颜色推倒。

#### K2 纸面原语 —— KEEP（不可让渡）

`--paper-*` 永不翻转（`tokens.css:21-34`、`:331-360`、`:652-654`）。这与 DS-00 A07 的
“M0 医学实体表面、玻璃不得覆盖医学结论”同向。判读记录在任何主题、任何外壳里都是同一张白纸；
暗主题只翻页面底，不翻纸。**任何新材质体系必须保留这条。**

#### K3 语义轴分离 —— KEEP，扩展两条轴

现有轴：

- `--signal` 当前态/重点（`tokens.css:47-53`）
- `--brand-*` 品牌身份（`:202-273`）
- `--risk-*` 医学严重度 + ink 变体（`:55-75`）
- `--admin-*` 管理品牌（`:163-200`）
- `--danger` 破坏性数据操作（`:77-89`）
- `--viz-*` 分类数据（`:275-286`）

DS-00 A08 要求把“操作成功/进行中/警告”与“医学风险”分开；现有系统已有 `--danger` 与 `--risk-*`
分开的正确先例，但**没有操作状态轴**（success/info/warning 目前借用 `--risk-*` 或 `--brand-cyan`，
见 `fault.css:14-25`）。新规范应新增 `--status-success/info/warning/error` 与 `--ai-*`，
而不是把 DS-00 的 `#22C55E/#F59E0B/#EF4444` 直接塞进 `--risk-*`。

#### K4 门禁与测试 —— KEEP，扩展

- `tokens.contrast.test.ts`：50 个 `it()`，覆盖正文三级色、图表系列、品牌层、玻璃合成、
  Agent 状态药丸、页脚、管理端（`:61-410`）。
- `system-states.contrast.test.ts`：状态组件对比度、44px 重试、reduced-motion（`:34-72`）。
- `hardcoded-colors.test.ts`：按文件计数的硬编码色棘轮（`:16-80`）。
- 全局 reduced-motion 网：`app.css:2755-2766` 把动画/过渡压到 0.01ms；23 个局部块补充。

**新规范必须同时扩展这些测试**，否则新令牌只是“写进文档”，没有事实约束。

#### K5 签名组件与外壳 —— KEEP

| 组件 | 证据 | 保留理由 |
|---|---|---|
| `RecordSheet` | `RecordSheet.tsx:71`（431 行） | 唯一报告呈现；纸面/夜间皮肤、拒识/复核/溯源齐全 |
| `RiskTag` | `RiskTag.tsx:4` | 严重度永远带文字；14 个调用点 |
| `ConfidenceDial` | `ConfidenceDial.tsx:33` | 24 刻度环 + 等宽读数；不靠颜色单独表达 |
| `ClassScale` | `ClassScale.tsx:6` | 带刻度横尺，不是圆角进度条 |
| `ProductHeader` | `ProductHeader.tsx:29` | 公开路由唯一顶栏；`navLinks.ts:13` 单一导航数据源 |
| `AuthShell` | `AuthShell.tsx:46` | 双栏光学品牌空间；P06 方向一致 |
| `AdminLayout/Nav/Gate` | `AdminLayout.tsx:75`、`AdminNav.tsx:100`、`AdminGate.tsx:158` | 独立紫线；9 页一致 |
| Base UI 弹层 | `ui/dialog.tsx:14`、`ui/menu.tsx:23` | 焦点陷阱/inert/滚动锁/嵌套 Esc 已解决 |
| `DataTable` | `DataTable.tsx:85` | 语义表格、排序、分页口径、骨架 |
| `IrisErrorState/IrisPageLoading/IrisSectionError/IrisFormAlert` | `IrisStates.tsx:96/48`、`IrisSectionState.tsx:19`、`IrisFormAlert.tsx:18` | 新一代状态语义与无障碍 |
| `FaultToaster` | `FaultToaster.tsx:291` | 唯一 toast 实现；critical 不可划走 |
| `LatticeLoader` | `LatticeLoader.tsx:25` | 真实在途的 Agent 视觉基准 |
| `HeroFusion` / `Threads` / `ScrollExpand` / `TargetCursor` | `HeroFusion.tsx:156`、`Threads.tsx:254`、`ScrollExpand.tsx:60`、`TargetCursor.tsx:77` | 品牌层氛围动效；已有 GPU/reduced-motion 守卫 |

### 3.2 REPLACE：与 DS-00 方向冲突的层

#### R1 浅色中性色温 → 银蓝中性

- 现状：`--field #f3f4f1`（冷调骨白）、`--surface-2 #e9ebe6`、`--surface-3 #dfe2dc`
  （`tokens.css:15-19`）——整体偏暖/偏绿。
- 目标：DS-00 F01 的中性梯 N0 `#FFFFFF`、N50 `#F8FAFE`、N100 `#F2F6FC`、N200 `#E6EEFA`、
  N300 `#D7E3F3`、N400 `#B8C9E4`、N600 `#6B85AA`、N800 `#2F3C5E`——明显偏蓝。
- 影响：全站画布、卡片、发丝线、暗主题中性面。**这是最大的一次视觉迁移**。
- 建议：新增 `--neutral-0…900` 原始梯，现有 `--field/--surface-*` 作为语义别名指向新梯；
  先在 3 条试点路由（`/`、`/diagnosis`、`/agent`）验证，再全站切换。

#### R2 深色基底 → 深海光域

- 现状：`--night-bg #0b0d0c`、`--dark #161a18`、暗主题 `--surface #1d2220` / `--surface-2 #242a27`
  （`tokens.css:91-101`、`:524-528`）——绿黑相。
- 目标：DS-00 F02/T04 的 BG 950 `#0B1220`、BG 900 `#0F1A2B`、Surface 800 `#172336`、
  Surface 700 `#22344A`、Surface 600 `#2C4464`、Border 600 `#3B5578`、Border 500 `#4C6B95`
  ——深海蓝相。
- 注意：当前 **品牌层暗色**已经是深蓝（`--brand-canvas #0b1425`、`--brand-surface #17263d`，
  `tokens.css:562-563`），但**中性暗色**仍是绿黑。新方向要求两者统一到蓝相，
  这会让 `html.dark` 下的临床/资讯/记录页整体变蓝。
- 影响：暗主题所有表面、发丝线、图表底、玻璃合成。必须 DS-04 用真实内容对比。

#### R3 字体层级 → 无衬线领衔

- 现状：Display/Headline/Title 全部 `--font-serif`（Noto Serif SC），正文 15px，
  等宽 11–13px（`tokens.css:104-114`；`DESIGN.md:74-130`）。
- 目标：DS-00 F01/F02 的 H1 32/48、H2 24/36、H3 20/28、H4 16/20、Body 14/16、Caption 12，
  字重 Semibold/Bold——**无衬线领衔**；F02 的示例标题是 `Iris Intelligence` 无衬线。
- 冲突：这不是“调字号”，是“换字体家族”。`RecordSheet` 的衬线结论是现有识别度的一部分。
- 建议（需 owner 裁定）：**产品 UI 层（导航、按钮、表单、台账、Agent）转无衬线 Manrope/Noto Sans；
  判读报告与长文保留衬线**，把“衬线 = 报告纸”的语义保留下来。这样既接近 DS-00 的现代感，
  又不牺牲医学报告的身份。若 owner 要求全面无衬线，则 `RecordSheet` 需单独评审。

#### R4 圆角梯 → 5 档 + 特殊值

- 现状：19 个圆角令牌（`tokens.css:129-148`），实际使用集中在 `--radius-md`(103)、`--radius-pill`(41)、
  `--radius-lg`(36)、`--radius-sm`(33)、`--radius-circle`(30)、`--admin-radius-control`(25)、
  `--admin-radius-card`(22)、`--radius-xl`(13)；30 处字面值全部能映射到现有令牌（CSS 审计）。
- 目标：4/8/12/16/24（DS-00 F01/F02），加 pill/circle；临床 0 保留。
- 判断：**低风险**。当前已经有 4/8/12/24，只缺 16 作为独立档；把 2/3/5/7/9/11/18/20/22/38
  收敛为 16 或 12/16 即可。管理端 10/18/20 是独立作用域，可保留。
- 注意：`--radius-2xl 38px` 是品牌首屏外壳的识别度；DS-00 的 24px 上限会削弱它。
  建议品牌层保留 38px 作为“首屏外壳”特殊档，或由 DS-02 决定。

#### R5 语义色集合 → 增加操作状态与 AI 轴

- 现状：没有 `--status-success` / `--status-info` / `--status-warning`；`fault.css:14-25` 把
  `info` 映射到 `--brand-cyan`，`success` 没有令牌；`--risk-*` 同时承担医学严重度与部分操作提示。
- 目标：DS-00 F01 的 Semantic 区：成功/正常 `#22C55E`、进行中/信息 `#3B82F6`、
  提示/关注 `#F59E0B`、风险/异常 `#EF4444`、AI/智能体 `#8B5CF6`。
- **关键发现（静态计算，待 DS-04 复核）**：这些亮色在白底上作为**文字**大多不达 4.5:1：
  `#22C55E` ≈ 2.28:1、`#F59E0B` ≈ 2.15:1、`#EF4444` ≈ 3.76:1、`#3B82F6` ≈ 3.68:1、
  `#8B5CF6` ≈ 4.23:1。它们适合做**填充/圆点/描边**，不适合做正文。
  现有系统已经有正确先例：`--risk-normal-ink`、`--signal-text`（`tokens.css:50-75`）。
  新规范必须为每条状态轴定义 **fill / ink / soft / border** 四件套，而不是一个 hex。
- 另：DS-00 的“正常/成功”共用一个绿（F01 的“成功 / 正常 #22C55E”）正是 A08 警告的混色。
  新规范必须把 **操作成功** 与 **医学正常** 分成两条轴（可同色相，但不同令牌、不同语义、不同文字）。

#### R6 玻璃材质分类 → M0–M3，并约束玻璃预算

- 现状：5 种品牌材质（optical / frosted / layered / soft / solid）+ 纸面；`backdrop-filter` 出现在
  agent 16、app 12、records 9、brand 6、auth 4、shell 4、feedback 3、notification 3、admin 3、
  diagnosis 1 处。
- 目标：DS-00 M0 实体表面、M1 柔光玻璃、M2 光学毛玻璃、M3 光谱玻璃；A07 明确
  “M0 医学实体表面、M1 导航/轻工具、M2 浮层/输入、M3 品牌主视觉；不得滤镜影响原图、不嵌套 blur、
  提供实体回退”。
- 映射：M0 ≈ `--paper-surface` / 实体面；M1 ≈ `--brand-glass-soft`；M2 ≈ `--brand-glass-frosted/layered`；
  M3 ≈ `--brand-glass-optical` + Hero 光带。命名和参数需要统一，但底层 CSS 可复用。
- 需要替换的是**使用规则**：records 的 KPI 条/筛选条/列表容器、profile 卡片目前用玻璃
  （`records.css:33-41,72-81,502-510`）；按 A07，这些是信息密集的“实体表面”，应改为 M0 或 M1，
  把 M2/M3 留给导航、浮层与品牌主视觉。诊断页的工具栏有小面积 `blur(6px)`（`diagnosis.css:141`），
  可保留为 M1。

#### R7 品牌标记与字标 → 待矢量化的新鸢尾花标

- 现状：`Wordmark.tsx:13` 使用 `Optical Iris` v1.0 PNG（浅/深两版），副标 `FUNDUS READING`。
- 目标：DS-00 B01 的“鸢尾花 × 虹膜 × 光学镜片 × 智能感知”三瓣花标；B01 是唯一最新方向，
  但矢量、单色、16/32px、深浅底、商标均未验证。
- 判断：**REPLACE 候选，但必须等 DS-05**。当前 PNG 作为过渡保留；新标未矢量化前不得上线。

### 3.3 DEBT：历史技术债（改到哪修到哪）

| ID | 债务 | 证据 | 处置建议 |
|---|---|---|---|
| T1 | 217 处硬编码色 | `hardcoded-colors.test.ts:16-44`；app 97、brand 75、auth 22、admin 13 | 新增一律走令牌；旧值按文件逐步替换；棘轮基线从 224 收紧到实际值 |
| T2 | 899 条字号、71 个值、0 令牌 | 全量 CSS；6 处 <11px（`admin-redesign.css:1860`、`agent.css:2398/2422`、`brand.css:951`、`fault.css:440/532`） | 先建 `--text-*` 梯，新增代码只用令牌；旧值分批收敛；6 处 <11px 顺手修 |
| T3 | 2,156 条间距、0 令牌 | 全量 CSS；12/10/14/8/16/18/6/20… 约 30 值 | 建 4px 基数 `--space-*`；新代码只用令牌；旧值不一次性 codemod |
| T4 | 118 条字面阴影、68 条裸动效时长 | `box-shadow` 176 条中 58 用令牌；transition/animation 217 条中 66 用令牌 | 建 `--elevation-*` / 收敛到 `--motion-*`；新代码只用令牌 |
| T5 | 30 处圆角字面值 | CSS 审计逐条映射（0/50%/999/9/8/5/2/10） | 机械替换为现有令牌；无价值观冲突 |
| T6 | 20 种历史断点 + 4 个容器查询值 + Agent 1023 | 480/520/560/600/640/680/700/760/780/820/860/901/980/1023/1024/1080/1099/1100/1280/1600；`admin-redesign.css:1463-1523` | 新代码只用 390/768/900；旧断点按页面迁移；把 Agent 1023 写进文档或改回 900 |
| T7 | 10 处 `outline: none`，2 处无替代 | `agent.css:1105`（prompt input）、`admin-redesign.css:219`（menu item） | 补 `:focus-visible`；其余 8 处已有替代，保留但登记 |
| T8 | 36 处 `!important` | admin-polish-cms 10、admin-polish-ledger 11、app 10、agent 2、fault 2、admin-redesign 1 | 历史层清理时一并处理；新代码禁止 |
| T9 | 两代状态视觉并存 | `fault.css` 577 行 + `system-states.css` 691 行；`FaultNote` 15 调用点；`IrisSectionError` 仅资讯 | 以 `IrisStates` 为规范族，`FaultNote` 收敛为 inline 变体或管理端冻结皮肤；统一页面级 loading/empty/unauthorized |
| T10 | 三套 unauthorized / 五套 empty / 八处页面级 loading | `EmptyFrame` 四处、`RecordDetailPage.tsx:41` 手写；`IrisEmptyState` 零调用；`AdminDashboardPage.tsx:423`、`RecordsPage.tsx:213` 等 | 建 `UnauthorizedState`；`IrisEmptyState` 要么启用要么删；页面级 loading 统一 |
| T11 | `admin-redesign.css` 反压当前层 | `AdminLayout.tsx:1-3`；覆盖 `.admin-btn`/`.admin-dt`/`.panel`；`.feature-card` 约 20 条零引用 | 先删除死 `.feature-card`；再把仍在生效的规则迁回 `admin.css` 对应段；最后删文件 |
| T12 | 弹层第二/第三套实现 | `MobileNav.tsx:41-57,81-99` 手写 scrim/焦点陷阱；`AgentPage.tsx:743-773` 无焦点陷阱/inert；`LandingPage.tsx:356` 原生 `<dialog>` | 前两处改 Base UI Dialog；Landing 的原生 dialog 可保留（top-layer/inert） |
| T13 | Tabs/分段控件碎片化 | 5 处手写 `role="tablist"` 无 roving focus（`ResourcePanel.tsx:147`、`KnowledgeWorkspace.tsx:145`、`NotificationsPage.tsx:181`、`AdminNewsEditPage.tsx:479`、`AdminNewsWorkbenchPage.tsx:1218`）；11+ 处手写 `role="group"` | Base UI Tabs 为规范；分段控件建一个原语 |
| T14 | 按钮/卡片/KPI 重复 | 6 套按钮 CSS；`.panel` 两处定义；`StatTile` vs `MetricCell`；`EmptyFrame` vs `IrisEmptyState` vs `AdminEmpty` vs `InsightEmpty` | 新规范给一份组件矩阵；旧类按页面迁移，不一次重写 |
| T15 | 表单无共享原语 | 没有 Input/Select/Textarea/Button 组件；`ChatInput`/`PromptBar`/`AgentComposer`/`FilterActions` 各自实现 | 新建 `Field`/`Input`/`Select`/`Button` 薄封装，先服务新页面 |
| T16 | 死代码 | `ShareBar`/`WeekBars`/`SmallMultipleTrend` 零引用（360 行）；`IrisEmptyState` 零调用；`Wordmark compact` 未使用；`FaultNote` panel 分支无生产调用；dev-only hero 变体约 1,270 行 | 删除或移出生产 chunk；dev-only 页面保持 `VITE_DESIGN_PREVIEW` 门禁 |
| T17 | 文档漂移 | `DESIGN.md:317`（`.is-sheet`）、`:414`（10.5px 已过时）、`styles/README.md:33`（`.feature-card` 位置）、CSS 契约文档基线/`@theme` 桥接 | 一次性修文档；把“文档声称已实现”改成“代码事实 + 目标”两列 |
| T18 | 硬编码棘轮松动 | 基线合计 224 vs 实际 217；`agent` 3→0、`fault` 1→0、`auth` 24→22、`admin-redesign` 5→4 | 收紧到实际值；把 `index.css` 与 TSX 内联色纳入扫描 |
| T19 | 局部令牌命名空间 | `--glass-*`（`brand.css:19-66`）、`--aa-*`（`auth.css:23-53`）、`--foot-*`、`--stat-*`、`--roundtable-*` 50+ 个 | 新规范统一到全局域；旧命名空间保留到重写对应页面 |
| T20 | 管理端 KPI 两种呈现 | `StatTile`（工作台）vs `.admin-metric-strip`（Dashboard/Analytics） | 管理端保留独立风格，但 KPI 原语应统一；低优先级 |

### 3.4 NEW：新系统必须新增、现有代码没有的东西

| ID | 新增项 | 为什么现有代码不够 | 建议落点 |
|---|---|---|---|
| N1 | `--space-*` 间距梯（4 基数） | 2,156 条裸值、0 令牌 | `tokens.css` 新域；新代码强制使用 |
| N2 | `--text-*` 字号/行高/字重梯 | 899 条裸值、71 个值、0 令牌 | `tokens.css` 新域 + 响应式 ramp |
| N3 | 操作状态轴 `--status-success/info/warning/error`（fill/ink/soft/border 四件套） | 现无；`fault.css` 借用 `--brand-cyan` | `tokens.css`；扩展 `tokens.contrast.test.ts` |
| N4 | AI/智能体身份轴 `--ai-*` | `--brand-aurora` 只做品牌点缀，不承担“这是 AI 输出”的语义 | `tokens.css`；Agent/协作/报告共用 |
| N5 | 材质令牌 `--material-m0…m3` + 使用规则 | 现有 5 种玻璃命名与 DS-00 M0–M3 不对齐；缺“哪些表面不许玻璃”的规则 | `tokens.css` + `DESIGN.md` 新节 |
| N6 | 高程梯 `--elevation-s1/s2/s3` | 现有 overlay/modal + admin card，缺“发丝线层”的 S1 | `tokens.css`；替换字面阴影 |
| N7 | 工作台外壳原语（P01/P03/P09 共用） | 现有 `DiagnosisPage` 自写步骤条+双栏；`CollaborationWorkspace` 自写三栏；`DoctorReviewsPage` 自写队列 | `components/workbench/`：`WorkbenchShell`、`StudyBar`、`EvidenceRail`、`ReviewQueue` |
| N8 | 统一表单原语 | 无 Input/Select/Textarea/Button 组件 | `components/ui/` 薄封装 + CSS 类 |
| N9 | 统一分段/Tabs 原语 | 5 处手写 tablist、11+ 处手写 group | 基于 Base UI Tabs 的 `SegmentedControl` / `Tabs` |
| N10 | `UnauthorizedState` | 四处 `EmptyFrame` 当未登录、一处手写 | `components/system/` |
| N11 | 记录筛选/查找条（P07） | `RecordsPage` 无筛选/搜索 | `components/records/RecordFilters` |
| N12 | 个人中心安全/偏好/隐私区（P10） | `ProfilePage` 只有身份、统计、最近、资料表单 | `ProfilePage` 新增三区；需后端能力核对 |
| N13 | 状态字典/口径组件 | 后端 8 类、拒识原因、复核状态、授权状态散落在各页 | `lib/domain.ts` 单一字典 + `StatusText` 组件 |

---

## 4. 与 DS-00 的逐条对照（A01–A14）

| DS-00 ID | DS-00 发现 | 当前代码事实 | 裁决 |
|---|---|---|---|
| A01 | T01 首页双主题板重绘 Hero 并加入 50万+/10万+ 数据 | 当前 `LandingPage` 文案不含任何规模/准确率宣称；使用真实 8 类概率示例并标注“示例影像，非真实患者” | **已符合**；新规范不得把 T01 的宣传数字带入 |
| A02 | 主题板与母版不完全等同 | 当前主题由 `html.dark` + 令牌翻转实现，不是图片映射；同一 DOM 换主题 | **已符合**；继续用令牌，不用“主题截图” |
| A03 | 多 Agent 三次生成的布局漂移；P03 为唯一母版 | 当前 `/agent/collaboration` 是三栏（角色/时间线/证据），后端角色恰好 4 个；P03 示意 5 个 | **布局符合、角色数不符**；UI 不得渲染 5 个角色（见 §5） |
| A04 | F01/F02 字阶冲突 | 当前只有一套字阶（衬线 Display/Headline + 正文 15）；DS-00 未统一 | **待 DS-02 裁定**；不要把 F01 或 F02 任一套直接当规范 |
| A05 | 色值/主色命名/间距档位不一；8pt 与 4/12 混用 | 当前颜色有令牌但中性是暖骨白；间距无令牌、约 30 个裸值 | **DS-02 建唯一语义源**；本报告 N1/N2 |
| A06 | 圆角探索出现 4/8/12/16/24/38 | 当前 19 个令牌，使用集中在 4/8/12；30 处字面值全部可映射 | **可收敛**；建议 4/8/12/16/24 + 临床 0 + 品牌 38 特例 |
| A07 | 玻璃覆盖医学结论/风险/证据 | 纸面原语保护了 `RecordSheet`；但 records/profile 的 KPI/筛选/卡片用玻璃，诊断工具栏有 `blur(6px)` | **部分符合**；按 M0–M3 重划玻璃预算 |
| A08 | 绿色同时表达成功与正常 | 当前 `--risk-normal` 是医学正常；**没有**操作成功令牌；`fault.css` 的 info 借用品牌青 | **需新增状态轴**；不要把 `#22C55E` 同时给成功和正常 |
| A09 | 响应式图出现 DICOM/100MB/12 秒等不可信内容 | 当前响应式以 900 为主，Agent 1023，历史断点 20 种；没有 DICOM/批量导出文案 | **结构基本符合**；断点需收敛；不可信内容未进入产品 |
| A10 | 临时 Logo 不统一；B01 需几何统一 | 当前统一使用 Optical Iris PNG 两版；B01 尚未矢量化 | **过渡保留**；B01 矢量化 + 小尺寸/商标验证后再替换 |
| A11 | 旧规范 Light over Measurement / 纸面/直角/等宽与新方向可能冲突 | 根 `DESIGN.md` 已重写为 Iris 2.0/2.2（四场景），但仍是衬线领衔 + 暖骨白；`frontend/` 旧青绿已弃用 | **部分冲突**；R1/R2/R3 是主战场；纸面/等宽/发丝线保留 |
| A12 | 图稿版本 v2.0 与项目版本冲突 | 当前项目设计版本是 **Iris 2.2**（2026-11-21 起）；DS-00 图稿标 v2.0 | **命名冲突**；新规范版本名由 DS-05 定，不沿用图稿 v2.0 |
| A13 | 无关猫图/重复板 | 不在代码库；无影响 | **无需处理** |
| A14 | 组件板/状态板含假数据与未核实枚举 | 当前有真实状态组件，但前端存在少量越界读数（见 §5.3） | **需清理**；新规范绑定真实协议 |

---

## 5. 真实业务能力映射（新规范能画什么、不能画什么）

### 5.1 可以由后端真实渲染的

| 能力 | 真实字段/枚举 | 证据 |
|---|---|---|
| 八类判读 | `normal / amd / cataract / diabetes / glaucoma / hypertension / myopia / other` | `DiagnosisCategoryEnum.java:8-15` |
| 模型概率 | `probability`（0–100 百分数）、`classificationProbability`（0–1，可选） | `DiagnosisEvidence.java:87-88`、`diagnosis.proto:59-61` |
| **置信度** | 仅 `calibrationStatus == CALIBRATED` 时暴露 `confidence`；否则为 `null` | `DiagnosisEvidence.java:179-181`；`DiagnosisResultVO.java:155-157` |
| 拒识 | `aiRejected` + `abstainReason ∈ QUALITY_FAIL/OOD/LOW_CONFIDENCE/NOT_ASSESSED/MODEL_NOT_LOADED` | `Diagnosis.java:107-110`；`V1:282-283` |
| 图像质量 | `qualityScore`、`qualityReasons`、`imageQualityState ∈ PASSED/FAILED/NOT_EVALUATED` | `Diagnosis.java:124-140` |
| OOD | `oodStatus ∈ NOT_EVALUATED/IN_DISTRIBUTION/OUT_OF_DISTRIBUTION/EVALUATION_FAILED`、`oodScore` | `diagnosis.proto:11-17`；`Diagnosis.java:127-130` |
| 模型证据 | `modelVersion`、`weightSha256`、`preprocessVersion`、`inferencePolicyVersion`、`calibrationVersion` | `Diagnosis.java:111-134` |
| 复核状态 | `PENDING_AI / AI_ONLY / AWAITING_REVIEW / REVIEWED / OVERRIDDEN` | `HumanReviewStatus.java:21-25` |
| 医生草稿复核 | `PENDING / APPROVED / REJECTED / INVALIDATED` + `note/decidedBy/decidedAt` | `V1:366-384`；`DoctorReviewService.java:97-132` |
| 授权 | `OFFERED/APPROVED/EXPIRED` + RESTRICTED 存储 | `PatientAuthorizationService.java:124`；`domain.ts:321-339` |
| 证据引用 | `Citation(documentId,title,source,documentVersion,governanceVersion,chunkIndex,excerpt,...)` | `ControlledEvidenceRetriever.java:95-96` |
| 协作事件 | 4 角色 + 16 类领域事件（另有 `run.heartbeat`）+ 7 个 run 状态 | `CollaborationEvents.java:18-31`；`CollaborationRunService.java:22` |

### 5.2 代码里没有、设计稿里出现的能力（不得实现/不得宣称）

| DS-00 图稿元素 | 后端事实 | 结论 |
|---|---|---|
| DR 分级 / 0.93 分数 | 8 类分类，无 DR 分级字段；分数是概率不是校准置信度 | 只能显示“糖尿病”类 + 概率（标注未标定） |
| 医学证据 Tab 的文献数量 | 只有 RAG `ResourceRef`/`Citation`，无文献库/计数 | 不得显示“3 篇文献”这类无源计数 |
| 多图加号 / 旋转 / 对比度工具 | 上传单图；无多图/影像工具端点 | 不实现 |
| DICOM / 100MB / 预计 12 秒 | 无 DICOM；无预计耗时 | 不实现 |
| 热力图 / 病灶定位 | proto 只有 label+probability；无 gradcam/bbox | 不实现 |
| 批量导出 | 只有批量删除；无导出端点 | 不实现 |
| 分享链接 | 无公开分享端点 | 不实现 |
| 2FA / 设备管理 | 无 | 不实现 |
| 模型选择器 | `modelVersion` 只读 | 不实现 |
| 暂停 / 恢复 | 只有取消（诊断/协作） | 不实现 |
| 五角色协作 | 后端恰好 4 角色 | UI 只能渲染 4 角色 |
| 医生签字后“可被引用” | `ClinicalReviewQualification.mayWriteFormalClinicalReview` **恒 false** | 不得把“已复核”写成临床签字；历史 REVIEWED 行要标“资质未核验” |

### 5.3 当前前端已经存在的越界读数（新规范必须收口）

| 越界项 | 证据 | 风险 |
|---|---|---|
| 严重度词表 `normal/mild/moderate/severe/low/medium/high` | `domain.ts:171-213`；`records.ts:42` | 后端实时路径只写 `NOT_ASSESSED`（`DiagnosisServiceImpl.java:709`），界面可能显示不存在的严重度 |
| `/diagnosis/stats/my` | `api.ts:494-506`；`records.ts:56-84` 客户端聚合 | 端点不存在；KPI 是前端算的，口径必须标注 |
| 授权 `RESTRICTED` 默认成“无授权记录” | `domain.ts:321-339` | 状态误读 |
| `DiagnosisManage.status` 恒为“已完成” | `DiagnosisManageVO.java:95` | 列表状态不是每条真实状态 |
| 管理端角色只有 `user/admin/ban` | `adminDomain.ts:155-183`；`UserServiceImpl.java:445` | `doctor/evidence_reviewer` 无法分配/显示 |
| `disclaimer` 字段恒 null | `DiagnosisResultVO.java:85`；`api.ts:88` | 直接判读页的免责声明来自别处（患者解释），不要依赖该字段 |
| 落地页“签字后可被引用” | `LandingPage.tsx:101,115`；`ClinicalReviewQualification.java:48-52` | 正式临床复核关闭；文案需澄清“草稿复核/签字”与“临床签字”的区别 |

### 5.4 对设计系统的新增要求

1. **状态字典先行**：新规范必须带一份“真实状态字典”（8 类、拒识原因、复核状态、授权状态、
   协作 run 状态、通知类型），组件只能消费字典，不得在页面里发明枚举。
2. **“未评估/不可用/受限期”是正式视觉状态**：`NOT_ASSESSED`、`UNKNOWN`、`RESTRICTED`、
   `—` 都要有明确样式，不能落成空白或 0。
3. **置信度与概率分读**：未校准只能写“模型输出概率（未标定）”；校准后才写“置信度”。
   这要求组件层有 `ReadingKind = calibrated | raw | missing`。
4. **复核语义分层**：执行状态、连接状态、复核状态、复核结论分开；不得用一枚“已完成”覆盖。
5. **AI 输出身份**：每条 AI 结论都要有“AI 辅助判读”标识与免责，不能与医生结论同型。
6. **证据链可见**：模型版本/权重指纹/影像来源/检索引用要能展开，不降级为脚注。

---

## 6. DS-02 的输入

### 6.1 需要 owner 裁定的 6 个方向问题

| # | 问题 | 选项 | 建议 |
|---|---|---|---|
| Q1 | 字体方向 | A. 产品 UI 全面无衬线，报告保留衬线；B. 全面无衬线；C. 保持现状衬线领衔 | **A**（现代产品感 + 保留报告身份，返工最小） |
| Q2 | 中性色温 | A. 银蓝（DS-00）；B. 保持暖骨白；C. 双轨（品牌银蓝、临床骨白） | **A**，但临床纸面仍用 `--paper-*` 白纸，不受影响 |
| Q3 | 深色基底 | A. 深海蓝（DS-00）；B. 保持绿黑；C. 仅品牌层蓝、内容层绿黑 | **A**，与品牌暗色统一，减少两套暗色 |
| Q4 | 语义轴数量 | A. 新增操作状态 + AI 两条轴；B. 只新增操作状态；C. 维持现状 | **A**；否则 DS-00 的“进行中/成功/AI”没有合法令牌 |
| Q5 | 圆角梯 | A. 4/8/12/16/24 + 临床 0 + 品牌 38；B. 严格 5 档（品牌也 24）；C. 保持 19 档 | **A**；38 是首屏识别度，删除会伤品牌 |
| Q6 | 场景模型 | A. 保留四场景并落到根类/数据属性；B. 改为“两条产品线 + 密度变体”；C. 只作文档概念，不强制代码 | **B** 更接近代码事实；若选 A，需要一次全站根类改造 |

### 6.2 令牌域与候选值（全部待 DS-02/04 验证，不是冻结值）

| 域 | 现有 | 候选（来自 DS-00，仅方向） | 必须先做的验证 |
|---|---|---|---|
| 品牌主色 | `#2457c9` / 暗 `#85b5ff` | 500 `#285AC5` / 400 `#4277EC` / 300 `#86B3F5`（F01）；暗 `#3B82F6/#60A5FA`（F02） | 白底/暗底文字对比、按钮底/悬停、与风险色不同值 |
| 品牌强调 | `--brand-cyan #006f82`、`--brand-aurora #6b56c5` | 青 `#22D3EE`、紫 `#8B5CF6`（F02） | 只做点缀/图形；文字需 ink 变体 |
| 中性梯 | `--field/#f3f4f1`、`surface-2/#e9ebe6` | N0–N800（F01）；BG 950–Border 500（F02） | 文字对比、暗色层级、玻璃合成 |
| 医学风险 | `#2f7d55/#96690f/#a83226` + ink | F01 的 success/warning/danger 亮色 | **不要把亮色当文字**；保留 ink 变体 |
| 操作状态 | 无 | success `#22C55E`、info `#3B82F6`、warning `#F59E0B`、danger `#EF4444` | 每条轴 fill/ink/soft/border 四件套；与风险轴不同令牌 |
| AI 身份 | `--brand-aurora` 借用 | `#8B5CF6` | 与品牌紫/管理紫区分；文字需 ink |
| 间距 | 无令牌 | 4/8/12/16/24/32/64（F01）或 4/8/12/16/20/24/32/48（F02） | 选一套；用 4 基数；不要同时保留两套 |
| 字号 | 无令牌；正文 15 | H1 32/48、H2 24/36、H3 20/28、H4 16/20、Body 14/16、Caption 12 | 先定产品/报告两套 ramp；验证中文行高与行长 |
| 圆角 | 19 档 | 4/8/12/16/24 | 映射现有字面值；品牌 38 特例 |
| 高程 | overlay/modal/admin card | S1/S2/S3 | 与发丝线规则合并；临床纸面不加阴影 |
| 动效 | 140/240/420ms | 100/200/300ms | 只改令牌值；保留 reduced-motion 全局网 |
| 材质 | 5 种玻璃 | M0/M1/M2/M3 | 每种给“允许/禁止使用的表面”清单 |

### 6.3 组件与页面新建清单（按复用度排序）

| 优先级 | 新建项 | 可复用的现有实现 | 说明 |
|---|---|---|---|
| P1 | `--space-*` / `--text-*` / `--elevation-*` / `--status-*` / `--ai-*` / `--material-*` | `tokens.css` 架构 | 纯增量，零视觉变更，先落地 |
| P1 | `WorkbenchShell` + `StudyBar` + `EvidenceRail` | `DiagnosisPage` 双栏、`CollaborationWorkspace` 三栏、`EvidenceInspector` | P01/P03/P09 共用；不要重写三遍 |
| P1 | `UnauthorizedState` + 统一页面级 loading | `IrisStates`、`EmptyFrame` | 收口 4 处未登录 + 8 处 loading |
| P2 | `Field/Input/Select/Textarea/Button` | 现有 `.btn`/`.field` CSS | 薄封装，先服务新页面与 `DoctorReviewsPage` |
| P2 | `Tabs/SegmentedControl` | Base UI Tabs（`EvidenceInspector.tsx:77`） | 替换 5 处手写 tablist + 11 处手写 group |
| P2 | `RecordFilters` | `RecordsPage` 现有列表 | P07 的筛选/查找 |
| P2 | `StatusText` / 状态字典 | `lib/domain.ts` | 8 类、拒识、复核、授权、通知 |
| P3 | `ProfileSecurity/Preferences/Privacy` | `ProfilePage` 现有资料表单 | 需先核对后端能力（2FA/设备管理不存在） |
| P3 | 新鸢尾花标矢量 | `Wordmark.tsx` | 需矢量 + 小尺寸 + 单色 + 商标验证 |

### 6.4 复用映射（新目标 → 现有实现）

| 新目标 | 现有可复用 | 改造量 |
|---|---|---|
| 银蓝画布 | `--brand-canvas #f2f6fc`（已接近 N100） | 低：把中性梯指向品牌画布系 |
| 深海暗底 | `--brand-canvas #0b1425` / `--brand-surface #17263d` | 中：把 `html.dark` 中性面蓝化 |
| 光学玻璃 M0–M3 | `--brand-glass-*` 5 种 + `--paper-*` | 低：重命名 + 使用规则 |
| 4/8/12/16/24 | `--radius-none/sm/md/lg/xl/panel` | 低：收敛 + 补 16 |
| 状态色 | `--risk-*` + ink 模式 | 中：新增轴，不替换风险 |
| 报告纸 | `RecordSheet` + `--paper-*` | 零：保留 |
| 工作台三栏 | `CollaborationWorkspace` + `diagnosis.css` | 中：抽原语，不改 DOM 语义 |
| 管理端紫线 | `--admin-*` + `AdminLayout` | 零：保留 |
| 品牌首屏 | `HeroFusion`/`Threads`/`ScrollExpand` | 零：保留，调色 |

### 6.5 新版规范目录建议（DS-03 的骨架，不是本文内容）

| 章 | 内容 | 与现有文档的关系 |
|---|---|---|
| 1 · Overview | 定位、两条产品线/四场景的最终口径、设计原则、版本命名 | 重写根 `DESIGN.md` 的 Overview |
| 2 · Foundations | Color（含中性梯/品牌 ramp/状态轴/AI 轴）、Typography（双 ramp）、Spacing、Radius、Elevation、Motion、Materials（M0–M3） | 扩展现有 YAML 令牌表 |
| 3 · Semantics | 真实状态字典（8 类/拒识/复核/授权/协作）、风险与操作状态的分离、证据与溯源、免责 | 新增；绑定 §5 后端契约 |
| 4 · Components | 按钮/输入/选择/卡片/表格/Tabs/分段/弹层/状态/工作台/报告纸/图表 | 现有 `DESIGN.md` Components 的修订版 |
| 5 · Layouts | 路由归属、外壳、响应式断点、密度、工作台三栏、报告页 | 修正 §2.2 的场景编码 |
| 6 · Content | 术语（判读 vs 诊断）、读数口径、置信度 vs 概率、空/缺省写法 | 保留现有规则，补“未评估/不可用” |
| 7 · Accessibility & Truthfulness | 焦点/触控/对比度/reduced-motion；不虚构、证据链、AI 标识 | 保留现有 Do/Don't，补新状态 |
| 8 · Governance | 令牌真源、测试门禁、弃用流程、DS-02→06 的冻结与验收 | 新增；把现有测试写成契约 |

**关键：新版规范不是“再写一份 461 行的 DESIGN.md”，而是把 `tokens.css` 的事实、DS-00 的方向、
真实业务契约三者对齐，并让每一条都可测试。**

---

## 7. 工程影响与优先级

### 7.1 P0（DS-02 前必须做，零视觉风险）

1. **修文档真相**：`DESIGN.md:317`（`/diagnosis` 不带 `.is-sheet`）、`:414`（表头已 11px）、
   `styles/README.md:33`（`.feature-card` 位置）、CSS 契约文档的基线与 `@theme` 桥接声明。
2. **锁定 Q1–Q6 的 owner 裁定**（§6.1）；没有裁定就不要开始参数迁移。
3. **为候选色做静态对比度预检**（§6.2），特别是 DS-00 的亮色语义值；把结果写进 DS-02。
4. **扩展 `tokens.contrast.test.ts` 的测试骨架**（不新增令牌也可先写空断言），确保新令牌有门禁。

### 7.2 P1（DS-03/04 试点，中等风险）

1. 新建 `tokens.next.css`（**不替换生产 tokens.css**），只加 `--space-*`/`--text-*`/`--elevation-*`/
   `--status-*`/`--ai-*`/`--material-*` 六域。
2. 在 3 条试点路由验证：`/`（Brand）、`/diagnosis`（Clinical）、`/agent`（Intelligence）。
   **管理端不动**（DS-00 D06）。
3. 做 DS-04 真浏览器对比：真实字体、玻璃最差底图、暗色、390/768/900/1440。
4. 用对比度测试锁定最终值；DS-00 的候选值只有通过测试才升级为令牌。

### 7.3 P2（DS-06 分批改造，低-中风险）

1. 机械迁移：30 处圆角字面值 → 令牌；6 处 <11px → ≥11px；2 处无替代 `outline:none` 补焦点环。
2. 状态族收口：`IrisStates` 为规范，`FaultNote` 收敛；统一 unauthorized/loading/empty。
3. 删除死代码：`ShareBar`/`WeekBars`/`SmallMultipleTrend`（360 行）、`IrisEmptyState` 或启用它、
   `Wordmark compact`、`FaultNote` panel 分支；dev-only hero 变体移出生产 chunk。
4. `admin-redesign.css`：先删死 `.feature-card`，再把仍生效的规则迁回 `admin.css`，最后删文件。
5. 断点收敛：新代码只用 390/768/900；把 Agent 1023 写进文档或改回 900。

### 7.4 P3（长期，需单独授权）

1. 全站中性/暗色迁移（R1/R2）：按路由分批，每批双主题截图对比。
2. 字号/间距 codemod（T2/T3）：只在有视觉回归的前提下做，不一次性全改。
3. 管理端 KPI 原语统一、`ProfilePage` 补三区、`RecordsPage` 补筛选、`DoctorReviewsPage` 重构。
4. 新鸢尾花标矢量化与上线（需商标/小尺寸验证）。
5. `frontend/` 删除或明确只读归档（不属于本设计系统，但继续占仓库注意力）。

### 7.5 返工风险判断

- **最大返工风险不是组件重写，而是把品牌层视觉直接铺到临床数据面**（玻璃/大圆角/亮色语义）。
  现有纸面原语已经避免了一次，新规范必须继续守住。
- **第二大风险是一次性替换中性/暗色/字体**：这三项互相耦合（字体行高影响布局、暗色影响玻璃合成），
  必须试点 + 对比 + 再全站。
- **第三大风险是“新规范另起令牌名”**：会导致 228 条现有颜色与 19 个圆角令牌双轨，
  复用度从 ~70% 掉到 ~30%。应继承 `tokens.css` 命名与语境类。

---

## 8. 未核实与限制

- 没有运行应用、没有截图、没有真实字体渲染；DS-00 图稿与当前实现的像素差异未验证。
- 玻璃在“最差底图”（真实眼底照片高光）上的文字对比度未实测；现有测试只做合成近似。
- `#22C55E/#F59E0B/#EF4444/#3B82F6/#8B5CF6` 的对比度是本报告用 sRGB 相对亮度公式静态计算，
  **不是浏览器实测**；DS-04 必须用真实底色/合成背景复核。
- 后端能力映射是 HEAD 静态代码；“接口存在”不等于“生产已启用”（协作全开关默认 false，
  医生草稿复核需角色，正式临床复核恒关闭）。
- 管理端只审了共享基础设施与语义冲突，没有逐页审紫色视觉（DS-00 D06 保留独立风格）。
- `frontend/`（Vue）未纳入；它的旧青绿 `--iris-*` 不是新体系参考。
- 图稿中的功能、数字、文献、Logo 不代表真实契约；本报告只把“代码能证明的”列为可渲染。

---

## 9. 交付物与下一步

**本包**：

- `README.md`（本文）——审计结论、分类、DS-02 输入。
- `findings.csv`——机器可读的逐项台账（ID、层、对象、分类、证据、影响、优先级、需裁定项）。

**建议的下一阶段（DS-02）**：

1. Owner 裁定 §6.1 的 Q1–Q6。
2. 建 `tokens.next.css` 六域（space/text/elevation/status/ai/material），不替换生产令牌。
3. 用 `tokens.contrast.test.ts` 锁定候选值；DS-00 亮色语义值先做 fill/ink 拆分。
4. 选 3 条试点路由做 DS-04 真浏览器对比（Brand / Clinical / Intelligence），管理端不动。
5. 通过后再进入 DS-03 反向建设候选规范、DS-05 冻结、DS-06 分批工程。

**不要在本阶段之后直接开始全站改造**：DS-00 §7 的退出条件明确要求“先统一参数、再反向建设规范、
再浏览器对照、再用户确认冻结”。本审计只完成了第一步。
