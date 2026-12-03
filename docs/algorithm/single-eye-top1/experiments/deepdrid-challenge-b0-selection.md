# DeepDRiD 竞赛集双视图选图的糖网识别比较

**学习型选图在冻结 B0 448 上多识别出 4 只糖网眼，也多误报了 1 只无糖网眼。** 相对固定第一视图和固定像素评分，二类宏 F1 的患者配对区间均包含零。

竞赛集来自作者提交 `56d8af71319803150d0e7b90533e0918c7bf85ee`。逐眼糖网参考取作者的 `Challenge1_labels.xlsx`。400 条标签覆盖 100 位患者的 200 只眼，同眼两个视图等级一致，30 位患者的双眼等级不同。该批图此前用于清晰度比较，本轮提供新糖网端点，属于探索性下游研究。 [作者数据](https://github.com/deepdrdoc/DeepDRiD/tree/56d8af71319803150d0e7b90533e0918c7bf85ee/regular_fundus_images) · [原始数据论文](https://doi.org/10.1016/j.patter.2022.100512)

推理前冻结 B0 448 及学习型排序权重、比较规则和输入。按此前细节复筛排除 2 位竞赛患者；另与 B0 的原开发图和冻结留出图比较，无完全相同文件。4,408 对开发候选和 623 对留出候选中，分别有 69 和 12 对触发 ORB 门槛，按规则保守排除 23 位患者。这些命中表示待核查匹配。共排除 25 位，保留 75 位患者的 150 只眼，其中糖网 81 只、无糖网 69 只。

| 指标 | 固定视图 1 | 固定视图 2 | 像素评分 | 学习型排序 |
| --- | ---: | ---: | ---: | ---: |
| 有糖网→正常 | 19/81 | 20/81 | 20/81 | 16/81 |
| 自动糖网召回 | 55/81 | 54/81 | 55/81 | 59/81 |
| 无糖网→糖网 | 8/69 | 9/69 | 8/69 | 9/69 |
| 二类宏 F1 | 77.30% | 75.96% | 77.30% | 79.33% |

学习型相对固定第一视图，糖网召回增加 4.94 个百分点（患者配对 95% 区间 −2.30 至 +13.25），无糖网误报增加 1.45 个百分点（−3.17 至 +7.25），宏 F1 增加 2.04 个百分点（−2.69 至 +7.06）。相对像素评分，宏 F1 也是增加 2.04 个百分点（−2.00 至 +5.98）。四种方法均以同一批眼为分母；学习型相对第一视图与像素评分的区间按患者配对重采样 2,000 次。共 14 只保留眼为 1 级，证据不足以确认轻度糖网收益。当前结果用于保留和比较研究候选。

- [比较入口](../../../../algorithm/experiments/single_eye_top1/evaluate_deepdrid_challenge_b0.py) · [锁定回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-challenge-b0-selection/locked.json) · [重叠筛查](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-challenge-b0-selection/b0-overlap-audit.json) · [完整结果](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-challenge-b0-selection/result.json)

## 独立复核

子代理从作者标签及归档概率独立重建四种方法、全部混淆矩阵和八个配对区间，并对原图重哈希。发现原入口的重放路径没有核验新增筛查回执和实际图像名单。补充校验已把两个筛查回执与实际概率名单、原结果一起封存；同张数但名单替换的回归检查通过。 [复验入口](../../../../algorithm/experiments/single_eye_top1/verify_deepdrid_challenge_b0.py) · [封存回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-challenge-b0-selection/cohort-verification.json)

按已有细节相关性阈值重筛后，在 196 眼上复算了同一终点。 [复筛结果](deepdrid-challenge-b0-detail-sensitivity.md)
