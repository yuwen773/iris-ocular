# R4 · Tailwind CSS v4 桥接审查

方法：解析 `tailwind-theme.next.css` 的 `@theme inline` 块体；在隔离沙箱里**自己重跑一遍** Vite + `@tailwindcss/vite` 编译；检查编译产物的引用结构；再对照浏览器计算样式（85 条检查 + 我自己的截图与采样）。

## 1. 桥接本身

| 项 | 实测 | 判断 |
|---|---|---|
| `@theme inline`（而非普通 `@theme`） | 存在，第 35 行；文件头写明「inline 是上下文翻转的必要条件」 | 正确：普通 `@theme` 会在 `:root` 把值冻成字面量，`.is-sheet` / `.is-admin` 就不再跟随 |
| 声明条数 | **242**（我解析块体逐条计数） | 与 README/validation-report 的 242 一致 |
| 字面色 | **0 个 hex、0 个 `rgb()/rgba()`** | 与 B1 断言一致；我独立用正则扫描确认 |
| 引用目标 | 绝大多数 `var(--iris-*)`；约十余条经兼容别名（`--brand-*`、`--danger`、`--viz-*`） | 兼容别名本身是纯 `var()` 链（例：`--brand-primary: var(--iris-brand-primary)`），所以 `.is-admin` 翻转 `--iris-brand-primary` 时桥接变量同样跟随——这条我逐链验证过，没有断链 |
| 旧圆角名 | `--radius-sm/md/lg/xl/2xl` **一个都没有** | 符合 D-S17（避免同名不同值） |
| 分类 | color 161 / text 44 / radius 13 / breakpoint 7 / font 5 / shadow 4 / ease 3 / 其它 5 | 覆盖面合理，没有为「用 Tailwind」而扩大桥接面 |

## 2. 编译产物

隔离沙箱：`@import "tailwindcss"` → 候选令牌 → 候选桥接，Vite 编译。

| 项 | 建设方 | 我的复跑 | 结论 |
|---|---|---|---|
| 字节数 | 51,869 | 51,869 | 一致 |
| SHA-256 | `69110aabe03c7dc805cf6cebfa8a8cd16443e9d145beab036d632555d038bd7e` | 同值 | **确定性可复现**（两次运行、不同时刻） |
| 桥接断言 | 17 条全过 | 17 条全过 | 一致 |
| 产物中 `var(--iris-*)` 引用 | — | 640 处 | 工具类确实走令牌 |
| 产物中的字面色 | — | 364 个 hex、1 个 rgba() | **全部来自 Tailwind 运行时默认**（`--tw-shadow:0 0 #0000`、`--tw-ring-offset-color:#fff`、preflight 的 `background-color:#0000`），没有一处是作者色。README 的「零字面色」指桥接与作者样式，指代正确，但「产物零字面色」这句话不成立——建议措辞收敛到「桥接零字面色」 |

## 3. 任意值 / 默认调色板滥用

- 验证页 `candidate/index.html` 中 `[13px]`、`[#fff]` 这类 arbitrary utility **0 处**。
- 桥接没有把 Tailwind 默认调色板（`--color-slate-500` 等）暴露出去；`--color-*` 全部指向 iris 令牌。
- 工具类没有被拿来「机械 Tailwind 化」：预览页的 10 个区块里，光学材质、纸面、管理端都是专用 CSS，utilities 只做布局与排版。

## 4. 层叠与渐进共存

- 生产 `web/src/index.css` 与 `web/src/styles/tokens.css` 哈希未变，**没有**加 `@layer theme, base, components, utilities` ——Q7 第 4 条「不全局启用」被遵守。
- 验证页的加载顺序是 `tailwind.build.css` → `preview.css`，即**未分层的作者 CSS 压在 utilities 之上**。这在演示页里是有意的（让预览样式覆盖工具类），但它也正好演示了 DS-03 迁移时的真实风险：未分层手写 CSS 会反压 utility。`css-architecture.md` 已把「逐文件包层协议」写成方案而不是已生效状态，与 Q7 一致。
- 新旧架构共存路径成立：旧名全部保留为别名，桥接只用语义名，因此「页面级渐进迁移」不需要一次性改 28k 行 CSS。

## 5. 结论

桥接的机制选择（`inline`）、引用完整性（242 条零字面色）、可复现性（同哈希）都站得住。唯一的表述问题：把「桥接零字面色」写成「产物零字面色」会被产物里的 Tailwind 运行时默认值打脸，建议在 DS-03 文档里收窄口径（不阻塞）。
