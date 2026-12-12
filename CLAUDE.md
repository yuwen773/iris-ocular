# CLAUDE.md

Iris 的 Java 后端与 FastAPI 后端独立演进。共享目录的改动按 [双线后端约定](docs/backend-split.md) 人工移植。产品 Web 改动进入 `web/`，`frontend/` 是历史 Vue 实现。

## 按任务查阅

- 领域命名和状态边界读 [GLOSSARY.md](GLOSSARY.md)。涉及患者授权、医生复核、临床证据或对外文案时，从 [领域文档索引](docs/README.md) 找对应契约。
- Web 按 Brand / Management / Intelligence / Clinical 判定场景，读 [DESIGN.md](DESIGN.md) 和 [Web 设计规则](web/DESIGN.md)。令牌事实来自 `web/src/styles/tokens.css`。临床界面使用「判读」和可见风险文字，统计读数能追溯到真实数据和口径。
- 评审模块边界、抽象与测试接口时读 [CODING_STANDARDS.md](CODING_STANDARDS.md)。
- 改数据库按 [迁移矩阵](docs/architecture/migration-matrix.md) 选择升级路径。唯一键冲突后若还要在同一事务回读，使用 `InsertRaceGuard` 的 savepoint。JDBC 查询的 `jsonb` 值按 `PGobject` 处理。SQL 列名沿用实体字段的小驼峰，保持无引号。
- 并行施工或回收资源时读 [工作树约定](docs/agent-worktree-conventions.md) 和 [Docker 测试资源约定](docs/docker-test-resources.md)。
- 协作工作台按 [发布手册](docs/collaboration-release-runbook.md) 审核启用。工程验收与临床启用分别授权。

- 资讯日批、队列积压与暂停恢复见 [资讯首发验收](docs/product/news/launch-acceptance.md)。

## Build & Verify

后端以 `pom.xml` 为准。数据库、迁移、权限和 Spring 装配用 `scripts/verify-pg.sh`，完整后端验证加 `--full`。迁移前的 MySQL 验证只用于历史对照。

产品 Web 和小程序验证入口见各自的 `package.json`。按 [验证分级](docs/testing/verification-levels.md) 选择证据。门禁脚本本地自测使用 `python -m unittest discover -s scripts/tests -p "test_check_*.py"`。
