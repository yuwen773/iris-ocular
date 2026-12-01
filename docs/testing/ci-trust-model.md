# CI 信任模型：谁在保护门禁本身

## 产品检查接入时的保护配置

- 保留现有必需检查、`strict=true`、禁止强制推送和会话解决要求。新工作流
  首次实际报告 `miniapp`、`news-worker`、`web-smoke` 和 `dependency-audit`
  后，将四个检查全部加入 `master` 的必需上下文，来源指定 GitHub Actions。
- `enforce_admins=true` 让管理员的日常合并也必须通过检查。单维护者期间维持
  批准数为 0，`CODEOWNERS` 用来声明归属。独立审批需要额外、有权审批的维护者。
- 仓库所有者核对当前改动后再添加 `ci-change-approved`。添加或移除标签会触发新
  的 `verify` 运行。重跑旧运行仍会读取旧的事件载荷。
- 依赖清单变更时，PR 的 `dependency-audit` 对照基线和待合并提交，拒绝新引入的漏洞。手动全量
  验证会检查该提交的全部已知漏洞，扫描不完整也会失败。已有发现使用 GitHub
  依赖告警跟踪，退出码和报告随运行保留。

后文记录此前的治理方案与实测历史。

本文记录 G1 对「CI 自身的修改」所建立的防护、**实际核验过的平台能力**，以及明确做不到的部分。
结论先说：**在单维护者 + 现行分支保护下，没有任何自动机制能阻止所有者本人或管理员改门禁；
G1 能做到的是让这类改动永远可见、且必须走一次显式的管理员合并。**

## 1. 平台事实（2026-11-27 核验，2026-11-30 复核）

| 事实 | 来源 |
| --- | --- |
| 仓库 public，协作者只有 `yuwen773`（admin），无其他写权限账号 | `GET /repos/.../collaborators` |
| Actions 允许全部 action；工作流默认令牌权限**未显式设置**（API 返回 null） | `GET /repos/.../actions/permissions` |
| 分支保护：**12** 个必需上下文（2026-11-27 核验时为 22，#176 迁 PostgreSQL 后改点成 23，2026-11-30 把已弃用的 `frontend` 移出后回到 22，同日门禁收敛后为 12）、`strict=true`、**`required_approving_review_count=0`**、`require_code_owner_reviews=true`（**已失效，见下**）、`dismiss_stale_reviews=true`、`enforce_admins=false`、无 ruleset | `GET /branches/master/protection`、`GET /rulesets` |
| **被跳过的必需检查算通过**：必需状态检查「must have a `successful`, `skipped`, or `neutral` status」。但**工作流根本没运行**时该检查停在 `Expected`，永远挡住合并 | GitHub 文档 *About protected branches* |
| **`required_approving_review_count` 从 1 降到 0（2026-11-30，所有者决定）**：仓库只有一个开发者，而 GitHub **不允许 PR 作者批准自己的 PR**（作者只能 Comment / Request changes），所以「要求 1 条批准」在单维护者下**物理上无法满足**——只能靠 `--admin` 例外合并。降为 0 是「允许作者自审」在分支保护里**唯一**的实现方式 | `GET /branches/master/protection`；作者自审不被计入的实测见 §2 |
| **CODEOWNERS 读基线分支的版本**：「pull requests use the version of `CODEOWNERS` from the base branch」；**`require_code_owner_reviews` 只在开启了必需评审（即 count > 0）时生效** | GitHub 文档 *About code owners* |
| **`pull_request` 跑的是 PR 合并结果**：`GITHUB_SHA` 是 PR 的最后一个合并提交，检出的是 `refs/pull/N/merge` | GitHub 文档 *Events that trigger workflows → pull_request* |
| fork 的 PR：密钥不注入，`GITHUB_TOKEN` **只读** | 同上 |
| **必需检查按名字匹配**：job 不存在则检查一直 Pending，挡住合并；但同名 job 被改成 `echo ok` 仍会报 success | GitHub 分支保护行为 |
| **`upload-artifact@v4` 产物名在同一次 run 内不可变**：re-run 某 attempt 再次上传同名产物报 `409 Conflict: an artifact with this name already exists`；`download-artifact@v4` 只取本 run 的产物 | actions/upload-artifact#478、2026-11-27 复核 |
| **跨 job 复用报告按 attempt 绑定**：`check_surefire_artifacts.py` 的 `assemble` 校验 `runAttempt`，只重跑 consumer（`re-run failed jobs`）会因 attempt 自增而被拒 | `scripts/check_surefire_artifacts.py` |
| **re-run 重放的是原始事件载荷**：重跑失败作业**不会重新读取 PR 标签**。先打 `ci-change-approved` 再 re-run，`github.event.pull_request.labels` 仍是打标签之前的那份，作业照样红（2026-11-30 实测：#188 连续三次重跑全红，`CI_CHANGE_APPROVED: false`）。恢复要触发**新事件**：推一个提交、或关掉再打开 PR | `gh api .../jobs/<id>/logs`；`check_ci_integrity.py` 的提示已改掉「then re-run」这句错的 |

**产物与重跑契约**（由上两行推出）：

- 上传一律可重跑安全——`with:` 里写 `overwrite: true`，或 `name:` 带 `${{ github.run_attempt }}`；
  由 `scripts/check_workflow_artifacts.py` 在 `docs-contract` 强制（缺一条即红）。
- 涉及跨 job 产物的 job 从 `issue19/21 → issue24` 起，用 **re-run all jobs** 恢复，
  不要只 `gh run rerun --failed`（只重跑 consumer 会撞 attempt 校验，只重跑 producer 会撞 409）。

## 2. 由此推出的结论

1. **工作流不能给自己当信任根**：`verify.yml` 在 PR 里可被改，改后的版本照常执行。任何「本 job 检查自己」的写法都只是礼貌提醒。
2. **CODEOWNERS 不再是合并门禁**（2026-11-30 起）：`require_code_owner_reviews` 在 `count = 0` 时**不生效**。
   实测证据：PR #175 改的正是 `.github/**` 与 `scripts/check_*.py`——全部 code owner 路径——
   在 count 降为 0 后，`mergeStateStatus` 直接从 `BLOCKED` 变成 `CLEAN`，**0 条 review**。
   所以 `.github/CODEOWNERS` 里那段 CI 路径声明现在只是**归属声明**，不是强制点。
3. **`ci-change-approved` 标签因此成为门禁改动的主要显式信号**：打标签需要 triage/write 权限，
   fork 作者做不到；它让 `docs-contract` 直接变红，把「顺手改了一下 CI」挡在合入之前。
   它挡不住**作者本人**打标签后合并自己——但那一步会留在 PR 时间线里，
   于是「静默改门禁」变成「**署名改门禁**」。这正是 count 降为 0 之后剩下的、也是仅有的控制。
4. **剩下的硬门禁是必需状态检查**：12 个上下文 + `strict=true`。改门禁的 PR 不能靠「少跑几个 job」合入。
   收敛的原则是**一域一检查**：被合成一个 `db-suites` 的九个套件仍在同一次运行里各自断言、
   各自报结论，合并的是容器与编译，不是一个黑盒聚合门禁。
5. **按改动面收缩作业，把「跳过」变成需要主动证明的事**（2026-11-30）：`changes` job 跑
   `scripts/check_ci_scope.py` 算出本次碰了哪些面，其余 job 用 `if:` 收缩。三个性质让它在信任模型上
   可以接受：
   - 输出是 `skip_*` 而不是 `run_*`——**默认运行**，只有明确识别出「没碰这个面」才跳过。
     脚本崩溃、diff 失败、非 PR 事件都写出空输出，于是全部照跑。反过来写会让一次丢失的输出
     静默关掉一个门禁。
   - **未识别的路径等于全开**：新增目录没来得及分类，覆盖只会变多不会变少。
   - **只改文档的 PR 只剩 `docs-contract` 一个 job**，而 `docs-contract` 恰好是跑
     `check_ci_scope.py` 自测的那个 job——分类器改坏了，它自己的测试先红。
6. **都不是防篡改**：所有者本人（以及任何 admin）仍可绕过 `enforce_admins=false` 下的状态检查。
   这里防的是「静默」和「误改」，不是「内部人恶意」。

**这次改动放弃了什么**：G1 原设计里，「改门禁 ⇒ 强制一次显式的 `--admin` 例外合并」是 R3 的**最后一环**。
count 降为 0 之后，例外合并不再是必要路径——普通合并就够了，**审计日志也更干净**（正常合并 vs 例外合并）。
代价是：**不再有任何独立第三方**。门禁改动只剩「显式署名」这一道信号。
若日后引入第二位有审查能力的协作者，把 count 调回 1，CODEOWNERS 会立即重新生效。

## 3. G1 实际做了什么

| 控制 | 位置 | 作用 | 不能做什么 |
| --- | --- | --- | --- |
| 门禁路径纳入 CODEOWNERS | `.github/CODEOWNERS` | 声明 CI/门禁脚本/`pom.xml` 的归属；count>0 时它会强制所有者评审 | **count=0 时它不再强制任何东西**（见 §2.2）；只剩归属声明 |
| `ci-change-approved` 标签闸门 | `docs-contract` → `scripts/check_ci_integrity.py` | 敏感路径改动未打标签时 `docs-contract` 红，并列出每个文件与原因 | PR 可删掉这一步；标签由所有者本人打 |
| 显式最小权限 | `verify.yml` / `news-worker.yml` 顶层 `permissions: contents: read` | 不再依赖仓库默认令牌权限；fork PR 的只读语义对同仓分支同样成立 | 不影响已有写权限的人 |
| PR 运行自动取消 | `verify.yml` 顶层 `concurrency` | 同一 PR 的新 push 取消旧 run；master push 不取消，保证每个合并提交都有完整证据 | — |
| 失败信号更可靠 | `docs-contract` 的完整性步骤、`agent-evaluation` 的来源校验 | 见 `scripts/check_surefire_artifacts.py`：跨 job 复用报告必须绑定 commit/run/attempt/SHA-256 | 不能证明测试本身正确 |
| 12 个必需状态检查 + `strict` | 分支保护 | 改门禁的 PR 不能靠少跑 job 合入；head 必须含 base tip | `enforce_admins=false` ⇒ admin 仍可 `--admin` 越过失败的检查 |

**PostgreSQL 端口不改变本模型**（2026-11-30）：#176 换掉了门禁跑在哪套数据库上，
但「谁在保护门禁本身」的答案不变——CODEOWNERS 读基线分支、`ci-change-approved` 需要显式标签、
工作流不能给自己当信任根。端口只多覆盖了三个 PG 专属敏感路径
（`scripts/postgresql/`、`scripts/migration/`、`src/main/resources/db/postgresql/`），
它们决定每个 CI job 连的是哪个库、改了会怎样，敏感度不低于原来的 `.github/` 与 `pom.xml`。

## 4. 残余风险（不作「已解决」声明）

| 风险 | 现状 | 归口 |
| --- | --- | --- |
| 作者＝评审者 | **已接受**（2026-11-30，count 降为 0）：仓库只有一个开发者，门禁改动只剩「显式署名」这一道信号，没有独立第三方 | G5 审批模型（引入第二位协作者后把 count 调回 1） |
| 同名 job 空转 | 必需检查按名字匹配，改 job 内容不会被自动发现；只有人看 diff 才能发现 | `ci-change-approved` 标签；G5 `merge-gate` 用「结果 + 用例数」双向核对 |
| 标签自打 | 所有者给自己打标签，语义是「我已看过」而非「他人批准」 | 审计时按 PR 正文的授权句统计 |
| `actions/*` 用 tag 而非 SHA | 供应链风险（上游 tag 可移动） | G3 评估钉 SHA |
| 工作流默认令牌 | 仓库级设置未显式配置；本仓库已用 job 级 `permissions` 覆盖 | 可选：仓库设置改为 read-only |
| admin 可越过状态检查 | `enforce_admins=false` ⇒ 所有者仍可用 `--admin` 合入红检查的 PR | 可选：`enforce_admins=true`（代价：基础设施抖动时没有例外路径） |

## 5. 不做什么

- 不注册第二个账号伪造「独立批准」。
- 不在 G1 改分支保护、ruleset、`enforce_admins`、审批数量。
  **例外一（2026-11-30，所有者决定）**：审批数量从 1 降到 0，目的是让单维护者仓库里的作者
  能正常合并自己的 PR。
  **例外二（2026-11-30，所有者决定）**：把已弃用的 `frontend` 移出必需上下文（23 → 22）。
  **例外三（2026-11-30，所有者决定）**：门禁收敛，必需上下文 22 → 12——九个带库套件合成一个
  `db-suites`，`issue24-evaluation` 改名 `agent-evaluation`，`vector-migration-drill` 与
  `watchdog` 移出必需项（前者改成手动触发，后者只跑研究线回归）。
  这条线自 2026-11-10 起 deprecated，却仍在给每个 PR 当门禁、每个 PR 白烧约 54 秒；
  它仍然**每个 master 合并都跑**（master push 不收缩），只是不再挡 PR。
  `strict`、其余必需上下文、`enforce_admins=false`、禁止 force push / 删除分支等保护项原样保留。
- 不建独立治理平台；上述能力全部由 GitHub 原生机制 + 两个小脚本组成。
- 不声称「加了 CODEOWNERS 就解决了单维护者下的门禁篡改」——§4 的残余风险在 G5 之前一直成立。
  2026-11-30 起这条更直白：**CODEOWNERS 在 count=0 下根本不强制**，门禁改动只剩标签闸门。
