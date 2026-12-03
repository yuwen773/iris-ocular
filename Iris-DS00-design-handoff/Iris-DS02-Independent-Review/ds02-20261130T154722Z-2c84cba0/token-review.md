# R3 · Token 架构审查

方法：**不运行建设方脚本作为唯一依据**。用自写的 CSS 解析器（去注释 → 规则块 → 声明 → `var()` 引用图）重建整套令牌关系，再与交付的 `token-catalog.csv`、`validate-tokens` 输出交叉比对。

## 1. 规模（我的独立计数）

| 指标 | 我的计数 | 建设方计数 | 说明 |
|---|---:|---:|---|
| `--name:` 声明条数（文件内实际出现） | **1,084** | 1,102 | 差 18：解析器把 `selector.split(",")` 后同一 body 重复计数，`.is-dark, .is-night` 一块 18 条被算两次（F-02） |
| 唯一令牌 | **619** | 619 | 与 `token-catalog.csv` 的 619 行逐一对应 |
| 规则块 | 23（不含 `@media` 展开） | 23 | 一致 |
| `html.dark` 覆盖声明 | **227** | — | 暗色覆盖量 |
| 引用链最大深度 | **4** | — | 例：`--fg-3 → --ink-3 → --iris-text-tertiary → --iris-ocean-300` |

分层（按名称前缀复算，与建设方 `byLayer` 求和到 1,102 一致）：

| 层 | 条数 | 我的判断 |
|---|---:|---|
| primitive | 115 | 色板梯度（n/ocean/cobalt/amber/blue/green/indigo/red/rose/slate/teal/violet/cyan） |
| semantic | 406 | 十条语义轴的 fill/ink/soft/border/on-fill |
| scale | 117 | 间距、字号/行高/字距/字重、动效、断点、控件尺寸 |
| component | 90 | 按钮/输入/卡片/表格/导航/对话/工作台/焦点/遮罩 |
| material | 46 | M0–M3 材质与阴影 |
| paper | 17 | 纸面原语（永不翻转） |
| compat | 271 | 生产旧名别名（`--surface*`、`--fg*`、`--viz-*`、`--brand-*` 等） |
| admin-keep | 40 | `--admin-*`（逐字冻结） |

## 2. 结构健康度

| 检查 | 结果 | 方法 |
|---|---|---|
| 循环引用 | **0** | 对每个令牌沿 `var()` 链做 DFS，遇重入即报；619 个全部终止 |
| 未定义引用 | **0** | 收集所有 `var(--x)` 的 x，全部在 619 个集合内 |
| 自引用别名（`--a: var(--a)`） | **0** | 这条是 D-S11 的核心风险，逐个比对定义值 |
| 无引用令牌 | **0** | 引用来源计入：其它令牌、桥接文件、`candidate/*.css`、`scripts/`（含矩阵与报告生成） |
| 同一块内重复声明 | 0 | 与 D1 结论一致 |
| 悬空 `admin` 引用 | 0 | `--admin-*` 全部有值，无 `var()` 指向不存在项 |

> 一处**被我自己证伪的假设**：初版检查显示 183 个颜色类令牌未在 `html.dark` 覆盖，看似暗色不全。追查后确认这是别名链设计——`--surface-3: var(--iris-surface-3)`、`--fg-3: var(--ink-3) → var(--iris-text-tertiary)`，主题在 `--iris-*` 层翻转，旧名自动跟随。逐个抽查 `--surface/--surface-2/--surface-3/--ink*/--fg*/--line/--signal/--viz-*/--brand-*/--risk-*` 均为此模式，**不存在暗色漏翻**。

## 3. 主题与作用域覆盖

`html.dark` 之外的上下文块，逐个核对「覆盖的是新语义令牌」而不是只覆盖旧别名（D-S13 的实质）：

| 作用域 | 是否覆盖新语义 | 备注 |
|---|---|---|
| `:root` | 是（619 条） | 全部新令牌在此定义 |
| `html.dark` | 是（227 条） | `--iris-canvas/surface/text/brand/focus` 等翻到 ocean/cobalt-350 |
| `.is-sheet` | 是 | 纸面把语义层钉回 paper 原语 |
| `html.dark .is-sheet` | 是 | 暗色纸面（夜间判读）单独一套 |
| `.is-dark, .is-night` | 是 | 局部暗色区块，含旧名 `--fg/--signal` |
| `.is-admin` | 是 | 新语义 → 管理端令牌（surface/text/border/brand/focus/radius） |
| `[data-density=*]` | 否（只改尺寸） | 符合 D-S8，密度不应改颜色 |
| `html:has(#root > .is-admin)` | 是（body 背景） | 管理端画布接管 |

纸面 17 个 primitive 只在 `:root` 定义、不在 `html.dark` 覆盖——这是 K02「纸面永不翻转」的刻意设计，不是遗漏。

## 4. 语义轴互斥（我另做的同色分析）

对 619 个令牌按「解析后的底部字面值」分组，得到 17 组同值令牌。逐组检查轴归属：

- 全部落在**同一轴内**（例如 `--iris-review-pending-fill` 与 `--iris-review-ai-only-fill` 是否同值）或**中性灰阶**（n/ocean/slate/white）。
- **没有**出现「系统成功绿 == 复核色」「AI 紫 == 品牌钴蓝」这类跨轴撞色。
- 与 A2 断言的结论一致，但 A2 只覆盖 fill/ink/border/on-fill 四个属性，我的分析覆盖全部解析值。

## 5. 设计值漂移与兼容

- 生产 `tokens.css` 的 **169** 个令牌名在候选中全部存在（L1 超集通过），`legacy-token-mapping.csv` 169 行与之一一对应。
- 兼容层不是「复制一份旧值」，而是**纯别名**：`--surface-3: var(--iris-surface-3)`、`--viz-series-1: var(--iris-viz-1)`、`--risk-normal: var(--iris-risk-normal)`……因此 DS-03 只改 `--iris-*` 就能整体换肤。
- 逐个抽查到一处**有意的值变化**：`--surface-3` 生产 `#dfe2dc`（骨白）→ 候选 `#D7E3F3`（银蓝）。这是 Q2 的色温替换，登记在案，不是漂移。
- `--line` 生产指向 `--paper-line`、候选指向 `--iris-border`：语义从「纸面发丝线」改为「通用边框」，属 D-S13 之后的分层规范化；纸面场景由 `.is-sheet` 把它钉回 paper，已核对。

## 6. 过度抽象 / 冗余维护

- semantic : primitive ≈ 3.5 : 1（406 / 115）。每个 primitive 平均被 3.5 个语义令牌引用，梯度没有被 1:1 包一层。
- 五件套（fill/ink/soft/border/on-fill）在 10 条轴上并非机械复制：`medical-risk` 只有 9 行、`brand` 4 行、`focus-signal` 3 行、`destructive` 3 行，说明按需扩展而非铺满。
- 唯一「同值双名」的集中区是 `*-fill` 与 `*-lit`（固定值供暗色语境使用），属有意的 lit 档，已在 D-S14/D-S15 说明。

## 7. 结论

三层架构成立，无环、无孤儿、无自引用、无跨轴撞色；上下文感知（D-S13）在四类作用域上都真正覆盖了**新**语义令牌。唯一需要修正的是**声明的计数口径**（F-02，P3）。
