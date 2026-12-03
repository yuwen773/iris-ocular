# HRF 同眼重拍的清晰度外部验证

**在 HRF 的独立重拍配对上，固定像素评分选对全部 14 对，学习型排序在两种输入顺序中合计选对 25/28 次。** 这是小样本的失焦质量比较，端点为作者提供的优质图与低质图标签。 [FAU 数据说明](https://www5.informatik.uni-erlangen.de/research/data/fundus-images/)

从作者网站取得 18 对同眼重拍。综合包和优质、低质分包的同名文件逐字节一致。其中两组优质图跨配对编号完全重复，涉及 4 个配对，评分前整组排除。剩余 28 个图像文件彼此不同，也和已归档的 DeepDRiD 图像无完全相同文件。源压缩包、冻结模型、特征入口和双顺序评分规则均在测量前锁定。两次未生成特征的预检回执保留，分别记录归档文件名解析和源文件重复。

每个配对交换输入顺序运行同一冻结规则。这样固定选第一视图的一致率为 50%，同一眼在区间估计中仍为一整组。用原来的像素评分、原来的学习模型与训练标准化系数，规则遇同分选第一视图。

| 方法 | 两种顺序均对 | 仅一种顺序对 | 两种均错 | 顺序平均一致率 |
| --- | ---: | ---: | ---: | ---: |
| 固定像素评分 | 14 | 0 | 0 | 100.00% |
| 学习型排序 | 12 | 1 | 1 | 89.29% |

学习型减像素评分为 −10.71 个百分点，患者配对 95% bootstrap 区间为 −28.57 至 0.00 个百分点。学习型一致率区间为 71.43% 至 100.00%。像素评分在 14 对内全对，经验 bootstrap 区间退化为 100% 至 100%，样本量仍不足以推断新数据的准确率。HRF 该配对包提供重拍质量标签，此轮只衡量排序的跨来源表现。

- [评估入口](../../../../algorithm/experiments/single_eye_top1/evaluate_hrf_clarity.py) · [原始预检状态](../../../../algorithm/artifacts/single_eye_top1_v1/runs/hrf-clarity-replication/status.json) · [重复预检状态](../../../../algorithm/artifacts/single_eye_top1_v1/runs/hrf-clarity-replication-v2/status.json) · [最终锁定](../../../../algorithm/artifacts/single_eye_top1_v1/runs/hrf-clarity-replication-v3/locked.json) · [结果](../../../../algorithm/artifacts/single_eye_top1_v1/runs/hrf-clarity-replication-v3/result.json)

## 独立复核

子代理重哈希三个发布包和所有成员，确认两个完全重复组、排除四对和归档输入。双顺序计分及 2,000 次患者配对区间均独立复算一致。
