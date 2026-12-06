# 资讯引擎验收报告（2026-12-02 ～ 2026-12-03）

执行者：Claude Code。验收手册：[claude-code-acceptance-runbook.md](claude-code-acceptance-runbook.md)。

- 工作树：`C:\Users\yuwen\.codex\worktrees\8e44\eye-diagnosis`，`HEAD = b16f2145`（分离 HEAD）。
- 环境：Windows 11 + Git Bash + JDK 21（`C:\Users\yuwen\.jdks\corretto-21.0.7`）；隔离 PostgreSQL 18 + pgvector（`iris-8e44-postgres`，宿主机 `61176`）与 Redis 7（`iris-8e44-redis`，宿主机 `61183`）；后端 `127.0.0.1:8081`（context path `/api`），Vite 工作台 `127.0.0.1:5173`。
- 证据目录（仓库外，逐项可复核）：`D:\Dev\acceptance\news-engine-20261202\`。
- 约束：只用合成资料与许可已核实的公开研究资料（Europe PMC `MED:39933878`，CC-BY）；日志与证据应使用脱敏字段。复核发现原证据目录留有带会话值的 `admin.cookies`，当前有效性未核实。

## 交付表

| 阶段与范围 | 结果 | 证据 | 未通过或未执行的原因 |
| --- | --- | --- | --- |
| 本地回归与工作台 | PASS | `s1-verify-pg-full.log`：`bash scripts/verify-pg.sh --full` → `Tests run: 1434, Failures: 0, Errors: 0, Skipped: 290`，`BUILD SUCCESS`；四个强制 PG 专项均实际执行（`NewsIngestionPostgresTest` 13、`NewsCollectionSchedulePostgresTest` 6、`NewsCurationRuntimePostgresTest` 13、`NewsEditorialPublishPostgresTest` 8）；`s1c-worker-pytest.log`：`uv run --offline --locked --project news-worker pytest -q news-worker/tests` → `35 passed`；`s1b-e2e-workbench.log`：`e2e/news-workbench.spec.ts` → `5 passed`；`s1b-jar-build.log` | — |
| 单源实采与 Worker | PASS | 信源版本 3（`TITLE:"uveitis"`，UTC 游标 `2025-10-06`）；任务 `manual-europe-pmc-2025-10-06-2025-10-07-b20f05ff`，窗口 `[2025-10-06, 2025-10-07)`，尝试 2 次后 `COMPLETED`，提交 1 批 1 条，游标推进到 `2025-10-07`；故障重试任务 `manual-…-5cde1e95` 4 次尝试后完成 9 条（`s2-*`）；库内可见资料修订 18 条、无重复修订；`s2-worker-run3.json`（11.8 s `COMPLETED`）、`s2-worker-run4-idle.json`（0.09 s `IDLE`） | — |
| 自动调度 | PASS | `s3-schedule-status-1.json`、`s3-schedule-status-2.json`；`s3-auto-task-events.json`：`AUTO_ENQUEUE` 任务 `auto-europe-pmc-3-2025-10-07-2025-10-08`，窗口 `[2025-10-07, 2025-10-08)`，1 次尝试 `COMPLETED`，1 批 9 条，游标推进到 `2025-10-08` | — |
| 发布与撤回 | PASS | `s3e2-*.json`：建稿 `#1` → 待审核 → 发布（修订 2，审核意见）→ 匿名列表/详情可见 → 刊物预览 1 篇 → 下架（修订 3，原因）→ 匿名 404 / 列表 0 条 / 缓存读路径 0 条；缓存纪元 3 → 4；审计 3 行留存；复核人数 1（单操作员，**非**四眼复核） | — |
| 真实 DashScope（可选） | FAIL（实付对账 BLOCKED） | 应用账本含 `FAILED_CHARGED` 和 `SUCCEEDED` 各一次，标准费率合计 97,570 micros。证据另有三份直连探针响应，其中一份含 token 用量。 | 全轮超出一次调用上限，且执行了额外探针。成功回执使用 v2，v3 真实调用为 NOT_RUN。供应商实付未核对。 |
| 目标环境放行 | NOT_RUN | — | 本轮只做本机验收栈；目标主机的反代、跨主机重叠领取、性能对照与双人复核不在本轮范围 |

## 验收之后的审查与修复（2026-12-03）

验收完成后按 `/goal` 的要求做了一次审查：三名并行审查代理分别看「精选与模型调用链路」「发布门禁与权限」「管理端工作台前端」，共 26 条候选发现。逐条用代码、数据库和浏览器复现核对后，按「会造成错误状态、错误读数或死路 UI」筛出 16 条修复；被实测否定的假设（例如「刊物预览按 UTC 分日」）没有改代码，只补了防回归的注释与用例。

### 修复清单

| # | 问题 | 修复 | 位置 |
| --- | --- | --- | --- |
| 1 | 列表页与编辑页的「发布资讯」对精选资讯是一条死路：后端要求 `CURATED_NEEDS_REVIEW` 候选「从待审核流转且当场写审核意见」，行菜单却直接发请求 | 精选候选的发布改走带审核意见输入框的确认弹层；绑定候选的草稿不再提供「发布」，只留「提交审核」 | `web/src/pages/admin/AdminNewsPage.tsx`、`web/src/pages/admin/AdminNewsEditPage.tsx`、`web/src/lib/adminDomain.ts` |
| 2 | 工作台弹层里的写操作失败时，回执画在遮罩后面的页面体上（模态内不可见，读屏也读不到） | `Modal` / `Drawer` 增加 `error` 槽；错误节点只画一处，避免同一个 `role="alert"` 播报两遍 | `web/src/components/admin/{Modal,Drawer}.tsx`、`AdminNewsWorkbenchPage.tsx`、`web/src/styles/admin.css` |
| 3 | 真实调用拿到了全英文正文（§4），中文站点不能靠提示词自觉 | 提示词 v3 写明简体中文与响应字符上限；服务端按「汉字占字母三分之一以上」逐段判语言 | `src/main/resources/news/curation/wp08b-v3.json`、`NewsModelProtocol.java` |
| 4 | 语言判据最初写成「总数 ≥ 200 汉字」，把一段简短而合格的中文输出整条拒掉并照样计费 | 改为比例判据；长度留给提示词与人工审核，不进硬门禁 | `NewsModelProtocol.java` |
| 5 | 全量回归在夜里 00:00–08:00 必红：调度用例用 `CURRENT_DATE`（+08）播种，调度器按 `UTC_DATE()` 排窗 | 用例改用 `UTC_DATE() - 5`，与调度器同一日历 | `NewsCollectionSchedulePostgresTest.java` |
| 6 | 试验阶段数组按顺序比，登记原序与内部排序不同就判违约 | 按集合比，同时拒绝真正的阶段增删 | `NewsModelProtocol.java` |
| 7 | DashScope 连接失败被记成「结果未知」而不是确定性失败，白占一次终身预算并触发人工对账 | 连接类异常在原因链里识别为 `MODEL_CONNECT_FAILED` 确定性失败 | `NewsOpenAiCompatibleModelClient.java` |
| 8 | 提示词注入词表漏掉中文与常见英文变体 | 补「忽略上述指令 / 系统提示 / 跳过审核 / 立即发布 / ignore prior / publish now」等 | `NewsEvidenceVerifier.java` |
| 9 | 公开列表的分页参数没有上下限，匿名调用可以一次拉全表（每行一次作者查询） | `current ≥ 1`、`pageSize ≤ 100`，且在拼缓存键之前收口 | `NewsController.java` |
| 10 | 资讯标题/摘要/分类/来源/意见没有列宽校验，超长文本到库层才炸 | 写入前按列宽校验并回 `PARAMS_ERROR` | `NewsLifecycleService.java` |
| 11 | 刊物预览的日期窗口靠 JDBC 会话时区隐式成立 | 显式 `ZoneId.systemDefault()` 换算成瞬时点（实测会话时区为 `Asia/Shanghai`，行为未变） | `NewsIssueService.java` |
| 12 | 总览没取到时也宣称「在线精选已关闭」 | 只在确实读到 `curationEnabled=false` 时才这么说 | `AdminNewsWorkbenchPage.tsx` |
| 13 | 「未知回执 N」是累计值，却和「今日调用 x/y」并排，会被读成今天发生的 | 改称「累计未知回执」，并写明「今日调用」 | 同上 |
| 14 | 回执没有 token 数时显示 `0`；调度卡的「积压 / 失败 / 退避」用斜杠并列三个不同量级 | token 缺失显示 `—`；积压写成「N 个窗口（其中失败 A、退避重试 B）」 | 同上、`AdminNewsCollectionSchedule.tsx` |
| 15 | 批量操作部分失败后勾选仍停在全部行，诱导重复提交 | 勾选收窄到 `failedIds` | `AdminNewsPage.tsx` |
| 16 | 筛选后空表说「暂无记录」，仿佛系统里真的没有；工作台与编辑页的 tab 挂了 ARIA tab 语义却没有 tabpanel 和方向键 | 筛选空态给「清空筛选」；切换按钮改 `role="group"` + `aria-pressed` | 同上前端文件 |

### 验证

- 前端：`tsc -b` 0 错；`eslint` 0 错；`vitest run` → `121 passed` 文件 / `1274 passed` 用例（新增 `AdminNewsPage.test.tsx` 4 例覆盖发布弹层与候选草稿收窄、`adminDomain.test.ts` 3 例覆盖行级状态收窄）。
- 浏览器：`e2e/news-workbench.spec.ts` → `5 passed`（`E2E_BASE_URL=http://127.0.0.1:5173`，mock 后端）。
- 后端：`bash scripts/verify-pg.sh --full` → 见 `s1-verify-pg-full-rerun.log`（`Tests run: 1440, Failures: 0, Errors: 0, Skipped: 290`）。
- 第一次全量跑出来的 16 条红（11 failures / 5 errors）是真信号，不是环境抖动：语言门禁过严（第 4 条）与调度用例时区口径（第 5 条）。两者修完后全量转绿。

### 未修，已登记

- 批量发布对「候选草稿」仍逐条失败：后端如实回执「成功 x / 失败 y」，界面不隐藏失败，但也不会在批量入口提前收窄（选中集合可能含不在当前页的行，前端无从判断）。
- `NotificationsPage`、`KnowledgeWorkspace`、`ResourcePanel` 仍是 `role="tab"` 的单向实现（本轮只改了资讯引擎范围内被抓到的两处）。
- 契约违约的模型输出在回执里落 `output=null`，人工事后看不到被判违约的原文；要看就得另存一份原文，属于回执表结构变更，留待评审。

### 收尾与恢复

- 审查修复后重新打包 `target/eye-diagnosis-1.1.0.jar`（仅含 `wp08b-v3.json`，旧版目录已从产物剔除），按恢复清单以三开关全 `false` 重新拉起；`GET /api/admin/news-workbench/scheduling` 与 `/overview` 均 `code=0`，读回 `ingestionEnabled=false`、`scheduleEnabled=false`、`curationEnabled=false`（证据 `s5-restore-scheduling.json`、`s5-restore-overview.json`）。
- 隔离 PostgreSQL（`iris-8e44-postgres`，宿主机 `61176`）与 Redis（`iris-8e44-redis`，宿主机 `61183`）保留作证据；Vite 工作台（`5173`）保持不变；`hosts` 未改；`DASHSCOPE_API_KEY` 只从进程环境注入，未落盘。
- 恢复过程中的一次失败与处置见 `restore-notes.md`（重复键导致启动失败，已改启动脚本）。复核时两套隔离库里的临时验收管理员仍启用，凭据与账号收尾记为 FAIL。
- 分页收口在恢复后的新 jar 上实测：匿名 `POST /api/news/list/page/vo` 带 `{"current":-5,"pageSize":100000}` → 响应 `current=1`、`size=100`（证据 `s5-paging-clamp.json`）。

### 独立复核后的修复

- 精选校验遍历主张数组。v1 与 v2 冻结回执继续使用历史结构契约，v3 保留简体中文门禁。原 v2 成功回执已在修复后的校验器中只读复验通过。
- 采集完成和资料可见时间直接写入 PostgreSQL 带时区时间值。上海会话的回归用例核对完成、可见和首次与末次发现时间一致。历史行保留原记录。
- 编辑页按已保存状态提供迁移选项。真实浏览器专项按唯一候选标题选稿，并按回执中的资讯 ID 定位发布与撤回操作。匿名列表等待成功响应，匿名详情核对业务码。
- 后端 PostgreSQL 全量回归 1,441 例，零失败，290 跳过。四个资讯 PG 专项共 41 例，零跳过。验证材料保存在本机 D 盘验收目录的 news-engine-20261203-codex-fix 子目录。
- 真实浏览器发布和 v3 真实模型保持 NOT_RUN。原临时账号与会话文件的清理状态仍待处理。
