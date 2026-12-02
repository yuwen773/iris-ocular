# Iris 架构治理

基线为 `b16f21456883fb51ae29d3a91089eb7b6819db41`（#205）。本文记录基线证据、治理决策和批次状态。工程指引、领域词汇和产品规范分别归 [CLAUDE.md](../../CLAUDE.md)、[GLOSSARY.md](../../GLOSSARY.md) 和 [DESIGN.md](../../DESIGN.md)。

## 系统与依赖

```mermaid
flowchart LR
    Web["web · React"] -->|"REST / SSE · Cookie"| Java["Java · Spring Boot"]
    Mini["miniapp · Taro"] -->|"REST / SSE · Bearer"| Java
    Vue["frontend · 历史 Vue 客户端"] -->|"旧 API 客户端"| Java
    Worker["news-worker · Python"] -->|"租约 / 回执 · News v1"| Java
    Java -->|"Flyway / MyBatis / JDBC · diagnosis"| PG["PostgreSQL 18"]
    Java -->|"向量索引 · rag"| PG
    Java -->|"会话 / 缓存"| Redis
    Java -->|"版本化影像及附件"| COS
    Java -->|"diagnosis.proto · gRPC"| Algorithm["algorithm · Python"]
    Java -->|"对话 / 视觉 / 嵌入"| Models["模型服务"]
    Java -->|"工具"| MCP["外部 MCP 服务"]
    Worker --> Sources["资讯信源"]
```

- 产品 Web 的路由入口在 `web/src/App.tsx`，请求基础设施在 `web/src/lib/http.ts`。业务请求横跨 `api.ts` 和领域文件。小程序请求从 `miniapp/src/lib/raw.ts` 发出，流式传输另由 `agentStream.ts` 处理。
- Java 同时使用 `controller/service/mapper/model` 分层和按领域聚集的患者、协作、配置、资讯包。外部边界以 Controller、[News v1](../../contracts/news/README.md) 和 [diagnosis.proto](../../src/main/proto/diagnosis.proto) 为定位入口。
- 算法产品入口为 `algorithm/grpc_server.py`，模型注册入口为 `algorithm/eye_diagnosis/registry.py`。同目录还有 MCP 服务、训练与评测、P1 实验。Python 后端分支的协作约束见 [双线说明](../backend-split.md)。
- 构建与验证入口为 Maven、各客户端的 npm 脚本、Python 测试及 [verify.yml](../../.github/workflows/verify.yml)。运行时默认拓扑从 [docker-compose.yml](../../docker-compose.yml) 和各模块配置查找。两个历史运行面为 Vue 客户端和 Chroma 迁移对照，退役条件分别核实。

### Java 直接依赖基线

以基线生产 Java 文件中的显式同仓 `import` 提取顶层包边。基线有三个强连通分量，共覆盖 15 个包。执行 `python scripts/check_java_dependencies.py --print-graph` 可读回当前完整的显式包边。

| 强连通分量 | 可追踪的治理切口 |
|---|---|
| `agent, config, controlcenter, grpc, manager, mapper, miniapp, model, newscuration, service, upload` | 先核查 `model → service`、`grpc ↔ config`、通用分层对领域实现的反向引用 |
| `collaboration, patientdraft` | 沿协调器、事件、运行服务和持久化钩子追踪所有调用方，保留实时事件顺序与事务边界 |
| `common, exception` | 批次 03 将全局 HTTP 异常映射归 Controller 层并接入依赖检查 |

包图用于定位源码依赖。全限定类名、同包引用、注入、XML Mapper、持久化与反射路径另沿调用点检查。包图结论不能外推到 Bean 装配。

### 客户端依赖

- Web 路由由 `App.tsx` 装配。页面组合 `components` 和 `hooks`，请求及可共享的协议类型归 `lib`。表格渲染由 `components/admin/DataTable.tsx` 管，筛选、分页、排序与勾选状态由 `hooks/useListWorkspace.ts` 管。
- 小程序的页面组合组件和 `lib`。普通请求由 `raw` 封装，登录重试由 `authedCall` 与 `auth` 协调，SSE 经独立的分片解码与事件解析。
- 旧 Vue 客户端的生成 API、Router、Pinia store 和业务组装仍在 `frontend/` 内。它的退役依据是部署和实际消费者，由任务 08 跟踪。

## 状态所有权

| 概念 | 权威写入或定义入口 | 派生、投影或消费 |
|---|---|---|
| 登录身份 | Web 使用 Spring Session，MiniAppTokenService 管理小程序 Redis 令牌，微信绑定持久化于 PostgreSQL | Controller、AOP、过滤器从当前请求取得身份，客户端存消费所需状态 |
| 即时判读与推理复用 | DiagnosisServiceImpl 执行并写诊断记录，推理缓存独立保存可复用结果 | Web / 小程序结果，缓存按部署指纹绑定 |
| 患者影像任务 | DiagnosisTaskService / DiagnosisTaskRunner 联合管理数据库任务与锁定的 COS 对象版本 | 草稿、协作及医生投影读取任务快照 |
| 患者草稿、医生复核、保存授权 | PatientDraftCoordinator、DoctorReviewService、PatientAuthorizationService 分别管理自己的状态 | PatientExplanationService 构造对外解释，随访由 patientfollowup 管理 |
| 对话与协作 | ChatMessageWriter 管理对话消息事务。协作运行、持久事件和恢复契约见 [多 Agent ADR](multi-agent-adr.md) | SSE 和客户端投影承接各自授权范围内的事件 |
| 知识、受控证据 | KnowledgeBaseServiceImpl 管文档生命周期和索引代切换，DocumentProcessingService 管索引处理。ControlledReferenceService 管理需资格治理的引用来源 | DocumentSearchTool 读取当前索引代，ControlledEvidenceRetriever 校验受控引用 |
| 资讯 | NewsIngestionService 管窗口、租约与游标，NewsCurationService 管候选与付费回执，NewsLifecycleService 管出版与修订 | Worker 按租约执行，管理工作台追踪流水线，列表缓存消费数据库纪元 |
| 动态配置 | controlcenter 中的草稿、发布、活动指针与审计组件 | 运行时读取活动版本，环境配置与启动约束见 application 配置和 StartupSafetyGuard |
| 反馈、通知 | UserFeedbackLifecycleService 管反馈流转，NotificationService 管收件箱 | 业务触发与前端未读计数，通知创建为旁路 |
| 两端设计令牌 | Web 的 tokens.css 提供实现值，DESIGN.md 描述设计语义 | 小程序生成 SCSS 与 theme.json，CI 校验生成物 |
| 迁移与验证证据 | 当前 schema 为 `src/main/resources/db/postgresql`。verify.yml 和门禁脚本定义验证要求 | 运行报告提供执行证据，历史文档保留当时的结果 |

## 任务池

| 批次 | 状态 | 基线证据与完成条件 |
|---|---|---|
| 01 · Java SHA-256 | 已完成 | 14 处 JDK SHA-256 构造收敛到 `common.Sha256`。保留原始材料、十六进制/截短 Base64 表示、常量时间比较。 |
| 02 · 技术指引 | 已完成 | CLAUDE.md 和 AGENTS.md 的数据库／验证入口收口到 PostgreSQL，RAG 指引归 pgvector，门禁校验活动迁移目录。 |
| 03 · 响应层依赖 | 已完成 | HTTP advice 归 Controller 层，`common → exception` 保持单向。原日志类别与响应构造保留。 |
| 04 · Jackson 职责 | 默认配置已归并 | 基线中 20 处直接创建 ObjectMapper，11 处可替换的默认构造已迁移到 JsonUtils。独立配置的 8 个构造仍有各自契约，后续逐一判定共享条件。 |
| 05 · 客户端契约 | 小程序错误码已归并 | 统一小程序的 4 个服务端错误码，添加与 Java 枚举的一致性检查。两端的响应封装和 Agent 事件形状仍需逐项比较。 |
| 06 · UI 设计 | 表格状态依赖已收口 | 排序类型归中立的 `lib/listSorting.ts`。呈现、路由设计和视觉变体验收仍需按 DESIGN.md 逐项核查。 |
| 07 · 数据边界 | 待核查 | 诊断、协作与受控引用之间存在跨包读写，资讯采用 JDBC/MyBatis 混合。先追踪事务与并发不变量，再决定归并位置。 |
| 08 · 历史部署面 | 待产品／运维确认 | Vue 的退役、旧库与向量迁移工具的保留期需要实际消费者和数据归属证据。 |
| 09 · 算法及服务部署 | 待核查 | 产品 gRPC、MCP 和 P1 的入口、模型注册、部署快照与评测须逐条核对，独立保留各验收口径。 |
| 10 · 重试与可观测性 | 待核查 | 诊断任务、协作、上传补偿、资讯租约和付费回执分别冻结状态语义，再核查失败分类与日志上下文重复。 |
| 11 · 配置与工具链 | 已定位 gRPC 候选 | 部署安全检查独立读取 gRPC host、TLS 和明文例外值，运行客户端使用 GrpcConfig。先验证两个入口的默认值、绑定行为和检查顺序，再评估共用类型化配置并解除 `config ↔ grpc`。 |
| 12 · 资讯完成时间 | 已完成 | 一次事务使用同一个带时区完成时刻。资料最近发现时间按已提交观测单调推进，调度夹具使用 UTC 日期。 |

## 批次进度

| 批次 | 已取得的证据 |
|---|---|
| 基线 | 工作树初始干净，已扫描顶层交付件及 Java 包依赖。原版 steering 检查和 107 个门禁自测通过。PG 全量报告 1434 例，1 失败、290 跳过。失败为 `NewsIngestionPostgresTest.revisionUniquenessDeduplicatesIdenticalContentAndPreservesDistinctRevisions` 的时间顺序断言。4 个 PG 基础套件共 27 例，零跳过。 |
| 01 | 通过已知字节向量的 2 条 Java 测试及 4 条门禁自测。双轴独立复审无 P0–P2 行为回归，修正了降级捕获范围与无职责转发。候选 PG 全量 1436 例，1 失败、290 跳过。资讯修订测试通过，另有采集日历用例在本地先于 UTC 翻日时失败，归 12 批。两个全量运行的临时容器、卷和网络均已清理。 |
| 02 | 直接运行 steering、设计、概率和产物门禁通过。117 个门禁自测通过。复审指出 AGENTS.md 的旧验证入口和多文档 YAML 的覆盖风险，均已修正。 |
| 12 | 时间戳回归先在 UTC 与 Asia/Shanghai 两个会话复现 8 小时偏移，随后用较早的事务时间重现最近发现时间倒退。修复后 PostgreSQL 资讯采集与调度 19 例通过，零跳过。原 SQL 迁移保持原样。 |
| 01 / 12 累计 | 使用一次性 PostgreSQL 环境执行摘要、资讯和独立库验收，13 个套件共 248 例通过，零跳过。覆盖患者任务、受控资料、患者草稿、医生复核、患者解释、保存授权和协作运行。 |
| 03 | 双轴独立复审核对了所有仓内引用、专用 advice 优先级和源码依赖。新门禁对迁移前源码返回失败，对迁移后源码及 2 个自测通过。累计门禁自测 119 个通过。重编译后运行 PostgreSQL 全量脚本，1436 例中 1146 例通过、290 跳过、零失败。全局异常处理测试及 Spring 上下文通过，临时容器、卷和网络均已清理。 |
| 04 | 独立复审识别出两个使用全限定类名的即时构造，均已迁移。源码门禁在迁移前拦截这两处，迁移后通过。最终 PostgreSQL 全量 1438 例中 1148 例通过、290 跳过、零失败。默认 JSON 的 2 个回归用例覆盖长整数、空值、对象树与异常边界。 |
| 05 | 小程序 71 个测试、类型检查和微信构建通过，生成令牌与仓库一致。双轴复审核对了 Java 的未登录与无权限语义，并验证旧、新信封匹配规则。累计门禁自测 125 个通过。 |
| 06 | ESLint 对迁移前反向导入报错，迁移后检查通过。Web 前后均 120 个文件、1267 个测试通过，类型检查和生产构建通过。现有 CSS 审计报 0 处同一字面量混用工具类与手写类，构建仍报告富文本编辑器大包警告。 |
| Worker 基线 | Python 3.12 用锁文件离线安装，35 个 Worker 测试通过。模型全量、真机、浏览器端到端、真实信源与生产运行需各自执行后记录。 |

## 决策

### 01 · SHA-256 归公共基础设施

候选为继续由业务模块自行处理、借用资讯规范化类，或复用公共算法入口。公共入口使资讯、患者影像、配置和登录模块只依赖摘要计算，业务模块继续负责输入构造与匹配策略。对照 Deletion Test，删除公共入口会把相同的算法查找、字符编码和十六进制格式散回多个业务包。选择 JDK 实现，沿用现有运行时提供者，避免新增库或把可变 MessageDigest 交给调用方。

### 02 · 活动迁移目录从 Spring 配置定位

选择比较已配置目录与可导航文档入口，省去每次新增 PG 版本时同步修改指南。检查覆盖仓库当前的单文档、嵌套 YAML 格式。历史 MySQL 版本与 Controller 路径的一致性检查沿用。

### 12 · 资讯完成操作沿 JDBC 保留时间类型

采集窗口内复用 PostgreSQL 的事务时刻，将 `timestamptz` 读成 `OffsetDateTime` 再原样绑定，避免 SQL 日期格式化后由会话时区重新解释。任务完成时刻和新修订可见时刻使用本次事务值，原始资料的最近发现时间取观测最大值。已提交的修订、首见时刻与历史行数据均保留。正常业务更新触及历史逆序资料时会修正其最近发现时间。没有批量数据迁移。

### 03 · HTTP 异常映射归 Controller 层

备选方案是移动共享错误码，或把错误响应构造从各业务调用方拆开。选择迁移唯一的 HTTP advice，因为响应语义与错误码仍有现有调用方。Controller 层读取两者，异常包继续定义独立的错误类型。显式导入门禁防止异常包反向引用响应层，现有响应构造和日志类别沿用。

### 04 · JsonUtils 持有默认 Jackson 配置

保留默认 Jackson 的异常、含空值的写入、整数和树解析行为。JsonUtils 使用同一实例，同时保留原来的非受检入口，让实际按受检异常分流的调用方沿用自己的处理。新闻 v1、Spring MVC 和具备附加解析规则的模块继续使用各自配置。源码门禁覆盖直接声明、构造参数与常见的即时读写形式。

### 05 · Java 定义小程序可识别的业务错误码

Java `ErrorCode` 提供协议值，小程序 `lib/errorCodes.ts` 在网络请求、登录分流、上传与 SSE 解析间共享这四个值。静态门禁验证小程序使用的协议值，传输层的负数状态码归客户端。原有前缀识别和重登时机在测试中保持一致，SSE 仍透传收到的错误码与文案。

### 06 · Web 表格排序类型归共享契约

表格与台账 Hook 都使用该类型。选择把唯一声明移入 Web 的 `lib`，调用方继续使用同一字段形状。ESLint 限制 Hook 从常用别名与相对路径直接静态导入组件。组件可以消费应用 Hook，动态导入与完整路径图另作分析。
