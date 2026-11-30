# CI 覆盖映射（G1 基线 2026-11-27，PostgreSQL 端口 2026-11-30）

一页纸回答：**哪个 job 跑什么、靠什么环境、证明什么风险域、什么时候跑**。
数字来自 `scripts/check_surefire_skips.py` 的契约（用例数被门禁钉死）。
**2026-11-30 更新**：#176 把 CI 从 MySQL 8 迁到 PostgreSQL 18 + pgvector，本表按迁移后的
工作流重写；job 名带 `-mysql` 后缀的是**分支保护里的历史门禁标识**，未随数据库改名。

## 1. Java 套件 → job

| 套件 | 用例 | job（必需？） | 环境 | 风险域 |
| --- | --- | --- | --- | --- |
| 全量非隔离单测 + `contextLoads` + 配置中心跨进程用例 | 见 `backend-unit` 契约 | `backend-unit`（是） | PG `iris_ci`（`SPRING_DATASOURCE_URL` / `PG_IT_URL`）、Redis | 全局装配、权限、医疗语义 |
| `Pg*IntegrationTest`（`postgres.*` 包，内联门禁要求 ≥4 个套件） | 内联门禁自检 | `postgres-integration`（是） | PG `iris_it` | PG 集成基座、最小权限角色 |
| 12 个业务集成套件（上传状态、工具审计、判读运行台账、资讯采集/精选/发布/工作台、资讯精选运行时等） | 99 | `postgres-integration`（是） | PG `business_test` | 落库、预算与台账 |
| `CoordinationPostgresTest` | 14 | `postgres-integration`（是） | PG `coordination_poc`（`COORDINATION_POC_URL`，独立最小权限角色） | 协作 PoC 落库 |
| `DiagnosisTaskApiTest` / `DiagnosisTaskRecoveryTest` / `CosDiagnosisTaskStorageTest` | 7 / 10 / 1 | `issue17-mysql`（是） | PG `issue17_test` | 患者任务、恢复 |
| `ControlledReferenceApiTest` | 13 | `issue18-mysql`（是） | PG `issue18_test` | 受控资料、引用授权 |
| `PatientDraftTest` | 41 | `issue19-mysql`（是） | PG `issue19_test` | 患者草稿、权限 |
| `DoctorReviewApiTest` | 38 | `issue20-mysql`（是） | PG `issue20_test` | 医生复核冻结 |
| `PatientExplanationApiTest` | 37 | `issue21-mysql`（是） | PG `issue21_test` | 分层解释、可见性 |
| `PatientAuthorizationApiTest` | 37 | `issue22-mysql`（是） | PG `issue22_test` | 保存授权 |
| `PatientFollowUpApiTest` | 37 | `issue23-mysql`（是） | PG `issue23_test` | 随访 |
| `CollaborationRunTest` | 33 | `collaboration-mysql`（是） | PG `collaboration_test` | 多 Agent 协作 |
| `GraphExecutionTest` / `RealtimeGraphSpikeTest` / `CoordinationPocTest` | 37 / 12 / 4 | `graph-execution-mysql`（是） | PG `graph_execution_test`；失败注入触发器用超级用户权限 | 执行图、进程死亡、租约 |
| Flyway PG 迁移演练（空库 migrate、重跑幂等、漂移拒绝、升级保数据）+ `PostgreSqlRequirementTest` | — | `flyway-postgres`（是） | 空库 `iris_flyway` + 升级库 `iris_flyway_upgrade` | 迁移、schema 契约 |
| Chroma → pgvector 向量迁移演练 | — | `vector-migration-drill`（是） | Chroma `:8000` + PG `iris_vec_drill` | 向量数据迁移 |
| `ProductSchemaTest` / `CollaborationImagesTest` / `ProductProviderLedgerTest` / `AgentSessionAdmissionTest` | 1 / 7 / 5 / 8 | `product-contract`（是） | PG `product_acceptance_test` | 产品验收、准入 |
| 评测脚本（`evaluate_agent_collaboration` / `evaluate_rag_query_expansion`） | — | `issue24-evaluation`（是） | **无 Java、无数据库**；报告由 `issue19/21` 的产物提供 | 脚本化评测（非医疗语义裁决） |

必需上下文共 **22** 个（2026-11-30 把已弃用的 `frontend` 移出必需项；`miniapp` 每个 PR 都跑，
但**不是**必需项——这是已知缺口）。

## 2. 环境门禁套件：实际在哪跑

| 套件 | 门禁 | 需要的真实服务 | 2026-11-30 实际状态 | 归口 |
| --- | --- | --- | --- | --- |
| `CoordinationPostgresTest`（14） | `COORDINATION_POC_URL` | PG + 独立 `poc` 角色 | **在 `postgres-integration` 内执行**，`business` 契约钉住 14 例 | 已覆盖 |
| `ControlCenterMultiProcessTest`（7） | 无 env；`assumeTrue(库名含 ci/test)` | PG `iris_ci`、Redis、能 fork JVM | **在 `backend-unit` 内执行**；G0 报告误记为「从不执行」，已更正 | 已覆盖 |
| `VectorStoreConfigTest`（1） | `RUN_CHROMA_INTEGRATION_TESTS=true` | Chroma + **真实 DashScope embedding 密钥** | CI 从未执行；`application-ci.yml` 的密钥是占位符，联网即失败 | G2/Nightly（需 secret） |
| `RAGEvaluationTest`（2） | `RUN_RAG_EVALUATION_TESTS=true` | 已配置的 provider + 医疗语料 | 同上 | G2/Nightly（需 secret） |
| `ProductSchemaTest` 等 4 套 | — | PG `product_acceptance_test` | `product-contract` | 已覆盖 |

G0 曾经记的「协调套件在每个 CI job 里都被跳过」是 MySQL 时代的缺陷：当时没有任何 job 设置
`COORDINATION_POC_URL`。迁移到 PostgreSQL 后该套件在 `postgres-integration` 真正执行，并被
`business` 契约与一条负例用例钉住——**缺报告或出现跳过即红**。

结论：**没有密钥时，RAG 的两条评估只能停在 Release 验收（所有者提供密钥）或带 secret 的 Nightly**；
不把它们硬塞进 PR 门禁，也不为此新建服务。

## 3. 非 Java 面

| 面 | job（必需？） | 内容 | 说明 |
| --- | --- | --- | --- |
| 文档/契约 | `docs-contract`（是） | 设计文档契约、steering 文档、概率刻度、**CI 完整性**、**产物上传可重跑性**、`scripts/tests/test_check_*.py` | G1 起是全仓唯一的门禁自测入口 |
| 算法 | `python`（是） | `pytest -m "not slow"`、proto 生成、冻结评估 CLI 冒烟 | 不装 torch 之外的额外依赖 |
| 看门狗 | `watchdog`（是） | P1 子进程/watchdog 用例 | 仅 Linux |
| 编译 | `backend-compile`（是） | `mvn clean package -DskipTests` | 早失败 |
| 产品前端 | `web`（是） | 协作线契约校验、typecheck、vitest、build、lint、e2e fixme 预算、gate 自测 | — |
| 弃用前端 | `frontend`（是） | lint、vitest、build（Vue） | 已弃用；G1 只删了重复 lint |
| 小程序 | `miniapp`（**否**） | tokens 生成校验、typecheck、test、build | 每 PR 都跑但不挡合并，是已知缺口 |
| 浏览器 | `web-e2e-system-states`（是） | `Iris System States R2` 一组 | 其余 spec 无 CI 执行，归 Nightly |
| 容器资源 | `docker-lifecycle`（是） | 镜像钉版、生命周期、回收脚本自测 | 保护测试资源 |

## 4. 本地三层与 CI 的对应

- `scripts/verify-fast.sh`（L1/L2）：点名单类或单文件；`--level L3` 在 PG 线下路由到 `verify-pg.sh --full`。
- `scripts/verify-pg.sh --full`（L3）：一次性 `pgvector/pgvector:pg18` + Redis，
  全量 `mvn test` + 4 个 `Pg*` 套件门禁 + `check_surefire_skips.py … business`。
- 退役的 `scripts/verify.sh`（MySQL 编排）现在 fail-fast 指向 `verify-pg.sh`，不再用于本线。
- 因此「本地 L3 绿」与「CI 全绿」是互补关系，不能互相代替；准备合并仍以 CI 为准。

## 5. 改动面 → 跑哪些 job（2026-11-30）

每个 PR 都跑全部 job 是浪费：改一个错别字和改一次迁移同样付出约 33 runner-分钟。
现在 `changes` job 先跑 `scripts/check_ci_scope.py` 算出本次碰了哪些面，其余 job 用 `if:` 收缩。
**默认全跑**，只有明确识别出「没碰这个面」才跳过；未识别的路径一律按全开处理。

| 改动面 | 判定依据（`scripts/check_ci_scope.py`） | 实际会跑的 job |
| --- | --- | --- |
| 只改文档 | `docs/**`、任意 `*.md`，且没有别的面 | `docs-contract`（含分类器自测） |
| `frontend` | `frontend/**` | `frontend` + `docs-contract` |
| `web` | `web/**` | `web`、`web-e2e-system-states`、`miniapp`（令牌由 `web/.../tokens.css` 生成）+ `docs-contract` |
| `miniapp` | `miniapp/**` | `miniapp` + `docs-contract` |
| `algorithm` | `algorithm/**` | `python`、`watchdog` + `docs-contract` |
| `docker` | `scripts/lib/**`、`docker-compose.yml`、`Dockerfile*` | `docker-lifecycle` + `docs-contract` |
| `java` | `src/**`、`pom.xml` | 全部 Java 与 DB job（含 `flyway-postgres`、`vector-migration-drill`）+ `docs-contract` |
| `schema` | `src/main/resources/db/**`、`scripts/postgresql/**`、`scripts/migration/**` | 同 `java`（迁移靠 Java 套件验证，schema 会连带打开 `java`）+ `docs-contract` |
| `ci` | `.github/**`、`scripts/check_*`、`scripts/tests/**`、`scripts/verify*` 等其余 `scripts/` | **全部** 25 个 job |
| 未识别 | 任何没命中规则的路径 | **全部**（fail-safe） |

实测：分类器 job 自身约 6 秒（`changes`），它给整条流水线增加的是这 6 秒，
而不是每个 job 各等一次。

三条设计约束，改这块之前先读：

1. **输出是 `skip_*` 不是 `run_*`**。作业默认运行，只有明确「没碰」才跳过。脚本崩溃、diff 失败、
   master push 都写出空输出 ⇒ 全部照跑。反过来写，一次丢失的输出就会静默关掉一个门禁。
2. **必须用 job 级 `if:`，不能用 workflow 级 `paths:`**。GitHub 把**被跳过**的必需检查算作通过；
   但工作流**根本不运行**时，那个必需检查会永远停在 `Expected`，PR 永远合不了。
3. **`java` 是原子的**：没有按包拆到具体套件。拆包能再省一些，但映射错了就是「该跑的没跑」，
   而这正是分类器最不该犯的错。

实测收益的边界要说清楚：2026-11-30 之前最近 20 个已合并 PR 里，只有 5 个是窄改动
（只碰一个面），其余 15 个本来就该跑大部分 job。所以这套机制的收益集中在
文档 PR、前端 PR 和单独的小程序/算法改动；**跨面改动（含所有门禁改动）的时间和成本基本不变**。

## 6. 维护规则

- 新增 env 门禁套件 → 必须同时进 `check_surefire_skips.py` 的契约（否则 `backend-unit` 的 `scope=all` 会因跳过而红）。
- 新增 job 或改 `-Dtest=` → 同步本表；`docs-contract` 不检查本表，靠评审。
- **新增顶层目录 → 同步 `scripts/check_ci_scope.py` 的 `RULES`**。不同步不会漏门禁（未识别等于全开），
  但会让这个 PR 白跑全套——这是刻意的偏保守。
- **改 `check_ci_scope.py` 或本表 → 会被 `ci-change-approved` 闸门拦到显式打标签**，
  因为它同时是 `.github/**` 与 `scripts/check_*` 敏感路径。
- 数据库换型（MySQL → PostgreSQL 这类）→ 本表与 `docs/testing/verification-levels.md` §7 一起重写，
  旧结论不要跨基线引用。
- 删除任何检查前，先在 `docs/testing/verification-levels.md` 记录它证明了什么、由谁接替。
