# R9 · 测试真实性审查

判据不是「报告写着 PASS」，而是三件事：**能复跑**、**会失败**、**没被削弱**。

## 1. 复跑（我在独立副本里跑的）

| 门禁 | 命令 | 退出码 | 耗时 | 结果 |
|---|---|---:|---:|---|
| typecheck | `npm run typecheck` | 0 | 13.9s | 通过 |
| lint | `npm run lint` | 0 | 17.3s | 通过 |
| test | `npm test` | 0 | 36.1s | **120 文件 / 1,263 用例 / 0 失败 / 0 跳过** |
| build | `npm run build` | 0 | 15.7s | 通过，`dist` 存在 |
| 令牌 14 类 | `validate-tokens.mjs` | 0 | <1s | 14/14 通过 |
| 对比度 | `check-contrast.mjs` | 0 | <1s | 513 对 / 0 失败 / 11 advisory |
| 桥接 | `build-tailwind.mjs` | 0 | ~4s | 17 断言通过，产物哈希与建设方一致 |
| 浏览器 | `verify-browser.mjs` | 0 | ~18s | 85/85 |
| 小程序 | `check-miniapp.mjs` | 0 | <1s | 17/17 |

与建设方声明的差异只有一处：小程序是 **17** 条不是 16 条（F-03）。`120/1263/0 跳过` 与建设方一致。

## 2. 「会失败」——故障注入（阴性对照）

这是本次审查最重要的一步：一个永远为绿的门禁等于没有门禁。我在**独立夹具**（`%TEMP%/…/fi`，只含 `tokens.next.css`、`tailwind-theme.next.css`、两个脚本）里注入 5 个缺陷，逐个确认门禁**确实失败**：

| 注入 | 期望触发的规则 | 实际 |
|---|---|---|
| `--iris-text-label-size: 10px` | T1 | `[T1] --iris-text-label-size=10px 低于 11px 下限`，退出码 1 |
| `--iris-review-pending-fill` 改为 `var(--iris-green-500)` | A2 | `[A2] light：review 与 status 在 fill 上解析到同一原始值 #22c55e…语义轴不得互相顶替`，退出码 1 |
| 删掉 `html.dark` 的 `--iris-canvas` | D2 | `[D2] 暗色主题缺少必需的覆盖 --iris-canvas`，退出码 1 |
| `--iris-brand-primary` ↔ `--iris-brand-primary-strong` 成环 | C1 | `[C1] 令牌依赖成环：…`，退出码 1 |
| `--iris-text-tertiary` 由 n-650 改为 n-400 | 对比度 | `513 对：失败 17`（light 13 / 其它上下文 4），**退出码 1** |

恢复原文件后全部回到绿（14/14、513 对 0 失败）。逐字记录见 `evidence/rerun/fault-injection.txt`，对比度那次的完整输出见 `evidence/rerun/contrast-negative-control.log`。

结论：14 类规则与对比度门禁**都是真门禁**，不是装饰性断言。

## 3. 「没被削弱」

| 检查 | 结果 |
|---|---|
| 是否删测试 / 改期望 | 生产 `web/` 无任何改动（哈希未变），门禁跑的是 HEAD 原样代码 |
| 是否放宽阈值 | `run-gates.mjs` 直接调用 `package.json` 里的原脚本，不传额外参数；4.5 与 3 的阈值写死在检查脚本里，未被参数化 |
| 是否扩大 skip | vitest 输出无 `skip` 行，1263 全执行 |
| advisory 是否被滥用 | 34 条 advisory **全部**是 `required=3` 且 `bg=--surface` 的填充对；**0 条** 4.5 的文本对被标 advisory |
| 断言强度 | 浏览器检查是**精确值相等**（`expected: rgb(242,246,252)` vs `actual: rgb(242,246,252)`），不是「元素存在」这类弱断言；样例见 `evidence/rerun/browser-verification.json` |
| 截图是否伪造 | 我用自己的 Playwright 脚本独立截图 8 张，与建设方 8 张**逐字节相同** |
| 示意数据 | 验证页表格带 `示意数据，不含真实患者信息` caption，符合「不虚构」 |

## 4. 发现的覆盖漏洞

1. **验证脚本自身零测试（F-09，P3）**：Iris-DS02 下 0 个 `*.test.*`。直接后果是 `parseRules` 的计数 bug（F-02）没有任何用例能发现——它把 `.is-dark, .is-night` 的 18 条声明算了两遍，把 1,084 说成 1,102。
2. **边界值无守护（F-06 的根因之一）**：`--iris-evidence-not-archived-fill` 的 2.98 距离 3 只差 0.02，任何色值微调都会翻转结论，但没有回归断言盯着它。
3. **jsdom 无 canvas（生产测试的既有盲区，非 DS-02 引入）**：`gates-test.log` 有 7 条 `HTMLCanvasElement.getContext() not implemented`。涉及绘制的断言在 jsdom 下实际不测绘制；DS-03 若动图表组件，需要补浏览器侧覆盖。
4. **材质叠实拍背景的对比度未覆盖**：验证页的 M3 材质叠在纯色画布上，没有「照片底」的最坏情况（见 `contrast-reverification.md` §4）。属 DS-03 的待办，不是本轮缺陷。

## 5. 结论

关键门禁可复跑、会失败、未被削弱，截图与产物可确定性复现。真实性的问题不在「测试是否作假」，而在「测试是否够多」——脚本自身没有测试，这已经让一个计数错误溜过去了（F-09）。
