# 凭据生命周期与轮换手册

> 长期静态凭据（COS、DashScope）目前仍是长效键：本手册是轮换/吊销的书面流程，
> 不是已实现的自动轮换。流程目标：任何一次泄露都能在不中断全部服务的情况下处置。

## 1. 凭据清单（按用途分键，专用变量优先、共享变量兜底）

| 用途 | 环境变量 | 备注 |
| --- | --- | --- |
| COS 访问 | `COS_SECRET_ID` / `COS_SECRET_KEY` | 桶应为私有；患者影像走预签名。长期目标：改 STS 短时凭据 |
| DashScope 对话 | `DASHSCOPE_CHAT_API_KEY`（兜底 `DASHSCOPE_API_KEY`） | 见 `application-server.example.yml` |
| DashScope 向量 | `DASHSCOPE_EMBEDDING_API_KEY`（兜底同上） | |
| DashScope 视觉 | `DASHSCOPE_VISION_API_KEY`（兜底同上） | |
| 审计 HMAC | `AGENT_TOOL_AUDIT_DIGEST_KEY` | 开启工具审计时必填，缺失启动失败（无默认回退） |
| 图片引用签名 | `MCP_IMAGE_REF_SECRET`（或 `IMAGE_REFERENCE_SECRET`） | Java 与算法侧必须一致 |
| 医生资质证明 | `CLINICAL_REVIEW_QUALIFICATION_ATTESTED` | 部署方证明资质已在系统外核验后才置真；默认 false |

规则：专用变量未设时回退共享 `DASHSCOPE_API_KEY`（兼容既有部署）；生产应逐项设专用键，
以便单用途吊销不影响其他用途。

## 2. 轮换流程（以 COS 为例，DashScope 同构）

1. 在云控制台为同一用途新建第二把键（不要先删旧键）。
2. 部署环境变量切到新键，滚动重启，验证上传/预签名/对话正常。
3. 确认旧键无流量后在控制台**禁用**（先禁用观察一个周期，再删除），观察 24h。
4. 记录：轮换日期、操作者、新旧键指纹（只记前后各 2 字符与长度）、验证结果。
   密钥值本身不写进任何文档、工单或日志。

## 3. 泄露处置（顺序不可反）

1. **先轮换/失效，后清理代码**：删代码里的硬编码字符串不等于凭据失效。
   典型案例：e2e spec 曾硬编码的 live 口令（已改为环境变量/每轮随机）——
   处置必须先在服务器侧停用清理历史 `live-*` 账号，再确认新代码不再含该口令。
2. 按上表逐项轮换可能受影响的凭据（同一把共享键视为全部用途受影响）。
3. 用 `git log --all -S <指纹片段>`（只用脱敏片段检索）确认还有哪些历史位置出现过，
   逐一登记到本手册的处置记录区；历史清洗（filter-repo）只在轮换完成后评估，
   且默认不做（成本与破坏面大于收益，除非公开仓库）。
4. 复盘误入库入口，补 `.gitignore` 与密钥扫描（gitleaks，见 `.gitleaks.toml`）。

## 4. 本地纪律

- 本机只留一份凭据源（如根 `.env`，已 gitignore）；`application-local.yml` 等只写
  `${ENV}` 引用，不再抄写字面键值。本地构建产物（jar）已在 Maven 打包层排除
  `application-local.yml` / `application-dev.yml` / `application-server.yml`。
- 数据库口令、会话密钥等不得进入测试夹具；夹具假密钥必须带 `FAKE`/`not-a-real-key`
  标记并登记在 gitleaks allowlist（`sk-` 形态只允许出现在脱敏器单测里）。
