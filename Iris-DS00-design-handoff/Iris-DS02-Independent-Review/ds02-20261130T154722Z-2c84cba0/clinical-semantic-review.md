# R5 · 医学与状态语义审查

方法：先读后端契约源码，再逐条对照 `semantic-color-matrix.csv`（107 行）与 `candidate/index.html` 的实际文案。判据是「界面说的必须等于系统真能做到的」，颜色只是载体。

## 1. 契约对照表

| 语义 | 后端真源（本次复核过的源码） | 候选的处理 | 判定 |
|---|---|---|---|
| 人工复核状态 | `HumanReviewStatus.java:20-25`：PENDING_AI / AI_ONLY / AWAITING_REVIEW / REVIEWED / OVERRIDDEN；类注释明写「不得把 REVIEWED 写成医生复核」 | 矩阵 `human-review` 轴 5 个状态；`reviewed` 的标签是「人工复核已记录 · 资质未核验」，`display_rule` 写明「禁止写成『医生复核』或裸『已复核』；限定语必须同屏可见」 | **一致**，且把最容易被写错的那一条写进了规则 |
| 正式临床复核能力 | `ClinicalReviewQualification.mayWriteFormalClinicalReview()` **恒返回 false**（安全关闭，`SAFE_OFF_REASON` 写明没有资质数据源） | 候选没有任何「已签核 / 审核通过 / 医生确认」文案；reviewed 状态的限定语与之呼应 | **一致**（没有把关闭的能力画成开着） |
| 严重度 | `DiagnosisServiceImpl.java:709`：AI 路径 `severity` 恒为 `NOT_ASSESSED`，注释「不得通过概率或类别启发式伪造」 | 风险轴规则写明 AI 路径显示「未评估」、不填等级；验证页有 3 处「未评估」；`危急` 只出现在「不是产品词」的说明句里 | **一致** |
| 风险词表三套 | 模型 `正常/轻度/中度/严重`；人工 `低风险/中风险/高风险`；Agent `正常/需关注/需尽快就医` | 矩阵规定「一条记录只能出现一套词表，不得同时出现」；验证页的风险徽章是示意数据并带 caption | **一致**（词表边界写成规则而非注释） |
| 诊断类别 | `DiagnosisCategoryEnum.java:8-15`：NORMAL / AMD / CATARACT / DIABETES / GLAUCOMA / HYPERTENSION / MYOPIA / OTHER | 验证页的读数语言提到「八类概率尺」，组件契约按 8 类；没有新增类别 | **一致** |
| 置信度 | 只有标定后才可用；未标定不得把 softmax 当置信度 | 验证页：「未标定时显示 `—`，不把 softmax 当置信度」，置信环标「校准置信度（未标定）」 | **一致** |
| 拒识 | 拒识是独立结果（`Diagnosis` 的拒识原因枚举），不是系统失败 | 独立 `--iris-refusal-*` 灰青轴；规则「不得用危险红；与失败/中止分开陈述；必须给出原因」 | **一致** |
| 归档状态 | `DiagnosisSourceProjection.Archival`：ARCHIVED / ARCHIVED_NOT_PUBLIC / NOT_ARCHIVED / UNKNOWN | 证据轴 4 个归档态 + 「证据不足」；`ARCHIVED_NOT_PUBLIC` 的标签是「已归档（仅非公开地址）」，规则「禁止暗示『未保存』」；`UNKNOWN` 标签「判断失败，不是『没有』」 | **一致**，这条正是 DS-01 P1-5 的整改点 |
| 协作角色 | `CollaborationEvents.java:18`：**4 个**（VISION / EVIDENCE / EXPLANATION / CRITIC） | 候选不渲染协作角色；D-S6 明文「不新增枚举、不把概念稿写成产品功能」 | **一致**（以「不实现」遵守） |
| 虚构能力 | DS-01 C07：无 DICOM、热力图、批量导出、2FA、文献、模型选择、暂停 | 验证页对上述词零命中 | **一致** |

## 2. 轴分离质量

- 十条轴在矩阵里各自有独立的 fill/ink/soft/border/on-fill；A2 断言通过。
- 我另做的「同值分组」复核：17 组同色没有跨轴共享（详见 `token-review.md` §4）。
- 复核轴用自有靛蓝、证据轴用光谱青 + 石墨灰、拒识用灰青、AI 用紫、系统状态用绿/蓝/琥珀/红——五套色族在色相上可区分，且**都不借用品牌钴蓝做语义填充**。
- 特别核对了两个最容易出错的点：
  1. `pending / ai-only` 用中性灰 + 虚线，不用绿色（机器还没做人工动作，用绿色就是谎报）；
  2. `ARCHIVED_NOT_PUBLIC` 用虚线青而不是石墨灰（它是归档，只是地址非公开）。
- 危险操作（`--danger*`）与医学风险（`--iris-risk-*`）在值上分开：破坏性操作用红系，医学「严重」用冻结的 `#A83226` 深红；两者的 ink 不同，不会互相顶替。

## 3. 发现

- **F-07（P3）**：D-S4「`.is-admin` 内禁用 AI 紫」只有文档约定，`.is-admin` 块没有中和 `--iris-ai-*`。当前生产零引用，无现实风险；进入 DS-03 后若管理端出现 AI 标记，会拿到用户端紫色。
- **F-06（P3）**：证据轴 `not-archived` fill 对表面的对比度是 2.98，贴着 3 的边；该轴永远带文字标签，故不构成缺陷，但边界值应在报告里标注。

## 4. 结论

语义层与后端契约逐条对得上，没有虚构能力、没有把安全关闭的能力画成可用、没有把「人工复核」写成「医生复核」。这是本次审查里质量最高的一块。需要跟进的是两条 P3：管理端 AI 轴的技术兜底，以及证据轴边界值的标注。
