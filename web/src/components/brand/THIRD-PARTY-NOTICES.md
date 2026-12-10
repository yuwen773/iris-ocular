# 第三方来源与许可

本目录下有**三组**上游第三方组件的 vendor 副本，不是本项目原创：

- `Prism.tsx` + `Prism.css` —— React Bits · **Prism**（首屏方案 B）；
- `beamsEngine.ts` + `beamsMount.ts` —— React Bits · **Beams**（首屏方案 A 与融合候选 C 的动态光场）；
- `Threads.tsx` + `Threads.css` —— React Bits · **Threads**（认证页背景，2026-11-21）。

其余文件（`HeroPrism.tsx`、`HeroFusion.tsx`、`OpticFlow.tsx`、`HeroCompareStage.tsx`、
`LandingHero.tsx`、`BrandPanel.tsx`、`BrandFooter.tsx` 及各自的测试）由本项目编写。
品牌顶栏的虹膜标与字标已随 R2.5-01 移到 `src/components/shell/Wordmark.tsx`，同样是本项目编写。

另有**一个 npm 依赖**属于第三方：首批 UI 改版引入的控件库 **Glisse**
（`glisse@1.0.2`，MIT），见下文「Glisse」一节。它不是 vendor 副本，仓库里没有它的源码。

> **E-09（2026-11-18）**：`OpticFlow.tsx` / `beamsEngine.ts` / `beamsMount.ts` 是**逐字**从
> `feat/iris21-multiagent-integration@9a6dbcb6` 取回的方案 A 基线，为的是让三方案对照
> 跑的是真实组件，而不是复刻版。E-09 没有引入任何新的第三方依赖。

---

## React Bits · Prism

| 项 | 内容 |
|----|------|
| 上游 | https://github.com/DavidHDev/react-bits |
| 源文件 | `src/content/Backgrounds/Prism/Prism.jsx` + `Prism.css`（JavaScript + CSS 版本） |
| 取用时间 | 2026-11-16，由产品负责人提供的组件源码 |
| 上游版本 | **无版本标签 / 固定 commit**；本仓库以 `Prism.tsx` 的移植版为准 |
| 作者 | David Haz |
| 许可 | MIT License **+ Commons Clause License Condition v1.0**（Copyright (c) 2026 David Haz） |
| 署名位置 | 本文件 + `Prism.tsx` 文件头，两处都保留 |

### 相对上游的改动

| 文件 | 改动 | 原因 |
|------|------|------|
| `Prism.tsx` | 补 TypeScript 类型标注，纳入 `tsc -b` 门禁 | 与项目其余代码同一套类型检查 |
| `Prism.tsx` | `prefers-reduced-motion` 从「挂载时读一次」改为**实时订阅** | 用户运行中切换系统动效偏好要当场生效 |
| `Prism.tsx` | 新增 `onUnavailable`：WebGL2 不可用、着色器编译/链接失败、`webglcontextlost` 时通知调用方 | 首屏必须有静态降级，不能留一块空白画布 |
| `Prism.tsx` | cleanup 不在 StrictMode 假卸载时无条件 `loseContext()` | 假卸载会立刻复用同一张 canvas，提前丢上下文会把新上下文一起弄丢 |
| `Prism.tsx` | 删除上游的 `settingsRef.current = settings` 渲染期赋值，改到 effect 里 | 避免 React Hooks 的 refs-during-render 规则 |

着色器与渲染流程（场渲染、色带、intro、鼠标倾斜、可见性监听、ResizeObserver）与上游保持一致。

### 许可原文（正文照录）

> **不是逐字等同**：为便于阅读，下文对关键限制加了 Markdown 粗体强调。
> 文字与语义未改，但字面上与上游文件不同；需要逐字比对时以上游仓库的
> `LICENSE.md` 为准。

```text
MIT + Commons Clause License Condition v1.0

Copyright (c) 2026 David Haz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute the Software **as part of an application, website, or product**, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

## Commons Clause Restriction

You may use this Software, including for any commercial purpose, **so long as you do not sell, sublicense, or redistribute the components themselves-whether alone, in a bundle, or as a ported version.**

The same restriction covers the React Bits tools (Background Studio, Texture Lab, Shape Magic, Center Stage, Sound Lab and any tools added later) and the sounds in the sound library. **You may not sell, sublicense, or redistribute the tools or the sounds themselves, or offer the tools or a substantially similar copy of them as a hosted service-whether alone, in a bundle, or as a ported version.**

What you make with the tools is yours to use. You can use exported code, images, videos, and audio files in any personal or commercial application, website, or product, including paid ones. **You may not sell or redistribute the exports on their own, either individually or as the product itself, such as a sound, texture, background, or template pack.**

## No Warranty

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### 分发授权核对（2026-11-16）

**已核对上游原文**：`https://raw.githubusercontent.com/DavidHDev/react-bits/main/LICENSE.md`
（HTTP 200，2026-11-16）；README 的 License 段落写的是
"MIT + Commons Clause, free for personal and commercial use"。

允许的：把软件**作为应用 / 网站 / 产品的一部分**使用、复制、修改、合并、发布与分发，
包含商业用途；版权与许可声明随附。

限制的（Commons Clause）：**不得销售、再许可、再分发「组件本身」——单独、打包、
或以移植版的形式。**

**与本仓库的关系**：`Prism.tsx` 是补类型并改生命周期的**移植版**，本仓库是
**公开仓库**（GitHub `yuwen773/eyes-diagnosis`，PUBLIC）。严格按字面，
「公开仓库里的移植版源码」落在 "redistribute … as a ported version" 的限制范围内；
MIT 的 "as part of an application" 是否覆盖公开源码分发，原文没有给出明确许可。

### 分发授权结论（2026-11-16，负责人确认）

产品负责人于 2026-11-16 确认按以下解释**保留现状**：

- 本仓库是公开的**非商业演示 / 学术项目**（Iris 眼底判读），Prism 只作为应用
  首屏背景的一部分使用；
- 不销售、不再许可、不把 Prism 组件本身（含移植版）作为独立组件、模板或
  付费产品分发；
- 版权与许可声明保留在本文件与 `Prism.tsx` 文件头。

这是项目方对 Commons Clause 公开源码分发解释的**风险接受**，不是上游的书面授权。
若后续项目商业化、改为组件库，或上游提出异议，应重新评估；必要时改为私有依赖
或自研实现。

---

## React Bits · R3 用户端体验重设计（2026-11-17）

R3 的 Phase 1（Agent 工作区）与 Phase 2（Journal 资讯体验）**参考**了 React Bits 的
五种交互形态：Prompt Bar、Thought Line、Lattice Loader、Animated Content、
Glare Hover。

**这五种交互全部是本仓库独立实现的**：没有复制上游源码，没有引入上游依赖，
`package.json` 没有因此多出任何一个包。上游许可（MIT + Commons Clause v1.0，
见上节照录；2026-11-17 复核 `LICENSE.md` 仍为 "MIT + Commons Clause License
Condition v1.0"，`Copyright (c) 2026 David Haz`）允许把软件作为应用的一部分使用与
修改，但 Commons Clause 明确禁止
**销售、再许可、再分发组件本身——单独、打包、或以移植版的形式**。本仓库是公开
仓库，把上游组件源码搬进来正落在「移植版再分发」这一条上；**「免费使用」不等于
「可以抄源码」**。因此这里走的是「读懂交互意图，自己写一份」的路线：自研实现不
构成 `redistribute … the component`，该限制不触发。

上游无 tag，参考阅读时的 `main` HEAD 为
`d01aa914dcbe76da8b2923ebf871b5c8b1066e4c`（2026-11-16）；对应文件为
`src/ts-default/Micro/{PromptBar,ThoughtLine,LatticeLoader}/` 与
`src/ts-default/Animations/{AnimatedContent,GlareHover}/`——**仅阅读，未复制**。
上游这几个组件自身的依赖是 `motion`、`@hugeicons/react`、
`@hugeicons/core-free-icons`（Prompt Bar、Thought Line）与 `gsap`（Animated
Content），本仓库一个都没有引入。

| 交互 | 上游做法 | 本仓库实现 | 文件 |
|------|---------|-----------|------|
| Prompt Bar | 自带输入与附件状态；`motion` + `@hugeicons` + 2D canvas 火花 | 无状态摆件 `PromptBar`，状态仍在 `ChatInput`；多行输入、Enter/Shift+Enter、IME 保护、附件增删、草稿存取、发送/停止全在原组件 | `web/src/components/agent/PromptBar.tsx` |
| Thought Line | DOM + CSS + `motion` 动画的执行行 | 纯 CSS 状态行；数据来自 `buildThread` 的**纯派生**，不额外维护一份状态机 | `web/src/components/agent/ThoughtLine.tsx` |
| Lattice Loader | 纯 DOM + CSS 点阵 | 纯 CSS 点阵；屏外 / 后台 / 减弱动效下不启动 | `web/src/components/agent/LatticeLoader.tsx` |
| Animated Content | `gsap` + ScrollTrigger 滚动触发 | 复用本仓库既有 `.reveal → .is-in` 基元与 `useRevealScan`（CSS transition，无 GSAP） | `web/src/lib/useInView.ts` |
| Glare Hover | 纯 CSS 效果 | 一层 CSS 径向渐变跟随指针（位置写进 `--gx` / `--gy`，不触发 React 重渲染）；触屏与减弱动效下不生效 | `web/src/components/news/GlareImage.tsx` |

**没有引入的东西**：Motion、GSAP、Three.js / React Three Fiber、`@react-three/*`、
Hugeicons。图标一律用既有的 `lucide-react` 静态命名导入。

---

## React Bits · Beams

| 项 | 内容 |
|----|------|
| 上游 | https://github.com/DavidHDev/react-bits |
| 源文件 | `src/content/Backgrounds/Beams/Beams.jsx` |
| **固定 commit** | **`ed33ebe4acfe29e60fb759bcccc70a138ce2dcef`**（2026-11-08，"Fix/responsive preview flicker (#1109)"） |
| 取用时间 | 2026-11-12，取 `main` 当时该文件的最新一次提交 |
| 作者 | David Haz |
| 许可 | MIT License **+ Commons Clause License Condition v1.0**（Copyright (c) 2026 David Haz） |
| 署名位置 | 本文件 + `beamsEngine.ts` 文件头，两处都保留 |

> 上游没有给这个组件打版本标签，所以**只认 commit SHA**。换了 SHA 就要重做逐字比对。

### 与固定 commit 的逐字比对（2026-11-12）

| 着色器 | 上游 SHA-256 前 12 位 | 本仓库 | 结论 |
|---|---|---|---|
| 顶点 | `254cf7532230` | `254cf7532230` | 逐字一致 |
| FIELD | `ce0437306e9d` | `3663510bac21` | 已改动（见下） |
| COMPOSITE | `39bf1cf8ca1a` | `05e950c06437` | 已改动（见下） |

> 计算口径：取模板字符串**两个反引号之间的全部内容**，先把行尾统一成 `LF` 再算
> SHA-256。换行符不统一会得到完全不同的哈希，下次比对请沿用这个口径。

### 相对上游的改动

| 位置 | 改动 | 理由 |
|---|---|---|
| `beamsEngine.ts` | 删去 React 组件外壳与其自带 CSS；补 TypeScript 类型标注；顶点着色器逐字保留 | 让引擎能脱离 React 使用并纳入 `tsc -b` |
| `FIELD.main()` | 新增 `edgeDist` / `rim`，输出改为 `vec4(value.x, value.y, min(hot, 6.0), rim)`（上游 `.a` 恒为 `1.0`） | 首屏要做「光学玻璃带」而不是「一团发光」，需要可辨认的带边 |
| `COMPOSITE.main()` | 读取 `.a` 作为 `rim`，亮色压低边缘 alpha、暗色加一道冰蓝反光 | 亮环境读作「透明体 + 亮边」，暗环境给带体厚度与前后关系 |
| `beamsMount.ts` | 把上游写在 `useEffect` 里的挂载逻辑抽成普通函数 `mountBeams()`；补 `webglcontextlost` 处理、`prefers-reduced-motion` 运行时订阅、`dispose()` 幂等与「不主动丢上下文」 | 支持 WebGL2 不可用 / 上下文丢失 / 减少动效 / StrictMode 重复挂载四条路径 |

其余语句——噪声、lobe、ACES、泛光采样顺序、feather、抖动——与上游一致。

### 分发授权结论

Beams 与 Prism 出自同一上游、同一份 `LICENSE.md`（MIT + Commons Clause v1.0，
`Copyright (c) 2026 David Haz`），Commons Clause 的限制也相同：**不得销售、再许可或
再分发「组件本身」——单独、打包或以移植版的形式。**

产品负责人 2026-11-16 对 Prism 作出的**风险接受**（见上一节「分发授权结论」）在
E-09 一并适用于 Beams：本仓库是公开的**非商业演示 / 学术项目**，组件只作为首屏背景
的一部分使用，不单独售卖、不再许可、不作为组件库分发，版权与许可声明保留在本文件
与源文件头。若后续商业化、改为组件库，或上游提出异议，应重新评估。

E-09 的融合候选（`HeroFusion.tsx`）**没有**复制任何新的上游源码：它复用上面两份已
记录的 vendor 副本，其余（棱镜、色散扇、细纤维）是自研 SVG / CSS。

---

## React Bits · Threads（认证页背景，2026-11-21）

| 项 | 内容 |
|----|------|
| 上游 | https://github.com/DavidHDev/react-bits |
| 源文件 | `src/content/Backgrounds/Threads/Threads.jsx` + `Threads.css`（JavaScript + CSS 版本） |
| **固定 commit** | **`701a8acc34f718b305d1ff0cc7d4700df0e1f1c9`**（2026-11-21 取 `main` 当时该文件的最新提交） |
| 取用时间 | 2026-11-21 |
| 作者 | David Haz |
| 许可 | MIT License **+ Commons Clause License Condition v1.0**（Copyright (c) 2026 David Haz） |
| 用在何处 | `AuthShell` 的认证页背景（登录 / 注册），全页唯一 GPU 渲染器 |
| 署名位置 | 本文件 + `Threads.tsx` 文件头，两处都保留 |

> 上游同样没有给这个组件打版本标签，**只认 commit SHA**。换了 SHA 就要重做逐字比对。

### 与固定 commit 的逐字比对（2026-11-21）

| 着色器 | 上游 SHA-256 前 12 位 | 本仓库 | 结论 |
|---|---|---|---|
| LINE_VERTEX | `8cb69f327fa9` | `8cb69f327fa9` | 逐字一致 |
| LINE_FRAGMENT | `ad2fec632eab` | `ad2fec632eab` | 逐字一致 |
| SCREEN_VERTEX | `60e96dee6785` | `60e96dee6785` | 逐字一致 |
| SCREEN_FRAGMENT | `dc108d18dae2` | `dc108d18dae2` | 逐字一致 |

> 计算口径与 Beams 一节相同：取模板字符串**两个反引号之间的全部内容**，先把行尾统一成
> `LF` 再算 SHA-256。换行符不统一会得到完全不同的哈希，下次比对请沿用这个口径。

### 相对上游的改动

| 位置 | 改动 | 理由 |
|---|---|---|
| `Threads.tsx` | 补 TypeScript 类型标注（含 props 与 settings），纳入 `tsc -b` 门禁 | 与项目其余代码同一套类型检查 |
| `Threads.tsx` | `prefers-reduced-motion` 从「挂载时读一次」改为**实时订阅**（`matchMedia` 的 `change`），且 reduce 期间**不续帧、不唤醒**（指针划过与可见性变化都不重启循环） | 用户运行中切换系统动效偏好要当场停帧；只判断 `moving` 时，鼠标跟随仍会让循环重新开跑 |
| `Threads.tsx` | 新增 `onUnavailable`：WebGL2 不可用、着色器编译/链接失败、`webglcontextlost` 时通知调用方 | 认证页必须有静态降级，不能留一块空画布 |
| `Threads.tsx` | 删去渲染期写 ref 的 `settingsRef.current = settings`，改到 effect 里 | 避免 React Hooks 的 refs-during-render 规则 |
| `Threads.tsx` | 挂载末尾显式 `wake()`；删掉上游「每次渲染都叫醒」的无依赖 effect | 同一目的（首帧就起循环），不每渲染都排帧 |
| `Threads.tsx` | 去掉上游的 `{...rest}` 透传，只保留 `className` | 这里只做画布，不把它当通用容器 |

渲染流程（实例化纤维带 → 离屏合成、DPR 上限 2、`MAX_RENDER_DIM` 截断、鼠标分离、
可见性/离屏停帧）与上游一致。

### 分发授权结论

Threads 与 Prism / Beams 出自同一上游、同一份 `LICENSE.md`（MIT + Commons Clause v1.0，
`Copyright (c) 2026 David Haz`），限制相同：**不得销售、再许可或再分发「组件本身」——
单独、打包或以移植版的形式。**

Prism 一节记录的**风险接受**（2026-11-16，负责人确认）在本轮一并适用于 Threads：本仓库是
公开的**非商业演示 / 学术项目**，组件只作为认证页背景的一部分使用，不单独售卖、不再许可、
不作为组件库分发，版权与许可声明保留在本文件与源文件头。若后续商业化、改为组件库，或
上游提出异议，应重新评估。

> **与 DESIGN.md 的关系**：`DESIGN.md` 曾记录「认证页不要再引入 GPU 渲染器」（U6 的
> 决定）。Iris 2.2 由产品负责人于 2026-11-21 明确推翻这一条：认证页改为
> Threads 主视觉 + 纯 CSS 光学资产降级，仍满足「同一时刻只有一个 GPU 主视觉」。
> 该决定需在 `DESIGN.md` 下次改版时写回，规则正文以 `DESIGN.md` 为准。

---

## Glisse（首批 UI 改版的控件库，2026-12-08）

| 项 | 内容 |
|----|------|
| 上游 | https://github.com/0kzh/glisse · https://glisse.kelvinzhang.com |
| 引入方式 | **npm 依赖**（不是 vendor 副本）：`web/package.json` 锁 `glisse@1.0.2`（`--save-exact`） |
| 作者 | Kelvin Zhang（`0kzh <me@kelvinzhang.ca>`） |
| 许可 | MIT License（包内 `LICENSE`） |
| 用在何处 | 首批三处：共享顶栏的主题切换按钮；P04 首页的 CTA 与任务卡入口；P01 影像判读的顶部任务条、观片工具条与右侧「判读摘要 · 任务信息」分段控件 |
| 署名位置 | 本文件 |

### 与上游的关系

- **没有复制上游源码**：全部通过 `import { Button, SegmentedControl, Toolbar } from "glisse"` 使用。
- **样式走上游自己的注入**（运行时把样式表 prepend 到 `<head>`），本仓库不复制其 CSS；
  `web/src/styles/glisse.css` 只做**令牌映射**（`--lg-*` → Iris 令牌）与触控尺寸约束，
  不含任何上游规则。
- **颜色与材质一律走 Iris 令牌**：上游默认色值不进入产品；
  主题真源仍是 `<html class="dark">`，`data-theme` 只是同步给 Glisse 的同一份结果
  （`theme-provider.tsx` 与 `index.html` 的防闪烁脚本同帧写两个属性）。
- **上游依赖**：仅 `react` / `react-dom`（peer，`>=18`），本仓库已满足；未引入其它包。

### 已知限制与降级

- Glisse 的「绘制玻璃」（压在图片 / 视频 / canvas 上的折射）需要 WebGL2；
  不可用或 `webglcontextlost` 时回退到 CSS 玻璃，控件本身仍可操作。
  首批页面只在按钮 / 分段 / 工具条上用它，**不压在影像上**，因此判读原图不受影响。
- Glisse 在 `prefers-reduced-motion` / `prefers-reduced-transparency` 下自行停掉动效与折射。
- 许可原文以包内 `LICENSE` 为准（MIT）。

---

## liquid-glass（顶栏 dock 的光学玻璃，2026-12-08）

| 项 | 内容 |
|----|------|
| 上游 | https://github.com/bilalgursen/liquid-glass · https://liquidglass.onemorethink.dev |
| 引入方式 | **vendor 副本**（shadcn registry 的 `card.json`）：`web/src/components/liquid-glass/` 四个文件 |
| 许可 | MIT License（`Copyright (c) 2026 Bilal Abdullah Gürşen`） |
| 用在何处 | 只用在共享顶栏：`ProductHeader` 用 `GlassCard` 画整条 dock |
| 署名位置 | 本文件 |

### 与上游的关系

- 四个文件（`glass-card.tsx` / `glass-layer.tsx` / `engine.ts` / `dom-snapshot.ts`）
  基于上游源码。本仓维护 WebGL 降级、监听器清理与 React 生命周期适配，
  配置与形状由 `ProductHeader` 和 `.product-head__inner` 提供。
- **没有引入上游的 `@ui-sdk/core` / `@ui-sdk/react`**：`card.json` 不含按钮、分段与工具条，
  那部分仍走 Glisse（见上一节）。
- `src/components/liquid-glass` 纳入本仓 TypeScript 与 ESLint 检查。
- `npm run check:css-boundary` 会报 1 处「utility + 手写类混用」，位置是
  `glass-layer.tsx` 的 `ps-[var(--glass-gap,0.5em)]`，该名称属于 Tailwind 任意值工具类。

### 已知限制与降级

- 与 Glisse 一样需要 WebGL2；不可用或上下文丢失时 `GlassCard` 退到 CSS 玻璃，
  顶栏的品牌、导航与控件仍可点击。
- registry 只分发源码、不带 `LICENSE` 文件；许可原文取自上游仓库根 `LICENSE`（MIT），
  MIT 要求保留的版权声明即上表那一行。

---

## 字体

- **Manrope**（拉丁品牌字体）经 `@fontsource-variable/manrope` 引入，
  SIL Open Font License 1.1，包内已含许可证。
- **Noto Sans SC / Noto Serif SC / IBM Plex Mono** 沿用项目既有依赖，
  均为 SIL Open Font License 1.1。

## 未引入的依赖

本轮**没有**引入 Three.js / React Three Fiber / `@react-three/*`：
Prism 上游本身是裸 WebGL2 实现，无需三维库。
