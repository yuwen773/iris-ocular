# MFIDDR 公开样例 B0 双视图验证

这一轮使用此前核验过的 MFIDDR 官方公开样例，在 RTX 4060 Laptop GPU 上实际跑通冻结 B0 的 448×448 推理和双视图比较。训练、测试示例分别有 6 位患者、12 只眼。每只眼按作者标签表读取 `id1`、`id2`，共将 48 张图送入模型，每图得到 8 个类别概率。其余公开图像为同眼的另外两个视野。

沿用 DeepDRiD 的固定权重、预处理和学习型选图器。五种已有策略均覆盖两个分割中的每只眼，包括固定第一视图、固定第二视图、像素清晰度选图、学习型选图和两图等权融合。两个分割的 16 项患者配对区间均可计算，重复运行得到相同的概率字节哈希。

回执仅保存运行覆盖、输入版本和输出哈希。公开样例用于验证流程，完整外部队列仍为 `NOT_RUN`。获得官方影像后，需核对实际交付文件、筛查与 B0 训练及留出样本的重叠，并用独立测试分割评估双视图策略。

- [运行入口](../../../../algorithm/experiments/single_eye_top1/run_mfiddr_b0_smoke.py)
- [锁定回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/mfiddr-public-b0-smoke/locked.json)
- [GPU 运行回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/mfiddr-public-b0-smoke/result.json)
- [公开样例预检](mfiddr-sample-preflight.md)

## 独立复核

子代理直接从官方样例 ZIP 和 CSV 重建眼对并独立执行 CUDA 推理。两个分割的概率指纹完全一致，五种决策覆盖及每组 16 项患者配对区间均复算通过。复核确认样例、权重、选图器和预处理与冻结来源一致。五种策略的实现与 DeepDRiD 归档逐项一致，正式版接入时应复用同一实现，减少后续维护偏差。

