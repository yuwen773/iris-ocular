# Iris 资讯引擎验收手册

执行者为 Claude Code。按顺序完成本地回归、真实采集、自动调度、编辑发布与撤回。真实 DashScope 精选是可选项。每项保存可复核的证据，分别给出 `PASS`、`FAIL`、`BLOCKED` 或 `NOT_RUN`。

## 0. 确认运行环境

- 从当前 eye-diagnosis 工作树执行。先读根目录的 [项目指引](../../../CLAUDE.md)，记录 `git rev-parse HEAD`、工作树状态、验收时间和前后端地址。本机启动时工作台为 [资讯引擎工作台](http://127.0.0.1:5173/admin/news-workbench)，Vite 代理到 `127.0.0.1:8081`。先核对当前进程、端口和运行版本。Windows 命令使用 `pwsh.exe -NoLogo -NoProfile`，项目脚本在 Git Bash 中执行。
- 使用回环地址、独立 PostgreSQL 18 + pgvector 与 Redis。运行库确认执行 PostgreSQL Flyway 线。已有实例可直接使用其本地管理员会话，或在同一个隔离环境准备临时管理员。公开页面用匿名浏览器会话验证。
- 当前工作树先前启动时通过 Java 命令行显式关闭了采集、调度和精选。需要开启某一项时，按阶段调整这套本地实例的启动参数或外部配置，并核对接口返回的有效值。命令行的 `false` 会覆盖配置文件里的 `true`。
- 验收输入只用合成资料或许可已核实的公开研究资料。日志、截图、报告和配置样例只记录可脱敏的字段，凭据由本机进程环境注入。保留发起本轮验收前的服务和开关状态，供结束时恢复。
- 从已登录工作台读取 [总览、信源、任务和回执接口](../../../src/main/java/com/csust/eyediagnosis/newsworkbench/NewsWorkbenchController.java)及[调度接口](../../../src/main/java/com/csust/eyediagnosis/newsworkbench/NewsCollectionScheduleController.java)。读取成功以 HTTP 响应及业务响应 `code=0` 为准。记录三个开关、任务总数与完成数、Worker 最近轮询与领取、模型回执总数与成功数。

## 1. 跑本地工程回归

1. 用本机指引指定的 JDK 21。在 Git Bash 按项目约定设置 MSYS 格式的 `JAVA_HOME` 和 `PATH`，从仓库根目录运行 `bash scripts/verify-pg.sh --full`。脚本会创建独立测试资源。以退出码、脚本结论和 Surefire 报告共同判定。
2. 从仓库根目录运行以下 Worker 测试。若锁定依赖尚未进入缓存，按 [Worker README](../../../news-worker/README.md) 同步依赖后重跑。

   ```powershell
   uv run --offline --locked --project news-worker pytest -q news-worker/tests
   ```

3. 从 `web/` 运行下面的浏览器用例，记录 [工作台夹具](../../../web/e2e/news-workbench.spec.ts) 验证到的页面行为。另用当前本地实例确认匿名访问的管理员入口，以及管理员登录后可见的工作台和非模拟读取接口。

   ```powershell
   $env:E2E_BASE_URL = 'http://127.0.0.1:5173'
   npm.cmd run test:e2e -- e2e/news-workbench.spec.ts
   ```

4. 确认 `NewsIngestionPostgresTest`、`NewsCollectionSchedulePostgresTest`、`NewsCurationRuntimePostgresTest`、`NewsEditorialPublishPostgresTest` 实际执行并通过，使用脚本内的 business 跳测门禁核对。保留租约互斥、整窗提交、失败后游标保持、回执幂等、发布门禁和撤回缓存失效的测试证据。各阶段的历史通过记录仅作参考。

## 2. Europe PMC 单信源手动采集

1. 保持自动调度和在线精选关闭，只启用采集控制面。按 [Worker 配置契约](../../../news-worker/README.md) 给专用 Worker 配置机器凭据，`allowed-sources` 只给 `europe-pmc`。控制面用受控 HTTPS。若在同一宿主机上做回环联调，仅向裸回环地址开放，Worker 直连 Java 的 `http://127.0.0.1:8081` origin，设置 `allowed-remote-addresses: [127.0.0.1]`。Java 和 Worker 共用这组联调凭据。需要纯回环 HTTP 时，仅在这套本地配置设置 `require-https: false` 和 `plaintext-allowed: true`。
2. 在「信源与游标」的信源卡片登记 Europe PMC 的配置版本、窄查询和 UTC 初始游标。本地空库可能没有信源卡片，此时使用已登录管理员的同源会话请求 `POST /api/admin/news-workbench/sources/europe-pmc/configs`，请求体包含 `sourceConfigVersion`（首次用 `1`）、`query` 和 `initialCursor`（UTC 日期 `YYYY-MM-DD`）。返回 `code=0` 后刷新页面，确认信源和游标出现。在「采集任务」用「手动入队窗口」投递一个 `MANUAL` 任务。令窗口起始日等于初始游标，日期范围取一天 `[startOn, endBefore)`。选择预期有记录的小窗口，记录完整查询和日期，便于复跑。
3. 设置 `IRIS_NEWS_CONTROL_URL` 和 `IRIS_NEWS_WORKER_KEY`，从 `news-worker/` 跑一次 Worker。

   ```powershell
   uv run --locked iris-news-worker run-once --concurrency 1 --seconds 55
   ```

4. 将任务 ID、最近轮询与领取、尝试次数、退出码、Worker JSON 回执、完成时间、提交条数和前后游标串起来。**通过条件**为实际领取并完成、预期非空的资料修订在整窗完成后可见、连续窗口游标推进到排他上界。退出码 0 也可能是空闲，必须核对任务和落库。用相同条件复核重复运行，确认无重复修订。故障、重试和整窗原子性也要引用第 1 节对应的集成用例。
5. 若源站不可达或网络策略拒绝请求，保留失败码、游标和环境证据，将真实采集标记为 `BLOCKED`，继续可独立执行的编辑发布验证。

## 3. 自动调度与编辑发布

### 自动调度

- 按 [调度配置](wp-08a-scheduling.md) 开启全局调度和同一信源的策略。配置版本须与工作台登记值一致，游标须早于当前安全上界。首轮用一天窗口，选择仍有待采日期的边界。由 Java 生成 `AUTO` 任务，再由 Worker 单次领取并完成。
- 记录 `AUTO` 任务 ID、`AUTO_ENQUEUE` 审计、调度状态、积压、完成窗口、游标和 Worker 领取时间。**通过条件**为同一配置版本和窗口只产生一个任务，同一任务完成后游标才推进。失败窗口保持阻塞，管理员重试复用原任务 ID。多实例重复调度与失败恢复可用第 1 节报告补充。
- 如果实际数据满足非空窗口和现有断言的前置条件，可以从 `web/` 跑 [自动调度浏览器专项](../../../web/e2e/news-schedule-live.spec.ts)。把 `IRIS_SCHEDULE_LIVE_E2E=1`、`IRIS_SCHEDULE_LIVE_E2E_SOURCE`、`IRIS_LIVE_E2E_ACCOUNT` 和 `IRIS_LIVE_E2E_PASSWORD` 注入测试进程，同时设置 `E2E_BASE_URL` 指向回环前端，再运行 `npm.cmd run test:e2e -- e2e/news-schedule-live.spec.ts`。当前运行栈使用 PostgreSQL，验收记录按实际数据库填写。

### 编辑发布与撤回

- 优先用 [运行时 PostgreSQL 专项](../../../src/test/java/com/csust/eyediagnosis/newsworkbench/NewsCurationRuntimePostgresTest.java) 的受控模型输出验证候选到公开读取的后端链路。若工作台已有一条具备真实证据绑定的验收候选，登录后从「精选候选」查看证据，建稿并提交待审核，由复核者核对来源、许可、适用范围和结论后发布。第 4 节的成功回执也可作为本项输入。
- 在独立匿名会话检查资讯列表和详情，在管理员侧核对刊物预览、发布修订和审计。下架后重查匿名列表、详情和缓存读路径，并核对历史修订留存。**通过条件**为待审稿不可公开，发布后按证据快照可追溯，撤回后不再公开。
- [浏览器发布专项](../../../web/e2e/news-engine-live.spec.ts) 会实际修改指定的本地验收候选。以 `IRIS_LIVE_E2E=1` 启用，注入采编账号 `IRIS_LIVE_E2E_ACCOUNT` / `IRIS_LIVE_E2E_PASSWORD`、独立审发账号 `IRIS_LIVE_E2E_REVIEWER_ACCOUNT` / `IRIS_LIVE_E2E_REVIEWER_PASSWORD`（审发人须有发布和撤回资格）、首屏候选表中唯一且与建议标题完全一致的 `IRIS_LIVE_E2E_TITLE` 和刊物日期 `IRIS_LIVE_E2E_DATE`，同时设置 `E2E_BASE_URL` 指向回环前端，再从 `web/` 运行 `npm.cmd run test:e2e -- e2e/news-engine-live.spec.ts`。缺合格候选时保留后端证据，浏览器发布项记 `NOT_RUN`。独立记录参与复核的人数。

## 4. 可选的 DashScope 真实精选

Windows 用户环境中有 `DASHSCOPE_API_KEY`。仓库的资讯适配器通过 `System.getenv` 读取模型 profile 的 `secret-ref`，因此 Java 需要在启动时继承此变量。若 Claude Code 已启动且当前进程缺该变量，可在单独的 PowerShell 7 启动进程中读取 Windows 用户环境，然后在同一进程启动验收用 Java。完成启动后结束该 PowerShell 进程。

```powershell
if ([string]::IsNullOrWhiteSpace($env:DASHSCOPE_API_KEY)) {
    $env:DASHSCOPE_API_KEY = [Environment]::GetEnvironmentVariable('DASHSCOPE_API_KEY', 'User')
}
if ([string]::IsNullOrWhiteSpace($env:DASHSCOPE_API_KEY)) {
    throw 'DASHSCOPE_API_KEY unavailable in this launch process'
}
```

1. 在实际调用前核对当前账户、地域、具体模型版本、JSON 输出能力、标准费率、免费额度及「用完即停」。旧方案的模型和额度是历史快照。若无法确认本轮可在现有授权内调用，记录 `BLOCKED` 并完成第 1–3 节。API Key 可用只证明凭据已配置。
2. 按 [模型 profile 契约](wp-08b-model-curation.md) 配置一个经核实的百炼 profile，在外部配置指定 `run-profile-key`，令 `secret-ref: DASHSCOPE_API_KEY`。显式设置 `daily-max-calls` 与 `lifetime-max-calls` 均为 `1`，配置输入、输出 token 上限，并用对应的 `daily-max-tokens`、`lifetime-max-tokens`、`daily-max-cost-micros` 和 `lifetime-max-cost-micros` 覆盖一次预扣且限制总用量。费率按当前标准价填写。按第 0 节调整启动参数，确认总览中的 `curationEnabled=true` 后再发起验收。
3. 在工作台「AI 精选」选当前资料修订，按 [证据核验要求](wp-08b2-production-loop.md) 登记实际核验所得的许可、证据范围、同行评审等信息。记录资料修订 ID、路由和门禁，一次触发 P05。不要发送额外模型探针、切换模型或重发。出现额度耗尽、鉴权拒绝、无法确认账单或 `OUTCOME_UNKNOWN` 时停止真实调用，保留回执并按现有对账流程处理。
4. **通过条件**为恰好一次真实请求收到 `SUCCEEDED` 回执，结构化输出通过契约，人工核对摘要及关键主张与原始证据一致。记录 `callId`、模型和版本、token、耗时、标准费率费用及供应商实付。仍无账单时将对账项列为 `BLOCKED`，保留已验证的调用和输出证据。
5. 将成功回执显式转为 `CURATED_NEEDS_REVIEW`，再按第 3 节的人工审核流程处理。结束后恢复精选关闭，复核开关和回执计数。预算耗尽、鉴权熔断与结果未知的负例使用本地夹具和 PostgreSQL 专项复验。

## 5. 正式上线前的验收与交付

- 目标环境按计划启用的信源逐个实采。验证生产反代下的 Worker 鉴权、定时触发、超时退出与恢复、限速和资源峰值。部署多台 Worker 时补测跨主机重叠领取。PubMed 与 ClinicalTrials.gov 曾在灰度环境遇到 TLS 阻断，须在目标网络复测。
- 在目标主机使用相同负载、预热和样本，对照关闭采集与采集运行时的 Java 公读和眼底推理 P95、错误率及 Worker 资源。旧本机公读 P95 增幅为 12.59%，高于 10% 的设计目标。保留本轮对照记录及门槛判定。另做双人复核、真实撤回和恢复开关演练。 [目标环境清单](wp-07-canary.md#目标环境的剩余验收)
- 恢复本轮改动的临时开关与配置。只停止本轮创建且无需交接的进程或容器，保留用户仍在使用的本地工作台和证据。复查工作树状态，报告实际保留的服务、端口和临时数据。
- 按下表逐项交付。阶段编号和证据路径须能让下一位验收者重放或复核。结论分别写明本地工程验收、真实信源、真实模型、目标环境生产放行的状态。

| 阶段与范围 | 结果 | 证据 | 未通过或未执行的原因 |
| --- | --- | --- | --- |
| 本地回归与工作台 |  | 提交 SHA、命令、退出码、通过／失败／跳过数 |  |
| 单源实采与 Worker |  | 信源版本、查询、UTC 窗口、任务 ID、领取与完成、条数、游标 |  |
| 自动调度 |  | 自动任务 ID、入队审计、领取及完成时间、前后游标 |  |
| 发布与撤回 |  | 候选和资讯 ID、审核、公开读取、撤回及缓存证据 |  |
| 真实 DashScope（可选） |  | 模型版本、回执、token、耗时、费用、账单和人工复核 |  |
| 目标环境放行 |  | 逐源实采、性能对照、双人复核、撤回与恢复 |  |
