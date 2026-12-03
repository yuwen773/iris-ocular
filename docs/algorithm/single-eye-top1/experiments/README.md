# 单检实验记录

当前已完成候选标签冻结、近重复复核、同折验证、正式五折、最终重训和留出集评估。首轮离线选型建议优先保留 EfficientNet‑B0。 [完整结果](first-comparison.md)

首轮对照是冻结 DINOv2‑Small 的八类线性头与 ImageNet 初始化的 EfficientNet‑B0 微调。先核查近重复，再跑同一折验证流程，随后完成五折，锁定配置后各评一次留出集。报告 Top‑1 宏平均 F1、逐类召回与样本数，并记录实际推理成本。 [已确认的执行规则](../decisions.md)

[首轮实施计划](implementation-plan.md)包含阶段通过条件、选型和归档规则。

## 数据核查记录

- 对冻结候选图做感知哈希筛查，用局部特征配准和对照图复核 25 对候选。确认 1 对跨开发集和留出集、7 对跨开发集分折。已剔除跨集重复的 1 张开发图。跨折重复涉及的患者按关联分组进入同一折，其中 5 个患者编号改用组中已有的折。
- 修订后开发集 3,685 张，留出集仍为 655 张且清单内容一致。全部五折均覆盖八类。筛查对常见裁剪和重编码敏感，尚不能排除筛查阈值之外的重复。
- 本地证据见[复核回执](../../../../algorithm/artifacts/single_eye_top1_v1/duplicate_review.json)、[修订清单](../../../../algorithm/artifacts/single_eye_top1_v1/manifest_reviewed.csv)和[修订折表](../../../../algorithm/artifacts/single_eye_top1_v1/fold_assignment_reviewed.csv)。

## 运行记录

RTX 4060 Laptop GPU 上的同折验证已通过。两款模型各训练 1 轮，均成功重载权重，并覆盖同一折全部 718 张验证图。短跑用于验证流程。 [同折运行回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/first-comparison/smoke.json)

每次运行在此目录记录数据和划分版本、权重来源、配置、环境、执行状态、指标及本机产物路径。结果可以同时记录失败和未运行的项目。

开发集糖网误判审查已完成，记录了 60 张样本的来源核对和输入对照。第二轮优先对照 B0 的 224×224 与 448×448 输入。 [审查摘要与本地证据](diabetes-error-review.md)

B0 分辨率对照已完成开发集五折。448×448 提高了糖网召回和宏 F1，糖网→正常的下降幅度仍有不确定性。 [分辨率对照结果](b0-resolution-comparison.md)

B0 448×448 已完成锁定重训与留出验证。糖网召回提高，糖网→正常持平，正常→糖网增加。 [留出集验证结果](b0-448-holdout.md)

B0 448 眼底裁剪对照完成开发集五折与一次留出评估，未满足推进条件。开发集糖网→正常 167 → 127、宏 F1 +2.83 个百分点，但正常→糖网多 19 张；留出集正常→糖网 49 → 6，糖网→正常却 24 → 28。两份数据方向不一致。 [开发集对照](b0-retina-crop-oof.md) · [留出集验证](b0-retina-crop-holdout.md)

B0 448 分布诊断已完成。按留出集宽高比重加权后，开发集正常→糖网仍为 3.52%，留出为 12.66%。保留整图对照，暂停调整现有裁剪。 [分布差异诊断](b0-dev-holdout-distribution.md)

B0 448 固定整图检查点的裁剪输入消融已完成。开发集糖网分数均值上升，糖网→正常增加 8 张，八类宏 F1 下降 2.65 个百分点。 [固定检查点结果](b0-fixed-checkpoint-crop-oof.md)

B0 448 四种训练与推理输入组合已齐全。裁剪训练模型切回整图后糖网→正常由 127 增至 202。整图模型持续漏判以轻度、中度关键词为主。 [反向对照与持续漏判](b0-crop-checkpoint-and-persistent-misses.md)

B0 224、320、448 归档逐图对照已完成。97 张持续漏判图里只有 9 张被较低分辨率判对，两个较低分辨率方案在全开发集都新增了更多误判。 [分辨率逐图对照](b0-resolution-disagreements-oof.md)

轻度关键词层已生成开发集盲审材料，等待眼科专业复核。 [盲审记录](mild-keyword-review.md)

B0 224 与 448 等权融合已完成开发集折外验证，未满足推进条件。 [融合实验](b0-fusion-oof.md)

B0 320 单模型已完成五折和同批图测速，预测表现未满足推进条件。 [320 实验](b0-320-oof.md)

B0 448 水平翻转平均完成开发集折外验证，宏 F1 提高，关键误判条件未通过。 [翻转实验](b0-flip-oof.md)

双向误判代价与匹配续训对照均已完成五折，候选未满足推进条件。 [双向代价实验](b0-pair-cost-oof.md)

单模型正常与糖网分歧转复核已完成离线验证，两种自动误判减少，宏 F1 未满足推进条件。 [分歧转复核](b0-disagreement-review-oof.md)

置信度筛选减少了需要复核的图像，宏 F1 点估计仍未满足推进条件。 [筛选实验](b0-confidence-review-oof.md)

已完成 DeepDRiD 独立糖网专项比较，外部结果支持保留原图单次推理对照。 [外部专项验证](deepdrid-dr-validation.md)

DeepDRiD 质量配对已完成探索性比较，现有标注粒度和样本量不足以决定质量门控。 [视图质量比较](deepdrid-view-quality.md)

DeepDRiD 同眼清晰度配对提示较清晰视图较少把糖网判为正常。 [清晰度配对](deepdrid-matched-clarity.md)

固定像素清晰度评分完成配对验证，未达到推进条件。 [自动评分与选图](deepdrid-sharpness-selection.md)

学习型清晰度排序完成作者竞赛数据测试，一致率达到 69.30%，相对固定像素评分的区间仍跨过 0。 [学习型排序](deepdrid-learned-clarity.md)

学习型排序的近重复敏感性分析已完成。保守筛查触发人数较多，删减结果仍不足以确认增益。 [敏感性分析](deepdrid-clarity-overlap-sensitivity.md)

配准细节复筛后保留 111 个有效配对，重新比较仍未达到学习型排序推进条件。 [细节复筛](deepdrid-clarity-detail-sensitivity.md)

竞赛集新增冻结 B0 的糖网识别回放，学习型选图的收益区间仍含零。 [下游比较](deepdrid-challenge-b0-selection.md)

在独立 HRF 重拍图上完成清晰度排序验证，像素评分按两种输入顺序均选对全部 14 对。 [HRF 外部验证](hrf-clarity-replication.md)

竞赛集糖网比较完成配准细节复筛，扩展到 196 眼，增益区间仍含零。 [复筛比较](deepdrid-challenge-b0-detail-sensitivity.md)

竞赛集 196 眼完成等权概率融合和逐眼变更拆解，融合未增加糖网召回。 [双视图融合](deepdrid-challenge-b0-view-fusion.md)

作者验证集 156 眼复用固定双视图规则，学习型选图和等权融合的糖网召回与误报均增加。 [作者验证集回放](deepdrid-validation-multiview.md)

两份冻结分割完成糖网候选排名审计，第二名在双视图均未报糖网的无糖网眼中也很常见。 [候选排名审计](deepdrid-b0-score-rank.md)

双视图漏判子集完成两种连续糖网分数比较，两批 AUC 区间均包含 0.5。 [漏判分数审计](deepdrid-b0-missed-scores.md)

MFIDDR 完成 96 张公开样例的配对与标签预检，完整外部队列等待官方访问。 [独立队列预检](mfiddr-sample-preflight.md)

MFIDDR 公开样例已跑通 B0 真实 GPU 推理和五种双视图策略，完整外部评估等待官方影像。 [公开样例推理验证](mfiddr-b0-smoke.md)
