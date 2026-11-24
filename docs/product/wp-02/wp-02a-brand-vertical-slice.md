# WP-02A 交付记录：品牌配置首个可用纵向切片

> **状态：分支候选，未推送、未合并、未部署。** 控制中心的生产开关仍是
> `eye-diagnosis.control-center.enabled=false`，本轮没有、也不会在没有授权的情况下打开。
> 本文记录的是 2026-11-24 在本机工作树上真实跑出来的结果，
> 基线 `89ae2c1c`（WP-01 收尾提交），上游 `master` 为 `c90b0caa`。

## 1. 这一轮交付了什么

管理员在 `/admin/settings/general` 改站点名称与短名称 → 实时预览 → 保存草稿 → 校验 →
提交发布申请 → 发布人批准并发布 → 公开站点（铭牌、页脚、浏览器标题、管理端侧栏）
显示新名称 → 回滚恢复旧值。整条链路复用 WP-01 的草稿 / 校验 / 申请 / 审批 / 发布 /
回滚事务，没有第二套保存或发布机制。

后端只新增了一个**公开只读**端点 `GET /api/system/brand`（PRD FR-04）：

- 匿名可读，不需要会话、不碰 CSRF 通道；
- **未发布或读取失败一律回退内置 Iris 品牌**，不泄漏草稿、资产引用与内部版本细节；
- 缓存遵守 ADR D8 的表：`PUBLISHED` → `no-cache` + 弱 ETag（支持 304）；
  `BUILTIN` → `max-age=30, stale-while-revalidate=300`。

## 2. 明确不做（与 WP-02B/后续的分界）

| 不做 | 归属 |
|---|---|
| Logo / Favicon 上传、COS 资产生命周期 | WP-02B |
| 完整后台设置中心（多分组、搜索、导入导出） | 后续 WP |
| Provider / 模型调用路径改动 | 不在配置中心范围 |
| 全局设计系统重构 | 不在本轮范围 |
| 公开端 SSR / OG 元信息随品牌变化 | 需要 SSR 方案，另立 |

## 3. 后端

### 3.1 新增文件

| 文件 | 职责 |
|---|---|
| `src/main/java/com/csust/eyediagnosis/brand/PublicBrandVO.java` | 公开 DTO：`siteName`、`shortName`、`logo{light,dark}`、`favicon{light,dark}`、`releaseVersion`、`source`、`updatedAt` |
| `src/main/java/com/csust/eyediagnosis/brand/PublicBrandService.java` | 读活跃指针 → 读 release → 解析 payload → 按 `ConfigKey` 取值；任何一步失败都回落内置品牌 |
| `src/main/java/com/csust/eyediagnosis/brand/SystemBrandController.java` | `GET /system/brand`（context-path 下即 `/api/system/brand`），按来源设置缓存头与 ETag，命中则 304 |

`CLAUDE.md` 的 Controller 表同步登记了这一行（`check_steering_docs.py` 要求
`@RequestMapping` 路径逐字出现在该文件，因此控制器映射写的是 `/system/brand`，不是 `/system`）。

### 3.2 读取语义（实现要点）

- **活跃指针为 NULL**（从未发布）→ 内置品牌，`source=BUILTIN`。
- **指针指向的 release 不存在** → `log.error` + 内置品牌（指针坏了也不能 500）。
- **payload 的 `schemaVersion` 与当前注册表不一致** → `log.warn` + 内置品牌
  （宁可退回内置，也不拿一份读不懂的配置去渲染站点）。
- **键缺失 / 空串 / 非字符串** → 逐字段回落内置默认值。
- **任何 `RuntimeException`** → `log.warn` + 内置品牌。这个端点没有异常出口。

内置资产路径与前端 `BUILTIN_BRAND` 保持一致：
`/brand/iris-optical-light-96.png`、`/brand/iris-optical-dark-96.png`、`/brand/iris-favicon.ico`。

### 3.3 缓存与 ETag

| 来源 | `Cache-Control` | `ETag` |
|---|---|---|
| `PUBLISHED` | `no-cache` | `W/"<sha256(source + siteName + shortName)>"`；`If-None-Match` 命中返回 304（接受 `*`、`W/` 前缀的弱比较） |
| `BUILTIN` | `max-age=30, stale-while-revalidate=300` | 不发 |

ETag 只对 `source` 与两个名称做指纹，不包含资产路径与内部 id——公开响应里本来也没有这些。

### 3.4 后端测试

`src/test/java/com/csust/eyediagnosis/brand/PublicBrandAcceptanceTest.java`
（`@SpringBootTest(RANDOM_PORT)`，真 Tomcat + context-path `/api`，6 个用例）：

1. 未发布时匿名读取返回内置品牌，且带 `max-age=30, stale-while-revalidate=300`；
2. 存在已保存草稿时，公开端点**不返回草稿值**；
3. 发布后 `no-cache` + 弱 ETag，`If-None-Match` 复读返回 304；
4. 回滚后公开值恢复为旧版本，并生成新版本 v3（历史不被覆盖）；
5. 活跃指针指向不存在的 release → 内置品牌，不 500；
6. payload 损坏 / `schemaVersion` 不匹配 → 内置品牌。

实跑（2026-11-24 23:10，MySQL 8.0.36 一次性实例 `diagnosis_ci` 空库、Flyway 全量迁移
从零到 V37）：

```
Tests run: 6, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 23.97 s
BUILD SUCCESS
```

WP-01 的既有回归（7 个类 / 65 个用例，含并发与故障注入）本轮复跑同样全绿——
本轮没有改 WP-01 的任何代码路径。

## 4. 前端

### 4.1 新增

| 文件 | 职责 |
|---|---|
| `web/src/lib/brandApi.ts` | 公开品牌类型、`BUILTIN_BRAND`、容错归一化 `normalizePublicBrand`、`fetchPublicBrand` |
| `web/src/lib/brand.tsx` | `BrandProvider` / `useBrand`：内置品牌立即渲染，异步替换；单飞请求 + epoch 守卫 |
| `web/src/pages/admin/AdminSettingsGeneralPage.tsx` | 品牌与站点设置页 |
| `web/src/styles/admin-settings.css` | 页面版式、预览条、状态条、弹层表单间距 |

### 4.2 改动的既有文件

`Wordmark`（顶栏短名）、`SiteFooter` 与 `BrandFooter`（版权行）、`ProductHeader`
（品牌链接 `aria-label`）、`LandingPage`（责任边界印章）、`AdminNav`（新增
「07 系统设置」与侧栏品牌名）、`App.tsx`（`BrandProvider` 包裹 + `settings/general` 路由）。

### 4.3 三条设计决定

1. **首屏不等品牌接口。** `BrandProvider` 的初值就是 `BUILTIN_BRAND`，接口到了才替换；
   失败只置 `failed`，不换错误页、不弹提示。`useBrand` 在 Provider 外返回内置值，
   让 `Wordmark` 这类视觉原子可以独立挂载（登录页、错误页、单测）。
2. **`cache: "no-store"`。** 服务端给 BUILTIN 的 `max-age=30` 是给 CDN / 代理的；
   浏览器若照单全收，发布人批准后 30 秒内仍看到旧的「内置品牌」，"批准即发布"就变成
   "最多延迟 30 秒生效"。这个请求每页只发一次，代价可以忽略。实测把这一条去掉后，
   发布后的新页面确实读到了旧的 BUILTIN（本轮演示第一次跑就是这样翻车的）。
3. **权限不在前端伪造。** 页面把权限模型写清楚（编辑/校验：所有管理员；
   发布/批准/回滚：仅发布人名单），按钮不做「看起来你没权限」的假禁用——
   点了就发，服务端回 40301 时把原因原样写在页面上。服务端始终是唯一定夺者。

### 4.4 页面能力

- 表单：站点名称 / 短名称，按 Unicode 码点计长，提交前本地校验，服务端字段错误码
  （`LENGTH_OUT_OF_RANGE` 等）回填到对应输入并显示可读文案；
- 实时预览：顶栏铭牌、站点主标题、`站名 · 眼底影像判读`、版权行；
- 状态：`草稿 <STATUS> · rev N`、`线上 vN` / `尚未发布 · 内置品牌`、`有未保存修改`；
- 发布闸门：只有 `status=VALIDATED` 且 `validationRevision === revision` 且无未保存修改时
  才允许「提交发布申请」；
- 申请 / 批准 / 拒绝 / 回滚：全部走 WP-01 的端点与「批准即发布」事务，每次动作生成新的
  `requestId`（幂等键）；回滚带 `expectedActiveReleaseId` 做条件写；
- 保存草稿时保留本页未编辑的键（将来的 Logo 引用不会被只改名字的保存抹掉）。

### 4.5 前端测试

| 文件 | 用例 |
|---|---|
| `web/src/lib/brandApi.test.ts` | 4：字符串版本号归一化；BUILTIN 丢弃版本号；空响应返回完整内置品牌；请求打到 `/api/system/brand` |
| `web/src/lib/brand.test.tsx` | 3：首帧内置 → 到达后替换并改标题；接口失败保留内置；Provider 外返回内置 |
| `web/src/pages/admin/AdminSettingsGeneralPage.test.tsx` | 8：草稿回填与未保存标记；保存带 revision 且保留未编辑键；首次保存走创建端点；服务端字段错误映射；发布闸门与申请载荷；有未保存修改时禁止申请；40301 如实说明；回滚条件请求 |

全套 `web/` 测试 114 文件 / 1222 用例通过；`typecheck`、`lint`、`build` 均无错误。
文档门禁 `scripts/check_steering_docs.py`、`scripts/check_design_doc.py` 通过。

## 5. 活体验收证据

2026-11-24 22:5x–23:2x，本机一次性栈：MySQL 8.0.36（:33321）+ Redis 7.2.4（:36391）
+ 后端（:8091，`control-center.enabled=true`，发布人名单 = `wp02a_publisher`）
+ Vite dev（:5180，代理到 :8091）。浏览器驱动用 Playwright（Chromium）。

演示脚本按验收顺序真实点击，不预置任何数据：初始状态是「从未发布」的干净库。

| # | 截图 | 事实 |
|---|---|---|
| 01 | `01-settings-initial.png` | 初始态：`草稿 NONE · rev 0`、`尚未发布 · 内置品牌`、版本历史为空 |
| 02 | `02-live-preview.png` | 输入「云瞳眼科 / 云瞳」后预览即时变化，头部出现 `有未保存修改` |
| 03 | `03-draft-saved.png` | 「草稿已保存 · revision 1（尚未发布）」 |
| 04 | `04-publish-requested.png` | 「校验通过 · revision 1」→「已提交发布申请 #1」，待审批列表出现 #1 |
| 05 | `05-approved-v1.png` | 发布人「批准并发布 v1」，线上版本切到 v1 |
| 06 | `06-public-brand-v1-*.png` | 匿名上下文重新加载首页：铭牌 `云瞳`、页脚 `© 2026 云瞳眼科`、标题 `云瞳眼科 · 眼底影像判读`；响应 `no-cache` + `ETag W/"4495…"` |
| 07 | `07-v2-*.png` | 第二次发布：`云瞳视觉`，线上 v2，公开侧 `W/"6a06…"`（原始证据未入库，见 §5 末） |
| 08 | （同上） | v2 的公开侧截图 |
| 09 | `09-rollback-modal.png` | 回滚到 v1 的确认弹层 |
| 10 | `10-rollback-applied.png` | 「已回滚：生成新版本 v3（来源 v1）」，v3 为当前线上，v1/v2 保留 |
| 11 | `11-public-brand-restored-top.png` | 公开侧恢复 `云瞳眼科`，ETag 回到 `W/"4495…"`（与 v1 同指纹） |
| 12 | `12-plain-admin-requested.png` | 普通管理员（`wp02a_admin`，不在发布人名单）可以编辑/保存/校验/申请（同上，未入库） |
| 13 | （文本证据） | 此时草稿是「长虹眼科」，匿名侧仍是 `云瞳眼科` `PUBLISHED` v3——草稿不外泄 |
| 14 | `14-plain-admin-denied-40301.png` | 普通管理员点「批准并发布」→「被服务端拒绝（40301）」，页面写明发布人名单限制 |
| 15 | （文本证据） | 同源但缺 `X-CSRF-Token` 的 `POST /api/admin/control-center/drafts` → `403 {"code":40300,"reasonCode":"CSRF_MISMATCH"}` |
| 16 | `16-request-rejected.png` | 发布人拒绝 #3，待审批清零 |
| 17 | （文本证据） | 拒绝后公开侧不变（`PUBLISHED` v3，同一 ETag） |
| 18 | `18-public-fallback-builtin-top.png` | 停掉后端后刷新首页：仍渲染内置 `Iris`，`title` 回落，无 `pageerror`、无错误提示 |

入库的 12 张代表图在 `docs/assets/iris2/wp-02a/`（清单与 md5 见同目录 `inventory.csv`，
运行日志 `demo-log.txt` 记录了每一步的通知文本、公开接口响应头与全部写请求的 CSRF 情况）。
未入库的全页面截图（`.tmp-wp02a/screenshots/`）是本次运行的一次性产物，随演示环境一起清理。

CSRF 覆盖情况（浏览器实际发出的写请求）：`POST /drafts`、`PUT /drafts/1`、
`POST /drafts/1/validate`、`POST /drafts/1/publish-requests`、`POST …/approve`、
`POST …/reject`、`POST /releases/1/rollback` —— 全部带 `X-CSRF-Token`；
唯一不带的那条是上面故意构造的负例，被服务端以 `CSRF_MISMATCH` 拒绝。

## 6. 已知限制与 P2

| 级别 | 事项 | 说明 |
|---|---|---|
| P2 | Agent 区的 `Iris` 人设文案（`AssistantMessage` 署名、`WelcomeScreen` 的 `Iris Intelligence`）不随站点名称变化 | 那是助手身份，不是站点名称；要不要跟着改是产品口径问题，本轮不擅自合并两件事 |
| P2 | 公开首页的 OG / meta 描述仍是构建期静态值 | 需要 SSR 才能随配置变；不在 WP-02A |
| P2 | 管理端侧栏品牌名在发布后要等页面重新加载才更新 | 页面自身的 `refreshBrand()` 只刷新当前标签；其他标签页下次加载生效 |
| P2 | 浏览器的 HTTP 缓存对 BUILTIN 的 30 秒仍会命中 CDN / 代理 | 客户端已用 `no-store` 绕开浏览器层；代理层 30 秒的陈旧是 ADR D8 有意为之 |
| P2 | 深色主题下没有独立的品牌资产生效路径 | 公开响应已带 `logo/favicon` 的 light/dark 两套，但资产上传属 WP-02B |

P0：无。P1：无。

## 7. 复现

```bash
# 1) 一次性依赖（端口可按本机情况换）
docker run -d --name wp02a-mysql -e MYSQL_ROOT_PASSWORD=root -e MYSQL_DATABASE=diagnosis \
  -p 33321:3306 mysql:8.0.36 --character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci
docker run -d --name wp02a-redis -p 36391:6379 redis:7.2.4

# 2) 后端（需要 SPRING_AUTOCONFIGURE_EXCLUDE 排除 studio 的同名 AgentController）
SPRING_DATASOURCE_URL='jdbc:mysql://127.0.0.1:33321/diagnosis?...' \
SPRING_DATA_REDIS_PORT=36391 SERVER_PORT=8091 \
EYE_DIAGNOSIS_CONTROL_CENTER_ENABLED=true \
EYE_DIAGNOSIS_CONTROL_CENTER_PUBLISHER_USER_IDS=<发布人 userId> \
EYE_DIAGNOSIS_CONTROL_CENTER_ALLOWED_ORIGINS=http://localhost:8081 \
SECURITY_SAME_ORIGIN_ADDITIONAL_HOSTS=localhost:8081 \
CORS_ALLOWED_ORIGINS=http://localhost:8081 \
SPRING_AUTOCONFIGURE_EXCLUDE=com.alibaba.cloud.ai.agent.studio.SaaStudioWebModuleAutoConfiguration \
java -cp target/classes:<deps> com.csust.eyediagnosis.EyeDiagnosisApplication

# 3) 前端
cd web && VITE_PROXY_TARGET=http://127.0.0.1:8091 npm run dev -- --port 5180
```

用户可先匿名 `POST /api/user/register` 注册，再用 SQL 提升为 `admin`；
发布人则由 `publisher-user-ids` 名单决定，与角色无关——
管理员不等于发布人，这正是 WP-02A 要在界面上如实呈现的那条边界。

## 8. 合并前待办

- [ ] 该分支叠在 WP-01（PR #164）之上，WP-02A 的 PR 应 **以 `feat/control-center-wp01` 为 base**，
      不要直接把 WP-01 的提交卷进本 PR；
- [ ] 合并前按 `scripts/verify-fast.sh --db` 复跑一次 L2（本轮已跑，但基线变了要重跑）；
- [ ] 发布人名单是部署期配置，任何环境开启控制中心前必须显式配置，
      否则连管理员也不能发布（默认空名单＝没人能发布）；
- [ ] WP-02B 做资产上传时，草稿里已经会保留未编辑的 `brand.logo.*` 键，
      保存路径不需要为此再改。
