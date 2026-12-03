# 单眼八类 Top‑1 算法专题

这里集中记录单检算法的讨论、调研和实验。每次上传一张眼底图，目标是预测这只眼标注的一个主要类别。

- [讨论与决策](decisions.md)记录已确认的目标、标签规则和待定问题。
- [模型调研](research/model-candidates.md)收录候选模型、相关项目和论文，以及首轮实验建议。后续调研放在 `research/`。
- [A07 EYE_detect 参赛方案参考](research/a07-eye-detect-reference.md)记录学长学姐团队的实现、报告指标和本项目可验证的做法。
- [实验记录](experiments/README.md)记录每次实验的配置、状态、结果和产物位置。后续实验记录放在 `experiments/`。

## 数据与代码入口

- [单眼候选标签规则 v1](../../../algorithm/datasets/single_eye_top1_v1.json)固定关键词映射和来源哈希。
- [本地冻结样本清单](../../../algorithm/artifacts/single_eye_top1_v1/manifest.csv)与[划分统计](../../../algorithm/artifacts/single_eye_top1_v1/summary.json)由当前工作树保存在 Git 忽略的 `algorithm/artifacts/` 下。后续运行的预测、日志与权重可放到同一专题的 `runs/<运行名>/`。
- [现行单检推理入口](../../../algorithm/grpc_server.py)和[历史实验代码](../../../algorithm/p1/)供查阅和复用。
