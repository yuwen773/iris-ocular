# B0 448×448 冻结留出集验证

**保留 448 为离线研究候选，暂缓替换 224 基线。** 同一留出集上，448 的糖网召回从 20/70 提高到 30/70，糖网→正常仍为 24/70，正常→糖网从 19/387 增加到 49/387。八类宏 F1 的差值区间跨 0。

## 结果

| 指标 | 224×224，5 轮 | 448×448，6 轮 | 448 − 224（百分点） | 患者配对 95% 区间（百分点） |
| --- | ---: | ---: | ---: | ---: |
| 糖网→正常 | 34.29%（24/70） | 34.29%（24/70） | 0.00 | -11.11 至 +10.53 |
| 糖网召回 | 28.57%（20/70） | 42.86%（30/70） | +14.29 | +3.03 至 +26.67 |
| 正常→糖网 | 4.91%（19/387） | 12.66%（49/387） | +7.75 | +3.70 至 +11.80 |
| 八类宏 F1 | 55.59% | 57.92% | +2.33 | -2.59 至 +7.82 |

宏 F1 在相同的 655 张图上汇总八类的 F1。准确率从 68.40%（448/655）降至 65.95%（432/655）。区间使用相同的 371 位留出患者配对重采样 2,000 次，种子 42。同一患者的图像随患者一起重采样。

开发集上 448 的正常→糖网比例下降，留出集上该比例上升。留出集糖网召回有所提高，首要观察项糖网→正常的总数持平。两边最终训练轮数分别按各自五折结果锁定，比较的是完整训练配置。患者重采样区间只反映这批固定预测对患者抽样的敏感性，两种配置均只运行一个训练种子。

这一轮衡量冻结关键词标签上的离线表现。轻度关键词层的后续研究沿用开发集折外预测和眼科专业复核。眼科专业复核、外部数据验证和部署验证待执行。

## 执行与复现

448 五折最佳轮数为 6、6、5、7、11。取中位数 6，从原始 ImageNet 权重在 3,685 张开发图上重训。配置沿用批量 32、学习率 0.0003、种子 42、等比例缩放与黑色补边。CUDA 环境为 RTX 4060 Laptop GPU、PyTorch 2.8.0+cu128 与 torchvision 0.23.0+cu128。训练用时 404.6 秒，PyTorch 峰值已分配显存 5.44 GiB。检查点成功重载后用于一次留出推理。

留出名单与复核前一致。2,122 位开发患者和 371 位留出患者无交集。224 的归档预测与冻结清单逐图核对图像路径、患者、左右眼、标签、划分和源关键词，重算混淆矩阵与首轮回执一致。

在原实验工作树的 PowerShell 7 中使用以下命令。评估完成后，`evaluate` 会校验锁定回执、检查点、概率和 CSV 的哈希。只有尚未生成评估完成回执时，入口才会从已保存的概率恢复统计。

```powershell
$artifacts = './algorithm/artifacts/single_eye_top1_v1'
$images = 'D:/Work/code/eye-diagnosis/algorithm/datasets/DataSet/Training_Dataset/Training_Dataset'
$out = "$artifacts/runs/b0-448-holdout"
foreach ($stage in 'lock', 'train', 'evaluate') {
    & "$artifacts/.venv/Scripts/python.exe" -B -u './algorithm/experiments/single_eye_top1/run_b0_holdout.py' $stage --artifacts $artifacts --images $images --out $out
    if ($LASTEXITCODE -ne 0) { throw "Stage failed: $stage" }
}
```

- [留出验证入口](../../../../algorithm/experiments/single_eye_top1/run_b0_holdout.py) · [开发集分辨率对照](b0-resolution-comparison.md) · [运行时原始入口](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-holdout/runner-at-lock.py)
- [锁定回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-holdout/locked.json) · [训练回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-holdout/train.json) · [训练日志](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-holdout/train.log)
- [留出回执及逐类结果](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-holdout/holdout.json) · [448 逐图预测](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-holdout/holdout-b0.csv) · [448 概率存档](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-holdout/holdout-probabilities.npz) · [224 逐图预测](../../../../algorithm/artifacts/single_eye_top1_v1/runs/first-comparison/holdout-b0.csv)

## 独立复核

子代理从归档预测独立复算四项指标和全部配对区间，核对配置、患者隔离、概率及检查点哈希，并用合成 448 输入验证检查点重载。初审发现入口在产物缺失与并发时可能重复执行。修复后 5 项回归通过，独立双进程复验通过，原始产物哈希与修改时间均一致。 [恢复测试](../../../../algorithm/experiments/single_eye_top1/test_run_b0_holdout.py)
