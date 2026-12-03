# DS-02 独立审查报告

- 审查者：DS02-Independent-Reviewer（独立会话，非建设会话）
- 运行标识：`ds02-20261130T154722Z-2c84cba0`
- 基线：`master@2c84cba0`（本机 master 独有提交；origin/master 为 `7c66bd02`，见 F-01）
- 交付清单：`handoff/manifest.json`，SHA-256 `63ae431a8f2d8d688b5625377bf3f5abec40191795508808e299a0012f8acaf9`，68 个文件 / 10,839,896 字节（不含 4 个 handoff 文件）
- 资产冻结时刻：2026-12-01 01:30:27 +08:00（`evidence/asset-snapshot-start.json`，72 个文件）
- 审查窗口：2026-12-01 01:31 – 01:44 +08:00
- 收尾复核：2026-12-01 01:43 对 72 个资产重新计算 SHA-256 → **0 变化、0 缺失、0 新增**；审查期间建设方未再写入

## 最终结论

**REVIEW_PASS**

- 发现的 P0 = 0，P1 = 0，P2 = 1，P3 = 8。
- 唯一 P2（F-01）是「基线提交不在任何远端分支上」的可审计性问题，不影响候选资产本身的正确性，不阻塞正式人工视觉验收。
- 8 条 P3 均为文档口径、可移植性、规则落地方式与脚本自测缺口，建议在 DS-03 前顺手修掉，不要求重新交付。

> 本结论只代表「技术前置条件成立、可以进入产品负责人的人工视觉验收」，**不代替产品负责人冻结设计标准**。

## 我实际复跑了什么（不采信建设方的 PASS 声明）

所有复跑都在独立副本中进行：`%TEMP%/ds02-review-1796059862/DS02`（Iris-DS02 的逐字节副本）。脚本的输出目录被重定向到该临时副本，**没有向 Agent A 的目录写入任何字节**。

| 门禁 | 建设方声明 | 我的复跑结果 | 差异 |
|---|---|---|---|
| 令牌静态检查 `validate-tokens.mjs` | 14 类全过，619 令牌 / 1,102 声明 | 14 类全过，619 令牌 / **1,084 条独立声明** | 声明口径差异，见 F-02 |
| 对比度 `check-contrast.mjs` | 513 对，0 失败，11 advisory | 513 对，0 失败，11 advisory | 一致（另用自写 WCAG 实现重算，最大偏差 0.05） |
| Tailwind 桥接 `build-tailwind.mjs` | 17 断言全过 | 17 断言全过，产物 **SHA-256 `69110aab…`、51,869 字节**，与建设方逐字节一致 | 一致（确定性复现） |
| 浏览器 `verify-browser.mjs` | 85 条全过 | 85 条全过；另自写 Playwright 脚本独立截图 8 张 | 一致（8 张全页截图与建设方**字节相同**） |
| 既有门禁 `run-gates.mjs` | 120 文件 / 1263 用例 / 0 失败 / 0 跳过 | typecheck / lint / test / build 全过，120 文件 / 1263 用例 / 0 跳过 | 一致 |
| 小程序契约 `check-miniapp.mjs` | 16 条全过 | **17 条**全过（文档少报 1 条，见 F-03） | 条数口径差异 |
| 生产未改动 `check-production-unchanged.mjs` | ok | ok；9 个关键文件哈希与冻结时一致；HEAD 两处均为 `2c84cba0` | 一致 |

独立复算的额外工作（不在建设方脚本覆盖内）：

1. 用自写的 CSS token 解析器重算架构：1,084 条声明 / 619 个唯一令牌 / 0 个环 / 0 个未定义引用 / 0 个自引用别名 / 0 个无引用令牌；17 组「同色」全部落在同一语义轴或中性灰阶内（A2 成立）。
2. 用自写的 WCAG 2.2 实现（先做 alpha 合成再算比值）重算 513 对，逐行与建设方 CSV 对比，最大偏差 0.05。
3. 用自写 Playwright 脚本独立捕获 Light/Dark × 390/768/1440/1920 的全页截图，与建设方 8 张截图逐字节比较：**完全相同**（这是最强的一条「没有伪造截图」证据）。
4. 对照后端源码核对语义事实：`HumanReviewStatus` 5 个值、`DiagnosisCategoryEnum` 8 类、`CollaborationEvents` 4 个角色、AI 路径 `severity=NOT_ASSESSED`、正式复核默认关闭。

## 发现摘要

| 编号 | 严重度 | 一句话 |
|---|---|---|
| F-01 | P2 | 基线 `2c84cba0` 只存在于本机 master 与 `t3/ds01-design-system-audit`，任何远端都取不到 |
| F-02 | P3 | README「1,102 条声明」是解析器把选择器列表展开后的计数，文件里实际 1,084 条 |
| F-03 | P3 | 小程序契约实为 17 条，README / validation-report / acceptance-report 三处都写 16 条 |
| F-04 | P3 | README 截图构成算式 `8 全页 + 7 片段` = 15，与实际 22 张（8 + 14）不符 |
| F-05 | P3 | READY 在 8 秒内发布两次（17:29:42 → 17:29:50），窗口内读取会锁到旧哈希 |
| F-06 | P3 | advisory 中 `--iris-evidence-not-archived-fill` 为 2.98，与阈值 3 只差 0.02，舍入敏感 |
| F-07 | P3 | D-S4「`.is-admin` 内禁用 AI 紫」没有技术兜底，`.is-admin` 块未中和 `--iris-ai-*`（当前生产零引用） |
| F-08 | P3 | `run-gates.mjs` / `validate-tokens.mjs` 硬编码本机绝对路径，第三方无法复跑 |
| F-09 | P3 | 验证脚本自身零测试，F-02 的计数错误因此没有被发现 |

逐条证据与复现方式见 `findings.csv`。

## 交付物导航

| 想看什么 | 读 |
|---|---|
| 逐条问题 + 复现步骤 | `findings.csv` |
| Q1–Q7 与 D-S1–D-S18 的逐条合规判断 | `decision-compliance.md` |
| 三层令牌架构、环、孤儿、漂移 | `token-review.md` |
| `@theme inline` 桥接与层叠共存 | `tailwind-review.md` |
| 十条语义轴 vs 后端真实契约 | `clinical-semantic-review.md` |
| 513 对对比度的独立重算 | `contrast-reverification.md` |
| 管理端 / 小程序 / 旧令牌兼容 | `compatibility-review.md` |
| 测试真实性（含「测试本身有没有漏洞」） | `test-reverification.md` |
| 双主题 × 四宽度视觉预审 | `visual-precheck.md` |
| 次日人工验收入口 | `morning-review.md` |
| 机器可读结论 | `verdict.json` |
| 原始证据 | `evidence/`（冻结快照、独立截图、复跑输出与日志） |

## 隔离声明

- 未修改 Agent A 的任何候选令牌、桥接、脚本、报告或截图。
- 未修改生产 `web/src/styles/tokens.css`、`web/src/index.css`、`DESIGN.md`、`web/DESIGN.md`、小程序生成文件、`pom.xml`、CI 配置（冻结时与收尾时哈希一致）。
- 未修复任何发现；未推送、未合并、未部署；未访问真实患者数据；未发起付费模型调用。
- 临时副本 `%TEMP%/ds02-review-1796059862` 在结论签发后删除。
