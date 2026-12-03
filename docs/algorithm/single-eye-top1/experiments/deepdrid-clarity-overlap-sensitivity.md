# 学习型清晰度排序的近重复筛查敏感性

在已有竞赛结果之后，固定原有感知哈希和配准筛查，不调整排序器。竞赛集 400 图逐一与作者训练 1,200 图、已经分析的作者验证 400 图比较。两边原文件 SHA-256 没有重叠，与主评估一致。感知哈希距离不超过 8 的配准候选达到至少 12 个 ORB 内点时，保守排除整位竞赛患者。筛查规则在本次扫描前锁定。

训练图命中 7,313 对感知哈希候选，其中 749 对达到配准阈值。已见验证图对应 2,502 对和 279 对。合计有 87 位竞赛患者触发这条规则。配准命中只说明需要进一步查验，87 是规则触发人数。

保守排除后，剩余 13 位患者的 52 张图。作者清晰度不同的非同分对剩 16 对、来自 12 位患者。固定第一视图、固定像素评分和学习型排序分别选对 5、9、9 对。学习型与固定像素评分差值为 0，患者配对 95% 区间为 -26.32 至 +33.33 个百分点。这是事后敏感性分析，样本过少，无法独立确认学习型排序的增益。

- [敏感性分析入口](../../../../algorithm/experiments/single_eye_top1/audit_deepdrid_ranker_overlap.py) · [锁定回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-clarity-near-duplicate/locked.json) · [重叠筛查结果](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-clarity-near-duplicate/overlap-audit.json) · [敏感性结果](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-clarity-near-duplicate/result.json)

## 独立复核

子代理只读重扫复现了全部筛查计数，独立重建了 16 对的三种选图结果及患者配对区间。

进一步引入由既有人工复核确定的对齐细节相关性，作为另一项敏感性分析。 [细节复筛](deepdrid-clarity-detail-sensitivity.md)
