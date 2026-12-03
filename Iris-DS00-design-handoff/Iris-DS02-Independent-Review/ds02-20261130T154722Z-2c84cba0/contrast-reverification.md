# R6 · 对比度独立重算

方法：不调用建设方的 `check-contrast.mjs` 作为唯一依据。自写一套实现（`evidence/rerun/indep-contrast-arithmetic.py`）：

1. sRGB 通道线性化（`c/12.92` / `((c+0.055)/1.055)^2.4`，阈值 0.04045）；
2. 相对亮度 `0.2126R + 0.7152G + 0.0722B`；
3. 比值 `(Lmax+0.05)/(Lmin+0.05)`；
4. 对带 alpha 的背景（`*-soft over --bg` 这类），**先在背景上合成再算**，不拿原始 rgba 直接比。

## 1. 覆盖率

| 上下文 | 对数 |
|---|---:|
| light | 176 |
| dark | 176 |
| dark-panel | 12 |
| sheet（白纸） | 22 |
| dark-sheet（暗色纸面） | 35 |
| night-sheet（夜间判读） | 16 |
| brand-light / brand-dark | 12 / 12 |
| admin-light / admin-dark | 26 / 26 |
| **合计** | **513** |

其中有 **113 对**是「文字/图形压在透明色层上」（背景列写成 `… over …`），说明合成确实被建模了，不是只比两个不透明色。

## 2. 算术复核结果

- 513 对全部重算，**最大偏差 0.05**；只有 1 对超过 0.05 阈值的一半以上需要看：
  `dark --fg on --iris-material-m1-bg over --bg`，建设方 14.93、我 14.98（差异来自合成顺序的舍入，对结论无影响）。
- 关键解析值与我的独立令牌解析一致：
  - 浅色三级文字 `#4E6288` on `#D7E3F3` = **4.72**（≥4.5）；
  - 浅色三级 on 画布 = 5.65；
  - 暗色三级 `#A9BFDC` on `#2C4464` = **5.28**；on 面板 = 8.40；
  - 浅色主墨 on surface-3 = 11.44。
- 因此 decision-register 里写的「surface-3 最紧，4.65」与 CSV/重算的 **4.72** 不一致（F-06）；两者都达标，结论不变。

## 3. 边界与豁免

### 正文 4.5:1

最紧的五对（全部通过）：

| 对 | 比值 |
|---|---:|
| light `--iris-ai-on-fill` on `--iris-ai-fill` | 4.53 |
| dark 同上 | 4.53 |
| sheet `--signal-text` on `--signal-soft over --paper-surface` | 4.60 |
| light `--fg-3` on `--surface-3` | 4.72 |
| light `--iris-refusal-on-fill` on `--iris-refusal-fill` | 4.74 |

4.53 与 4.60 都贴着阈值。它们不是缺陷，但**任何一次色值微调都可能把它们打到线下**，建议 DS-03 把这两对列入回归基线。

### 非文本 3:1

- 焦点环：light 6.25、dark 6.21（`--iris-focus-ring` / `--iris-border-focus` on surface），明显达标。
- 控件边框 `--iris-border-control`：light 3.54、dark 4.37，达标（D-S1 成立）。
- 11 条 advisory（全部为 `*-fill on --surface`，按 D-S3 豁免）：

| 上下文 | 令牌 | 比值 |
|---|---|---:|
| light | `--iris-status-success-fill` | 2.28 |
| light | `--iris-status-warning-fill` | 2.15 |
| light | `--iris-status-neutral-fill` | 1.68 |
| light | `--iris-review-pending-fill` | 1.68 |
| light | `--iris-review-ai-only-fill` | 2.54 |
| light | `--iris-evidence-archived-fill` | 1.81 |
| light | `--iris-evidence-insufficient-fill` | 2.06 |
| light | `--iris-evidence-not-archived-fill` | **2.98** |
| light | `--iris-evidence-unknown-fill` | 1.52 |
| dark | `--iris-status-neutral-fill` | 2.89 |
| dark | `--iris-review-pending-fill` | 2.89 |

豁免成立的前提是「这些 fill 永远与文字标签同屏」。我逐条核对 D-S3 的适用范围，豁免**没有**蔓延到文字色、边框或焦点环；11 条也**全部**是 fill 对 surface，符合登记。

`--iris-evidence-not-archived-fill` 的 2.98 距阈值 0.02，属舍入敏感项（F-06）。

## 4. 玻璃与最坏背景

- 材质 M1–M3 的合成背景被建模（`--iris-material-m1-bg over --bg` 等），不是跳过。
- 「最坏背景」覆盖到了：`surface-3`（浅色最暗的表面）、`#2C4464`（暗色最亮面板）、暗色纸面、夜间纸面、管理端深色面板。
- 未覆盖的场景（如实披露）：**品牌首屏的 M3 光学材质叠在实拍/渐变背景上的极端情况**——验证页里的品牌区是纯色画布上的材质示意，没有「照片底」的最坏情况。DS-03 若把材质铺到实拍图上，需要补一轮「材质叠图」的合成对比度。

## 5. 结论

513 对全部独立重算通过；4.5 与 3 的达标结论成立；11 条 advisory 的豁免边界没有被偷偷扩大。需要记录的是：两对贴线（AI on-fill 4.53、signal-text 4.60）、一条舍入敏感（2.98）、以及一处未覆盖（材质叠实拍背景）。
