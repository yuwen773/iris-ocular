# DeepDRiD 竞赛集糖网比较的配准细节复筛

**复筛后保留了 98 位患者、196 只眼。** 学习型选图比固定第一视图多识别出 5 只糖网眼，并多误报 1 只无糖网眼。宏 F1 高 2.20 个百分点，患者配对区间仍包含零。

对原先的 B0 重叠筛查补做对齐高频细节相关性。阈值 0.335995 来自此前已经人工核对的 25 对图像，沿用[既有细节复筛协议](deepdrid-clarity-detail-sensitivity.md)。推理前锁定阈值、原始筛查及校验回执、冻结 B0 和冻结排序器。复现了原先 4,408 对开发候选、623 对留出候选及其各自 69、12 对 ORB 命中；未发现完全相同文件，也没有命中细节阈值。此处的阈值源自有限的校准样本，筛查结论限于可检测的重叠。

仍排除先前学习型排序器细节复筛标记的 2 位竞赛患者。筛查后，将图像和排除记录另行封入队列锁。四种策略复用冻结 B0 以及先前确定的选图分数，按同一眼计分。与原 150 眼分析共用的 300 张图，其 B0 最高概率类别全部一致，概率最大绝对差为 0.00005126。

| 指标 | 固定视图 1 | 固定视图 2 | 固定像素评分 | 学习型排序 |
| --- | ---: | ---: | ---: | ---: |
| 有糖网→正常 | 25/100 | 25/100 | 25/100 | 21/100 |
| 自动糖网召回 | 64/100 | 65/100 | 66/100 | 69/100 |
| 无糖网→糖网 | 10/96 | 10/96 | 10/96 | 11/96 |
| 二类宏 F1 | 76.23% | 76.77% | 77.31% | 78.43% |

学习型相对固定第一视图，糖网召回高 5.00 个百分点（患者配对 95% 区间 −1.04 至 +11.70），宏 F1 高 2.20 个百分点（−1.87 至 +6.62）。相对像素评分，宏 F1 高 1.11 个百分点（−2.24 至 +4.46）。两项区间按患者配对重采样 2,000 次。复筛重用了同一竞赛集，属于事后敏感性分析；本轮保留的 1 级眼有 18 只，轻度收益及跨队列疾病识别收益仍未确认。

- [细节复筛入口](../../../../algorithm/experiments/single_eye_top1/audit_deepdrid_challenge_b0_detail.py) · [规则锁](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-challenge-b0-detail-sensitivity/locked.json) · [队列锁](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-challenge-b0-detail-sensitivity/cohort-lock.json) · [重叠复筛](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-challenge-b0-detail-sensitivity/detail-screen.json) · [完整统计](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-challenge-b0-detail-sensitivity/result.json)

## 独立复核

子代理核对锁定、队列、概率和来源校验，独立重建 196 眼、四法混淆矩阵、共享 300 张图的预测及八项患者配对区间，均与归档一致。
