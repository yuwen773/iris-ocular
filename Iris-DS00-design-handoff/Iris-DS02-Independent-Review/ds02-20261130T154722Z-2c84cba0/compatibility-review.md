# R8 · 管理端与跨端兼容审查

## 1. 管理端（Purple Medical SaaS 不变）

| 检查 | 结果 |
|---|---|
| `--admin-*` 逐字对比生产 | `validate-tokens` 的 A1 规则比对 **22 个浅色 / 18 个暗色**管理端令牌，**全部相同**，0 条差异 |
| `.is-admin` 的注入方向 | 只在 `.is-admin` 子树内把 `--iris-surface/text/border/brand/focus/radius` **映射到** `--admin-*`；没有反向把管理端值写回 `:root` |
| 管理端页面是否吃到用户端钴蓝/银蓝 | 不会：`.is-admin` 覆盖了 `--iris-brand-primary → --admin-primary`、`--iris-surface → --admin-surface` 等；Tailwind 的 `--color-*` 经 `@theme inline` 在使用处解析，因此管理端子树拿到的是管理端值（`inline` 的关键价值，见 `tailwind-review.md`） |
| 管理端排版 | D-S16 保持 `--font-sans` 为生产 Noto 字栈；Manrope 只经 `--iris-font-ui` 给新代码，管理端 6 个消费 `--font-sans` 的 CSS 文件不受影响 |
| AI 紫是否混入管理端 | 规则上禁止（D-S4），技术上**未中和**（F-07）；当前生产对 `--iris-ai-*` 零引用，无现实污染 |
| 圆角/密度 | 管理端圆角经 `.is-admin` 映射到 `--admin-radius-*`，不被 Q5 的梯级改写 |

结论：管理端冻结成立，候选令牌**没有**改动任何管理端取值；F-07 是「未来可能」的风险，不是现状污染。

## 2. 小程序（生成契约）

`check-miniapp.mjs` 在沙箱里真实跑 `miniapp/scripts/gen-tokens.mjs`，我的复跑与建设方一致：**17 条检查全部通过**（README 写 16 条，见 F-03）。

| 检查 | 我复核到的结果 |
|---|---|
| 生成器退出码 | 0 |
| 生成 `tokens.scss` | 存在，内容与生成结果一致 |
| `--brand-canvas / surface / muted / text` 两种主题均可解析为 hex | 通过（W1 规则同源） |
| 品牌主色选取 `--iris-brand-primary` | 通过 |
| 生成物中无 `color-mix()` / `clamp()` / `light-dark()` | 通过——小程序 WXSS 不支持这些函数，这条是关键约束 |
| `theme.json` 全是 hex、浅暗不同 | 通过（浅 `#f2f6fc`、暗 `#0b1220`） |
| 生产 `tokens.scss` / `theme.json` 未被手改 | 哈希 `57a7bf95…` / `3fcdc620…` 与生产一致 |
| advisory | 1 条：`--admin-ambient` 不在小程序令牌集内（管理端不进小程序，合理） |

结论：小程序契约成立，且**没有为了让检查通过去改生成文件**。

## 3. 旧令牌迁移（169 个）

`legacy-token-mapping.csv` 169 行与生产令牌名一一对应，分布：

| 状态 | 数量 | 含义 |
|---|---:|---|
| kept | 68 | 名称与取值都不变（多数是 `--admin-*` 与尺寸令牌） |
| remapped | 100 | 名称保留，值改为指向新语义层（`--surface-3: var(--iris-surface-3)` 这类） |
| changed | 1 | `--night-sky`：绿黑渐变 → ocean 渐变（Q3 深海光域，登记在案） |

迁移风险（DS-03 落地时要处理的）：

1. **值会变**：`remapped` 的 100 个令牌在换肤后解析值不同（这是设计意图），但生产里若有**硬编码旧值的测试**（`web/src/styles/tokens.contrast.test.ts`、`hardcoded-colors.test.ts` 这类棘轮测试）需要同步更新期望值，否则 DS-03 一接令牌就会红。
2. **`--night-sky` 的渐变**：唯一 changed 项，品牌/暗色页面的夜空背景会从绿黑变深蓝，属预期视觉变化，需要在正式验收时单独看一眼。
3. **旧名与新名同名不同值的历史坑**（D-S17 已处理）：桥接不重定义 `--radius-sm/md/lg/xl/2xl`，避免了「兼容层 24px vs 桥接 16px」的双真源。

## 4. 结论

管理端与小程序两条边界都守住了：管理端取值零改动、小程序生成契约真实可跑且不手改生成文件。迁移风险集中在 DS-03 的测试期望值更新与 `--night-sky` 的视觉变化，属可预期的落地工作，不是本轮的缺陷。
