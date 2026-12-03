# R2 · 设计决策一致性核验（Q1–Q7 + D-S1–D-S18）

核验方法：以 `decision-register.md` 的登记项为清单，逐条到 `tokens.next.css` / `tailwind-theme.next.css` / `semantic-color-matrix.csv` / `evidence/` 中找实现证据，再用我自写的解析与计算复核数字。**不采信文档自述**。

状态：`一致` = 实现与登记相符；`部分` = 主体相符但有偏差；`待裁决` = 属产品负责人保留事项。

## 一、Q1–Q7

| 决策 | 登记内容 | 实现证据 | 我的复核 | 状态 |
|---|---|---|---|---|
| Q1 字体 | UI 用 Manrope Variable + Noto Sans SC；读数 IBM Plex Mono + tabular-nums；最小 11px；衬线只留 `--iris-font-print-serif` 与旧 `--font-display` | `tokens.next.css`：`--iris-font-ui`、`--iris-font-mono`、`--iris-text-label-size: 11px`、`--iris-font-print-serif`、`--font-display`（第 701 行保留） | T1「所有字号 ≥11px」通过；我独立扫描全部 `*-size` 令牌，无 <11px；`--font-display` 保留与 D-S10 一致，未用于新 UI | 一致 |
| Q2 浅色 Silver Cobalt | 画布 `#F2F6FC`、墨 `#1C2740`、品牌 `#285AC5`、三级文字 `#1C2740/#3F5478/#4E6288` | `:root` 中 `--iris-canvas`、`--iris-text-primary/secondary/tertiary`、`--iris-brand-primary`；`--iris-surface-3:#D7E3F3` | 独立重算：`--fg-3` 在 `--surface-3` 上 4.72（≥4.5）。**register 写 4.65，与 CSV 及重算不符** → F-06 | 一致（数字口径见 F-06） |
| Q3 暗色 Deep Ocean | 画布 `#0B1220`、文字 `#EEF4FF/#D5E2F3/#A9BFDC`、品牌 `#60A5FA` | `html.dark` 块（第 835 行起）把 `--iris-canvas` 等翻到 ocean 900…；品牌 cobalt-350 | 独立重算：暗色三级文字在 `#2C4464` 上 5.28（≥4.5）；主题只换颜色，不改字号/间距/圆角/阴影（`html.dark` 块中无 scale 类令牌） | 一致 |
| Q4 十条语义轴 | 10 轴 × fill/ink/soft/border/on-fill，互斥由 A2 断言 | `semantic-color-matrix.csv` 107 行、10 个 axis 值齐全；属性集合含 fill/ink/soft/border/on-fill（另有 fg/text/strong/solid/lit 用于非色块轴） | A2 通过；我另做一次「同色分组」分析：17 组同值全部落在同轴或中性灰阶，无跨轴撞色 | 一致 |
| Q5 圆角 | 0/4/8/12/16/24/38/999/50% | `--iris-radius-*` 逐级；G2 断言 | G2 通过；我扫描 radius 令牌值集合，无越界值 | 一致 |
| Q6 两条产品线 + 密度 | 用户端共享语义；管理端 `--admin-*` 逐字冻结；`data-density` 三档 | `.is-admin` 块（1360–1403）把 surface/text/border/brand/focus/radius 映射到 admin；`[data-density="comfortable|compact|clinical"]`（1411/1417/1425） | A1 逐字对比生产 22 浅 / 18 暗全部相同；密度块只改控件高/行高/间距/圆角，不换皮肤 | 一致 |
| Q7 Tailwind-first Hybrid | 令牌真源唯一；`@theme inline` 桥接；层叠只出方案不全局启用；零字面色 | 桥接块 242 条声明、0 个 hex、0 个 rgba；生产 `web/src/index.css` 哈希未变（未加 `@layer` 声明） | 我解析 `@theme inline` 块体：242 条声明，全部 `var(--iris-*)` 指向；`build-tailwind` 产物确定性复现（`69110aab…`/51,869 B） | 一致 |

## 二、DS-02 子决策 D-S1–D-S18

| ID | 要点 | 证据 | 状态 |
|---|---|---|---|
| D-S1 | 新增 `--iris-border-control`，控件边框 ≥3:1 | 令牌存在（浅 `rgba(28,39,64,.55)`）；对比度 CSV 含控件边框项且通过 | 一致 |
| D-S2 | 数字报告跟随主题，打印固定白纸 | `.is-sheet` 与 `html.dark .is-sheet` 都存在；纸面 primitive 不翻转 | 一致（边界仍待产品确认，登记已写明） |
| D-S3 | 状态 fill 对表面的 3:1 记为 advisory | 11 条 advisory 全部是 `*-fill on --surface`；无其他类别被豁免 | 一致（豁免范围没有偷偷扩大——我逐条核对 11 条的 fg/bg 都是状态/复核/证据 fill 对 surface） |
| D-S4 | `.is-admin` 内禁用 AI 紫 | **未技术性落地**：`.is-admin` 未中和 `--iris-ai-*`；当前生产零引用 | 部分 → F-07 |
| D-S5 | 3/2px 圆角归并到 4px | 兼容别名表把 3/2 映射到 4 | 一致 |
| D-S6 | 协作角色只 4 个，不虚构功能 | 候选未渲染协作角色；`candidate/index.html` 对 DICOM/热力图/批量导出/2FA/文献 零命中；后端 `CollaborationEvents` 确为 4 角色 | 一致（以「不出现」方式遵守） |
| D-S7 | 材质 M0–M3 与玻璃预算 | `--iris-material-*` / `--iris-elevation-*` 存在；验证页有 1 个 M3 品牌区与 glass-fallback 区块 | 一致 |
| D-S8 | 密度用 `data-density`，不造皮肤类 | 三个密度块只改变量 | 一致 |
| D-S9 | 断点收敛到 7 档，不强制替换历史断点 | `--iris-breakpoint-*` 存在；生产 CSS 断点未被改（生产哈希不变） | 一致 |
| D-S10 | 保留 `--font-display` 但限品牌/打印 | 第 701 行保留；新令牌不引用它 | 一致 |
| D-S11 | 统一 `--iris-*`，旧名保留为别名 | 619 令牌 0 自引用别名；B1 通过 | 一致 |
| D-S12 | `--admin-*` 逐字冻结 | A1：22 浅 / 18 暗逐字相同 | 一致 |
| D-S13 | 语义层上下文感知（`.is-sheet`/`html.dark .is-sheet`/`.is-admin`/`.is-dark`） | 四个作用域块都存在，且都显式覆盖新语义令牌（不是只覆盖旧别名） | 一致 |
| D-S14 | 复核轴用自有靛蓝 + 中性灰 | `--iris-review-*` 指向 indigo 族；`pending/ai-only` 用灰 + 虚线 | 一致 |
| D-S15 | 证据轴按 Archival 四态重建 + 拒识轴 | `--iris-evidence-*` 四态齐全，`ARCHIVED_NOT_PUBLIC` 单独成态；`--iris-refusal-*` 存在 | 一致 |
| D-S16 | 旧 `--font-sans` 保持生产字栈 | 生产 `tokens.css` 未改；候选中 `--font-sans` 保持原值 | 一致 |
| D-S17 | 桥接不重定义 `--radius-sm/md/lg/xl/2xl` | 桥接块内无这些名字；只用语义名 | 一致 |
| D-S18 | 焦点环用品牌钴蓝 | `--iris-focus-ring` 指向 brand cobalt；`--signal` 不再当焦点环 | 一致 |

## 三、需要单独确认的三件事

1. **四位 Agent 未被扩为五位**：成立。候选没有渲染任何协作角色清单，后端契约 4 角色，DS-06 之前的页面迁移不得引入第 5 个角色——这一条目前靠「不实现」保证，进入 DS-03 后需要一条静态检查（同类问题见 F-07）。
2. **管理端独立紫色**：成立。`--admin-*` 未变；但 `.is-admin` 仍会把「新语义令牌」映射到管理端，这是 D-S13 的要求，不是污染——我核对映射方向是「新令牌 → 管理端值」，没有反向。
3. **概念稿能力不得写成工程事实**：成立。验证页与矩阵中没有出现未实现能力；`severity` 只按 `NOT_ASSESSED` 呈现「未评估」。

## 四、结论

Q1–Q7 全部一致（Q2 的数字口径偏差见 F-06）；D-S1–D-S18 中 17 条一致、1 条（D-S4）只有文档约定没有技术兜底（F-07，P3）。**没有发现把未裁定事项偷偷定案、也没有发现把待裁决事项说成已批准的情况。**
