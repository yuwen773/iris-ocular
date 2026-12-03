# Iris 架构演变与历史包袱审计

审计日期为 2026-12-03。代码以 `t3/analyze-architecture-history@b16f21456883fb51ae29d3a91089eb7b6819db41` 为准，与本地 `origin/master` 一致。检出包含完整 Git 历史，HEAD 可达 872 个提交，其中 203 个在第一父链上。另检查了 Python 分支、发布及归档标签、并行治理分支，以及关键 PR 的远端状态和正文。涉及清理的结论以 HEAD 的源码、配置、脚本、测试和文档引用为依据。

## 结论

- **最适合先删的是已失去调用方的 UI 代码。** 管理端数据分析改版移除了三种旧图表的最后调用点。小程序中几个从未接线的组件和辅助函数也可一并梳理，保留实际使用的渲染与隐私授权路径。
- **最容易误导维护的是 MySQL 时代的验证入口。** PostgreSQL 已成为 Java 线的默认运行与 CI 基线，但 README、AGENTS 和局部运行指引仍有旧命令。旧全量脚本启动即退出，它的不可达实现却仍受 CI 文本检查保护。清理时要同时迁移入口提示和检查的断言对象。
- **体积较大的遗留仍有明确用途。** Vue 仍有独立构建检查和旧 API 调用。Chroma 仍用于迁移对照及手动演练。旧数据库记录、历史 SSE 消息和发布内容仍存在兼容读写路径。整块退役需要实际消费者、存量数据、回滚窗口和替代覆盖的证据。

## Git 与 PR 演变

| 阶段 | 决策、原因与现状 |
| --- | --- |
| 2025-10 至 2026-04，原型转服务 | 根提交 `d2a2014b` 导入 Spring Boot / LangChain4j 旧系统。4 月 `51b639d6` 用 gRPC 直传图像和哈希缓存替换 Flask HTTP，`f7c7afd3` 将对话切到 Spring AI Alibaba ReactAgent，`b96ecb05` 纳入 Vue。Java 管鉴权与业务持久化，Python gRPC 持有模型与推理的组合延续至今。 |
| 2026-07，补齐持久化和安全边界 | `a0e56a0f` 建 Flyway 历史，`45a57895` 加上传状态和补偿，`865fb655` 加会话串行队列与 Outbox，`13a6aac5` 接 BCrypt 及存量升级，`b8daaa7f` 分离推理缓存与用户记录，`44602fa9` / `00892d41` 引入质量、拒识、校准、模型登记和发布验证。P1 用隔离数据、模型和 GPU 探针验证训练可靠性，工作流目前仍执行常规算法测试及针对性 watchdog 检查。 |
| 2026-07 分叉，10–11 月正式双线 | Java HEAD 与 `origin/feature/python-backend@c7b1b88e` 的共同祖先是 `d74784ea`，两侧各自新增 651 / 54 个可达提交。Python 一侧 `63931d7b` 移除 Java 活跃资产，`f06b2994` / `a0756cc9` 分别记录双线约定。独立 FastAPI 分支和 Java 线内的 Python 推理服务是两个不同的部署面，ML 共享资产按主题人工搬运。见 [双线约定](../backend-split.md)。 |
| 2026-11-05 至 11-10，患者工作流打底 | [#14](https://github.com/yuwen773/iris-ocular/pull/14) 的 v3 设计候选在 GitHub 为 Closed。[#25](https://github.com/yuwen773/iris-ocular/pull/25) 的持久患者任务先合入架构分支，`04e5f480` 已是当前 HEAD 祖先。受控资料、四 Agent 草稿 `2d42fd56`、医生复核 #33、分层解释 #34、保存授权 #35、追问 #37、消融 #39 和验收台账 #40 逐段进入集成历史。旧设计候选的状态和各功能的实际落地需要分别读取。 |
| 2026-11-10，产品 Web 迁入 | React 以 subtree `5dbef3cb` 纳入，CI 移至根工作流。[#41](https://github.com/yuwen773/iris-ocular/pull/41) 正式弃用 Vue，同时保留可运行用于回溯，#42 对齐资讯发布生命周期。后续四场景、统一产品外壳及主题令牌在 `ui` 集成，冻结 tag `iris-ui-v2.1-freeze-20261115` 指向 `80f53f7f`。 |
| 2026-11-11 至 11-20，实时协作和发布收敛 | [#68](https://github.com/yuwen773/iris-ocular/pull/68) 本身 Closed，后端经 `d0f6b59e` 进入集成线，前端经 `a970602b` 接入。Roundtable #93 合入 #87 所在分支，[#87](https://github.com/yuwen773/iris-ocular/pull/87) 远端为 Merged 到 `ui`，正文保留旧 Draft 文字；[#117](https://github.com/yuwen773/iris-ocular/pull/117) 汇入临床安全与首屏，随后 [#119](https://github.com/yuwen773/iris-ocular/pull/119) → [#121](https://github.com/yuwen773/iris-ocular/pull/121) 将集成树送入 master。当前代码保留显式开关，临床启用需独立证据。 |
| 2026-11-21 至 11-25，收敛现有边界 | `c3808e4c` 结束冻结。#123 增逐条可核验证据与回答变体。#144、#146、#147、#145/#148 分别收口推理信封、历史写入、COS 对象写入和对话投影。#153 把 Dashboard 待办与 Analytics 统计分开。#160/#159 交付小程序 Bearer 与患者端，#164 交付配置中心发布后端，#166 交付用户反馈与站内通知。 |
| 2026-11-26 至 11-30，资讯成为独立工作流 | [#168](https://github.com/yuwen773/iris-ocular/pull/168) 接入 Python Worker、采集租约、候选、编辑发布和刊物工作台，#169 增调度。#170 引入证据契约及统一模型调用，#172 接冻结回执、人工核验及待审候选，#177 接管理员控制面。Worker 处理外网采集，Java 持有租约、游标、预算、候选、出版状态。 |
| 2026-11-28 至 12-01，换库与验证治理 | [#176](https://github.com/yuwen773/iris-ocular/pull/176) 将 Java 线切为 PostgreSQL 18 + pgvector，保留角色和 schema 隔离，单独建立 PG Flyway 链。#175 先修复门禁可信性，#188 根据改动面触发，[#198](https://github.com/yuwen773/iris-ocular/pull/198) 合并同前提套件并将迁移工具演练改为手动，[#205](https://github.com/yuwen773/iris-ocular/pull/205) 补入小程序、Worker、打包应用冒烟和依赖基线比较。PR #176 记录实际生产切换仍待授权。 |

并行的 `origin/t3/architecture-entropy-reduction@1d8166e9` 在基线上另有七个提交，已有 SHA-256、PG 指引、HTTP 异常归属、默认 Jackson、小程序错误码、排序类型以及资讯完成时间的处理。以下判断针对本审计 HEAD。发起清理前先对账该分支，避免重复实现或覆盖它的整改。

## 应保留的设计及理由

| 设计 | 当前消费与删除影响 |
| --- | --- |
| 同步判读、异步影像任务、普通 Agent 咨询、实时多 Agent 协作 | 四条路径承载不同契约。Web 与小程序即时判读消费同步结果，患者任务持有 COS 对象版本和推理快照，再分别处理草稿、医生复核、解释、患者保存授权；普通对话 SSE 与协作事件有各自的授权和恢复语义。Graph 编排角色，业务层负责租约、幂等、事务与投影。发布迁入证明代码可达，实际开关和临床验收仍要独立核查。见 [多 Agent ADR](multi-agent-adr.md)、[Studio 取舍](studio-reuse-decision.md) 和 [小程序契约](../product/wechat-miniapp/README.md)。 |
| 影像失败补偿、判读缓存与记录分离、模型来源 | `ImageArchive` 归一对象写入失败，调用侧仍区分确知没落库和提交结果未知。任务存储另带版本 ID。算法入口 `algorithm/grpc_server.py:76–124` 校验权重、注册和校准，`p1/` 的实验代码仍有独立测试。模型、预处理、推理策略变化仍会改变缓存或解释语义。见 [影像失败语义](../backend-image-storage-failure-semantics.md)、[#147](https://github.com/yuwen773/iris-ocular/pull/147)、[#144](https://github.com/yuwen773/iris-ocular/pull/144)。 |
| 检索与受控引用的双边界 | 普通 RAG 写文档索引代，检索按 owner、READY 与现行 `indexVersion` 过滤，受控引用另有治理与复验。换为 PG 不会消除部分写入、撤回或权限隔离的要求。见 [DocumentSearchTool](../../src/main/java/com/csust/eyediagnosis/agent/tools/DocumentSearchTool.java#L209)、[DocumentProcessingService](../../src/main/java/com/csust/eyediagnosis/service/impl/DocumentProcessingService.java#L285)、[VectorStoreConfig](../../src/main/java/com/csust/eyediagnosis/agent/config/VectorStoreConfig.java#L41)。 |
| Web Cookie 与小程序 Bearer，服务端的认证与同源规则 | 微信运行环境的请求限制是 #160 的前提。小程序 Bearer、微信绑定、路径级授权变化，以及 Web 同源与配置中心 CSRF 都有活入口。共享令牌源来自 Web，微信样式生成物经 CI 校验。见 [#160](https://github.com/yuwen773/iris-ocular/pull/160)、[#159](https://github.com/yuwen773/iris-ocular/pull/159)、[#164](https://github.com/yuwen773/iris-ocular/pull/164)。 |
| 内容与运营的状态所有权 | 资讯机器凭证与租约约束 Worker，游标受完整提交约束；精选预算、回执、证据撤回和人工出版各有状态。配置中心由审批、幂等与活跃指针仲裁。站内通知为提交后旁路，用户反馈与通知各有产品职责。见 [Worker v1 协议](../../contracts/news/README.md)、[#172](https://github.com/yuwen773/iris-ocular/pull/172)、[#164](https://github.com/yuwen773/iris-ocular/pull/164)、[#166](https://github.com/yuwen773/iris-ocular/pull/166)。 |
| PG 事务适配及 CI 证据 | `InsertRaceGuard` 的保存点保障 PostgreSQL 撞唯一键后仍可在事务里回读。`db-suites` 集合同一批套件与跳过契约。`changes` 只在能确定无关时跳过，产物绑定提交与运行。运行器数量缩减之后仍需按断言逐条核对覆盖。见 [InsertRaceGuard](../../src/main/java/com/csust/eyediagnosis/common/InsertRaceGuard.java#L16)、[#188](https://github.com/yuwen773/iris-ocular/pull/188)、[#198](https://github.com/yuwen773/iris-ocular/pull/198)、[#205](https://github.com/yuwen773/iris-ocular/pull/205)。 |

## 清理候选

### 可以先移除的仓内零调用代码

| 候选 | 可核查证据和验收 |
| --- | --- |
| Web 的 `ShareBar.tsx`、`SmallMultipleTrend.tsx`、`WeekBars.tsx` | `ce9c8c66` 引入早期图表，#143 更新视觉，`5dc2eac5` 删除 Dashboard / Analytics 最后的 import 和 JSX。HEAD 中各符号仅剩声明和历史说明，改版后的数据分析使用 `AnalyticsCharts`，运营总览仍使用 `TrendAreaChart` 和 `RankedBars`。删除三文件，跑 Web 类型、测试、Lint、生产构建。保留历史截图与报告。见 [#153](https://github.com/yuwen773/iris-ocular/pull/153)、[现行数据分析页](../../web/src/pages/admin/AdminDataAnalysisPage.tsx#L19)。 |
| Web 的 `lib/color.ts`、`analyticsDomain.ts` 的 `reviewStatusLabel` | 颜色工具从 subtree 带入。全仓跟踪文件中，`parseColor255` 仅有声明，`parseColor` 在该模块只有内部调用。ElectricBorder 和令牌对比测试使用同名的本地实现。另一个候选 `reviewStatusLabel` 随 #153 引入，HEAD 仅有声明。与上述 Web 清理一起验证。见 [颜色工具](../../web/src/lib/color.ts#L33)、[统计投影工具](../../web/src/lib/analyticsDomain.ts#L109)。 |
| 小程序 `SeverityTag`、`AiBadge`、`ensurePrivacyAuthorized` | #159 带入脚手架。页面只导入 `OutcomeTag`，实际隐私流程由 `getPrivacyStatus → PrivacyDialog → requirePrivacyAuthorize` 处理。可删未接线的三个导出及随之失去用途的 import。保留标签、实际 AI 标识、平台授权和拒绝路径。验收用小程序 typecheck、测试及微信构建。见 [标签组件](../../miniapp/src/components/Tags.tsx#L7)、[结果页](../../miniapp/src/pages/diagnosis/result.tsx#L5)、[授权入口](../../miniapp/src/pages/diagnosis/index.tsx#L95)。 |

### 原问题在当前主线消失，需连同引用收口

| 候选 | 退役范围与完成条件 |
| --- | --- |
| `scripts/verify.sh` 的旧 MySQL 编排 | 原本承担 MySQL/Redis 全量与多遍门禁。#176 后在仓内检测到 `db/postgresql` 就退出 3，本次实跑已确认。后续命令仍点名删除的 MySQL 测试；CI 的 `test-docker-image-pins.sh` 仍检查其 harness、标签和 teardown 字符串，`test_check_ci_integrity.py`、CODEOWNERS 和指引也引用它。可先缩为提示迁移的入口或删旧命令并同步导航，用实际 PG 脚本承接仍适用的资源纪律断言，检查 CI 自测、镜像 pin 和 PG 套件。旧 MySQL 版本随原提交归档。见 [旧入口](../../scripts/verify.sh#L45)、[CI pin 检查](../../scripts/tests/test-docker-image-pins.sh#L30)。 |
| `verify-fast.sh --db` 与失真的入口文档 | #120 为定向集成做临时 MySQL 环境，#154 为其补资源回收。HEAD 的 L3 已转发 PG，`--db` 仍起 MySQL，帮助和结束提示却把它作为集成入口。README 指到 MySQL 全量和 V29，AGENTS 指到退役命令，CLAUDE 的 RAG 和部分迁移导航仍残留 Chroma / MySQL 表述。需要同时统一命令、报告语义与 PG 影响面，并复用并行分支的已完成部分。可保留当前可用的静态或无库定向档。见 [快速入口](../../scripts/verify-fast.sh#L317)、[实际 PG 配置](../../src/main/resources/application.yml#L35)、[验证分级](../testing/verification-levels.md)。 |
| 冻结和已完成的一次性工具 | 2.1 冻结的继续执行前提已消失，`c3808e4c` 已收口规则。一次性 GitHub 门面脚本 `4abffca4`、注释占位 `a0c9ebc5`、三组死配置 `59a1ff5f`、Caffeine `d08c97bd` 已实际删除。#128 已做一批零引用清理及 MCP 缓存失效修复。旧审计目录中的截图和历史理由仍能解释过去决策。见 [11 月 17 日快照](codebase-archaeology-2026-11-17.md)、[#128](https://github.com/yuwen773/iris-ocular/pull/128)。 |

### 有实际消费或缺少退出证据

| 目标 | 退出条件 |
| --- | --- |
| `frontend/`，146 个文件，约 1.13 MiB | #41 有意保留回溯。#198 移出必需项，HEAD 的 `verify.yml` 仍有 Vue job，分类器和锁文件仍接线。Vue 也仍请求旧复诊相关 API。确认部署和外部消费者已退役后，在 Java 线同步移除目录、旧 job 和分类入口，并明确旧 API 的单独退出条件。Python 线有自己的不同副本与 CI，以其分支为单位决定。 |
| MySQL 旧 Flyway 历史、callback、旧浏览器夹具 | 当前 Flyway 用 `db/postgresql`，历史 V1–V47 中有 42 个文件。`CollaborationBrowserServer` 仍被手动脚本以及 `CollaborationRunTest` 引用，患者授权、随访测试也仍有旧迁移路径。`ProductAcceptanceServer` 和 `IrisRollbackDataProbe` 属历史实验与回滚证据，#205 九条真实 JAR 冒烟的切面不同。逐个核对并迁移仍需的回归，再归档仅供旧 SHA 重放的夹具；生产导出和回滚核验完成后再决定旧迁移树的打包归属。见 [协作 E2E](../../web/e2e/README.md#L123)、[迁移报告](postgresql-pgvector-migration-report-2026-11-28.md#L392)。 |
| Chroma profile 和导入脚本 | 正常 RAG 使用 `PgVectorStore`，Chroma profile 和手动 `vector-drill.yml` 证明迁移工具仍可用。合成向量已演练，生产真实导入和切换记录仍有缺口。完成源资产盘点、真实导入核对和回滚窗口关闭后，再同步退役 profile、镜像检查与手动工作流。看护或释放本地持久卷是另外的操作。见 [手动演练](../../.github/workflows/vector-drill.yml#L3)、[#176](https://github.com/yuwen773/iris-ocular/pull/176)、[#198](https://github.com/yuwen773/iris-ocular/pull/198)。 |
| PG 的 MySQL 方言 shim | `V2`、`V5`、`V6` 处于活动 PG 迁移序列。配置指针的 `<=>`、管理统计的 `DATE_FORMAT` 和资讯账本的 `UTC_TIMESTAMP` 仍在执行。若要收口，先迁移活 SQL，验证首次发布的 NULL CAS、跨时区日界与租约比较，再用新迁移退役 shim 并验证空库、升级和回滚。见 [ConfigActivePointerMapper](../../src/main/java/com/csust/eyediagnosis/mapper/ConfigActivePointerMapper.java#L25)、[AdminStatsMapper](../../src/main/java/com/csust/eyediagnosis/mapper/AdminStatsMapper.java#L88)。 |
| MD5、会话消息、旧资讯格式、旧推理信封 | BCrypt 登录会升级旧 MD5，先用汇总数量确认存量账户及恢复快照都已处理。`MessagePart.TOOL_CONFIRM` 仍写 `mcp-confirm`，它与实时 `tool-confirm` 共同被消费，需逐个确认实时别名、数据库词表和历史回放。管理员人工 `DRAFT → PUBLISHED` 仍是 API 契约，与精选候选的发布门禁并存。`legacyHtml`、空 `draftTemplateVersion` 和 payload-only 快照还有保真行为。分别以数据形态盘点、客户端版本和兼容用例决定退出。见 [MessagePart](../../src/main/java/com/csust/eyediagnosis/agent/service/MessagePart.java#L15)、[NewsLifecycleService](../../src/main/java/com/csust/eyediagnosis/service/NewsLifecycleService.java#L821)、[#144](https://github.com/yuwen773/iris-ocular/pull/144)、[#172](https://github.com/yuwen773/iris-ocular/pull/172)。 |
| 文档证据、默认关闭能力和脚手架契约 | #152 已裁剪截图并保留清单，HEAD 的 docs 约 52.34 MiB，历史 PR 与回放记录还使用这些路径。配置中心 Web 侧若干客户端方法当前无页面调用，但 #164 是后端先交付；`shadcn` CLI 和 `components.json` 仍由 Web 设计指引明确保留给生成场景。退役前需先确认产品计划和工具用途。 |

## 验证边界

本次执行 Git 历史、PR 正文与状态、引用和配置检查。Python 门禁自测 107 项通过，退役 `verify.sh` 返回退出码 3。镜像与资源静态门禁在当前 Windows 检出报告 25 通过、2 失败，失败为 Compose 两项镜像检测。`docker-compose.yml` 在 Git 对象中是 LF，工作树是 CRLF，脚本的 awk 段头匹配依赖精确行尾。用原始 Git LF 文件在临时目录以 Git Bash 复验，27 项通过。

删除候选基于当前仓内可达性。本次只生成审计报告，未执行删除、PG 全量、产品端到端、真实数据迁移或生产调用。PR 中的演练和部署授权结论均保留当时的证据口径。
