# docs/ 索引

`docs/` 只放**文档**。按用途分组；新增文档归到对应分组，过期文档就地删除，不要在别处复述。

## 目录分层（先看这个）

| 层 | 位置 | 是什么 | 判断标准 |
|---|---|---|---|
| **活文档** | `docs/` 各分组（见下） | 当前事实、当前契约、操作手册 | 与代码/迁移不一致时，以代码为准并**改文档** |
| **一次性证据** | `docs/archive/<YYYY-MM>/` | 某批次 / 某 PR 的评审报告、审计材料、状态快照 | 记录当时的结论，**不是**现行契约；只增不改 |
| **视觉证据矩阵** | `docs/design/admin-*`、`docs/assets/iris2/r2\|r25` | before/after 截图矩阵 | 已按「每主题 ≤12 张代表图」裁剪，清单在同级 `inventory.csv` |
| **非文档交付物** | 仓库根 `delivery/`（gitignore） | 软著 / 专利 / 竞赛材料 | 不进 `docs/`，不进 git |

### 视觉证据裁剪规则（2026-11-22 起）

对比截图为一次性取证：每个主题保留 **≤12 张代表图**（优先 1440 宽，light / dark 各一），
其余文件删除，并在**所在目录**写 `inventory.csv`（文件名、字节、md5、理由、取回路径）。

原始字节仍在 git 历史里，按下列方式取回：

```
git show <commit>:<path> > <file>
```

详见 `archive/2026-11/README.md`。

## 约定与真源

| 文档 | 何时读 |
|---|---|
| `agent-worktree-conventions.md` | 在多个工作树里跑 git、杀 Windows 进程、清理临时验证产物、工作树与服务收尾（`scripts/worktree-hygiene.sh` / `scripts/dev-servers.sh`） |
| `product/wechat-miniapp/README.md` | 改 `miniapp/` 或后端小程序令牌通道前读：范围、同源与令牌通道约束、V35 绑定表、本地联调与未决风险 |
| `docker-test-resources.md` | 跑 / 改任何 Docker 测试入口、回收遗留容器与卷、判断某资源能不能删之前读 |
| `backend-image-storage-failure-semantics.md` | 改判读影像上传 / 对象存储失败处理前读：影像存储失败为何终止而不是落「无原图记录」、补偿删除边界、已知限制 |
| `backend-split.md` | 改动 `frontend/` 或 `algorithm/` 共享目录，判断是否需要人工搬运到另一条后端线 |
| `flyway-migration-history-plan.md` | 新增迁移版本、处理 V8 checksum、`flyway repair`、分支版本号撞车 |
| `../DESIGN.md` | 写 `web/` 页面 / 组件 / 样式，或评审前端 diff（**Iris 2.2 · Adaptive Visual System**，目标规范；令牌事实以 `web/src/styles/tokens.css` 为准）。旧版（2026-11-21 重写前）见 `git show 34e94c9a:DESIGN.md` |
| **Iris 2.2**（2026-11-21 起） | 当前 UI 版本；2.1 UI 冻结已结束，一般视觉迭代按 `DESIGN.md` 现行规则执行。2.1 冻结 tag `iris-ui-v2.1-freeze-20261115`（→ `80f53f7f`）只作历史基线 |
| `design/iris21-ui-freeze-exceptions.md` | **已归档**：2.1 冻结期的放行台账与历史事实，不再作为现行审批规则 |
| `design/iris22-admin-metric-registry.md` | 改管理端任何统计读数前先读：指标定义、时间语义、缺失值规则、数据状态（B0 契约） |
| `design/iris22-admin-analytics-backend-plan.md` | 改 `/stats/admin/analytics` 前读：接口形状、SQL、索引基准与迁移门槛（B1 已实施） |
| `design/iris22-admin-analytics-b2-field-mapping.md` | 改数据分析页前读：每个数字对应的真实字段、不做项、页面状态与验证记录（B2） |
| `design/iris22-admin-dashboard-b3-audit.md` | 改运营总览前读：逐卡数据源、真实可操作性、与数据分析的重复、已关闭能力与缺失的健康数据源（B3-0） |
| `design/iris22-admin-dashboard-b3-implementation.md` | 改运营总览前读：四项决策的落地方式、四区结构、缺字段不补零、验证与截图（B3） |
| `design/IRIS_2_DESIGN_REFERENCE_BRIEF.md` | 查 Iris 2.0 的视觉参考来源与取舍（A/B/F/G/H/I 代号定义、原始链接） |
| `design/iris-2-rule-change-matrix.md` | 查旧「白色仪器」规则改成了什么、为什么改、落地到哪一步 |
| `design/iris-2-implementation-roadmap.md` | 查首页 / 管理端 / 协作台各自的实施顺序、范围与验收门禁 |
| `design/iris-2-r2-5-product-shell-audit.md` | 查 R2.5 全站视觉审计与 Shared Product Shell 的 PR 拆分 |
| `design/iris-r3-user-experience-inventory.md` | 查 R3 用户端体验重设计的现状盘点 |
| `design-system.md` | 仅 `frontend/`（Vue **已弃用**线）青绿 `--iris-*` 的旧规则，不是产品前端真源 |
| `architecture/codebase-archaeology-2026-11-17.md` | 查架构演变时间线、有意设计 vs 历史包袱的归因、可安全移除清单 |
| `architecture/governance.md` | 查架构治理基线、模块与状态所有权、决策、验证进度和待处理项 |
| `architecture/css-architecture-contract.md` | 查 Tailwind / Iris CSS 的职责边界与 `@layer` 迁移路径 |
| `architecture/migration-matrix.md` | 查各目标库的迁移升级路径 |
| `architecture/postgresql-pgvector-migration-report-2026-11-28.md` | 查 MySQL+Chroma → PostgreSQL 18 + pgvector 迁移的决策、验收证据、本轮修复的移植缺陷与生产切换授权清单 |
| `architecture/multi-agent-adr.md` | 查多 Agent 架构决策记录 |
| `testing/2026-10-19-test-audit.md` | 质疑某个测试是否真的调用了被测实现 |
| `testing/verification-levels.md` | 决定这次改动该跑 L0/L1/L2/L3 的哪一级，以及各模块至少跑什么（`scripts/verify-fast.sh`）；§7 是 CI 减负（G1）与 PostgreSQL 端口的决策与实测 |
| `testing/ci-coverage-map.md` | 查哪个 CI job 跑哪些套件、靠什么环境变量、证明什么风险域；数据库换型后需同步 |
| `testing/ci-trust-model.md` | 查「谁在保护门禁本身」：CODEOWNERS、`ci-change-approved` 标签、产物可重跑契约，以及做不到的部分 |
| `architecture/g0-engineering-governance-audit-2026-11-27.md` | 查 G0 治理审计的原始事实（带日期的历史记录，勿当现值引用） |
| `testing/2026-11-23-user-feedback-acceptance.md` | 查用户反馈（`t_user_feedback`、`/feedback`、`/admin/feedback`）的交付边界、接口与状态机、验证读数、合并顺序与已知限制 |
| `testing/2026-11-24-user-notification-acceptance.md` | 查站内通知（`t_user_notification`、`/notifications`、铃铛）的四个触发点、接口、保留期清理、验证读数与已知边界 |
| `testing/pr153-visual-20261123/README.md` | 查 PR #153 rebase 后 Dashboard / Analytics 的视觉回归证据、夹具边界与复现说明 |
| `reproducibility/p1_f01_fold_repair.md` | 追溯 P1-F01 冻结折修复的来历 |
| `security-governance-plan-2026-11-18.md` | 判断 MD5→BCrypt 存量迁移的退出条件、配置中心三条上线门禁、CSRF 判定口径 |
| `cleanup-ledger-2026-11-18.md` | 接手「考古报告逐项清理」前先读 |

## 领域能力说明

| 文档 | 何时读 |
|---|---|
| `diagnosis-task.md` / `doctor-review.md` / `patient-draft.md` | 影像任务、医生复核、草稿校验的语义边界 |
| `patient-authorization.md` / `patient-authorization-clinical-semantics.md` | 患者授权与临床语义 |
| `patient-explanation.md` / `patient-follow-up.md` | 分层解释与随访 |
| `controlled-references.md` | 受控参考资料的治理与检索 |
| `product/news/implementation.md` | 资讯采集 Worker 的实施边界及后续 Java 集成门槛 |
| `product/news/wp-08b2-production-loop.md` | 资讯精选最小生产闭环：证据核验账本、冻结回执转候选、十份真实资料 |
| `product/news/wp-08b2-paid-integration-plan.md` | 付费联调方案（未执行，需单独授权） |
| `product/news/wp-08b2-runtime-closure.md` | 管理员精选入口、工作台接线、错误语义与 PostgreSQL 隔离验收 |
| `collaboration-runs.md` / `collaboration-client.md` / `collaboration-release-runbook.md` | 多 Agent 协作运行的协议、客户端与发布手册 |
| `graph-execution.md` / `subagent-delegation.md` | 图执行与子代理委派 |
| `system-states-inventory.md` / `system-states-governance-report.md` | 状态清单与治理结论 |

## 发版集成（RC v1.1.0）

| 文档 | 何时读 |
|---|---|
| `release/v1.2.0-release-notes.md` | **v1.2.0 正式发布说明（中英文，随版本维护）** |
| `release/v1.1.0-release-notes.md` | v1.1.0 发布说明（历史版本） |
| `release/integration-ledger.md` | 查本轮集成的批次进度、契约裁定与已关闭阻断 |
| `release/pr-disposition.md` | 查每个 PR 的去向（INCLUDE / ABSORB / DEFER / SUPERSEDED / HOLD） |
| `release/conflict-resolution.md` | 查冲突文件的语义裁定 |
| `release/verification-matrix.md` | 查每条结论绑定的 SHA、命令与未执行的门禁 |
| `release/upgrade-rollback-manual.md` | 部署前核对、升级步骤与回滚路径（**不授权部署**） |
| `release/codex-no-go-remediation.md` | 查 Codex NO_GO 逐条整改的根因、提交与回归证据；原始审查报告在 `archive/2026-11/codex-audit-2026-11-19/` |
| `release/release-candidate-readiness.md` / `release/merge-readiness-report.md` | 查终态判定与「现在能不能合并」 |

## 知识库

- `眼科疾病知识库.md` — 领域语料说明
- `知识库使用指南.md` — RAG 文档上传 / 检索的使用说明

## 计划与规格（历史快照，按时间倒序）

- `product/iris-control-center-1.0-mvp-prd.md` — 系统配置中心 MVP PRD（V0.1；WP-01A–D 已**合入 master（默认关闭、未启用）**，契约裁决见 §11.1）
- `product/wp-00/` — WP-00 源代码审计交付物（配置项清单、模型调用清单、配置边界、ADR、API 契约、审计结论）；原始基线 `f42065e4`
- `product/wp-00/wp-00-5-baseline-audit.md` — **WP-00.5 增量审计（2026-11-23，基线 `5dc2eac5`）**：最新基线变更、过期契约勘误、WP-01 开发计划与验收矩阵、READY/BLOCKED 结论
- `product/wp-01/wp-01b-persistence-and-config-api.md` — **WP-01B 交付记录（已合入 master）**：V36 五表、配置读取/草稿 API、审计、测试矩阵与 WP-01C 准入
- `product/wp-01/wp-01c-publish-approval-design.md` — **WP-01C 设计裁决**：幂等插入先行（修复 R-1）、绑定链、状态机、事务顺序、并发与 STALE 落点
- `product/wp-01/wp-01c-publish-approval-delivery.md` — **WP-01C 交付记录（已合入 master）**：V37、审批/发布/回滚 API、并发与失败恢复证据、验证报告与剩余风险
- `product/wp-01/wp-01d-final-audit.md` — **WP-01D 最终审计与验收（已合入 master，基线 `5dc2eac5`）**：P0/P1/P2 清单、跨进程并发与故障注入证据、契约裁决（批准即发布 / 40906）、L3 复跑与合并准入判断
- `plans/2026-11-23-user-feedback-plan.md` — 用户反馈功能的实施计划（已实施；保留命名、范围与验证门槛的决策依据）
- `plans/2026-11-24-user-notification-plan.md` — 站内通知的实施计划（已实施；四个触发点、文案定稿策略与不做的清单）
- `plans/` — 2026-04 的移植、Admin UI、gRPC、MCP、find-lock、用户中心、会话管理设计/实施计划
- `superpowers/specs/`、`superpowers/plans/` — P2 系列与 React 管理后台的设计规格与实施计划

> `plans/`、`superpowers/` 是分批归档的历史快照，只描述当时的决策；
> **当前真源永远是代码与迁移**。冻结的算法侧契约见 `algorithm/p1/`（只读）。

## 评审报告

| 文档 | 何时读 |
|---|---|
| `2026-11-16-web-react-code-review.md` | 查 `web/` 的性能 / 包体 / 设计系统技术债与改进清单（基线 `9d3c5317`） |
| `2026-11-17-fix-batches-review-report.md` | 查四条修复分支的 `/code-review` 发现汇总与验证读数 |
| `archive/2026-11/reviews/repo-wide-code-review-2026-11-23-consolidated.md` | 追查 2026-11-23 全仓库审查的 22 条 P1（S/M/D/A/G/P 六组）与 §8 验收矩阵；PR #156 逐条关闭它 |

一次性评审报告（E-09 选型、R3 Roundtable、R5、Roundtable 3.0、2026-11-23 全仓库审查）已归档到 `archive/2026-11/reviews/`。
新的一次性评审请写到 `archive/<YYYY-MM>/`，不要放在 `docs/` 根目录。

## 不在这里的东西

- 领域词汇表与模块边界 → 仓库根 `GLOSSARY.md`
- 代码风格与判断类约定 → 仓库根 `CODING_STANDARDS.md`
- 后端验证命令 → `scripts/verify.sh`
- 软著 / 专利 / 竞赛材料 → 仓库根 `delivery/`（gitignore，不进 git）
- 本机环境事实（MySQL 端口 / 账号）→ 主检出目录的 `CLAUDE.local.md`（不入库）
