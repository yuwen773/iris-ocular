# B0 448 眼底裁剪留出集验证

**留出集与开发集的方向不一致，候选不满足推进条件。** 同一批 655 张冻结留出图上，裁剪把正常→糖网从 49 张压到 6 张（区间不含 0），但糖网→正常由 24 张升到 28 张，糖网召回与八类宏 F1 的差值区间都跨 0。三条推进判据只通过「正常→糖网不增加」和「宏 F1 不下降」两条，首要判据「糖网→正常减少」未通过。

## 结果

| 指标 | 448×448，6 轮 | 448 裁剪，7 轮 | 裁剪 − 448（百分点） | 患者配对 95% 区间（百分点） |
| --- | ---: | ---: | ---: | ---: |
| 糖网→正常 | 34.29%（24/70） | 40.00%（28/70） | +5.71 | -5.64 至 +17.86 |
| 糖网召回 | 42.86%（30/70） | 45.71%（32/70） | +2.86 | -10.00 至 +14.89 |
| 正常→糖网 | 12.66%（49/387） | 1.55%（6/387） | -11.11 | -14.69 至 -7.65 |
| 所有无糖网判糖网 | 10.94%（64/585） | 2.22%（13/585） | -8.72 | -11.43 至 -6.29 |
| 八类宏 F1 | 57.92% | 59.86% | +1.93 | -2.86 至 +6.66 |

整图准确率由 65.95%（432/655）提高到 75.42%（494/655）。区间由同一批 371 位留出患者配对重采样 2,000 次得到，种子 42。两种配置各用一个训练种子。

对照一侧与归档的 [448 留出结果](b0-448-holdout.md)逐项相同（24/70、30/70、49/387、57.92%），说明本次配对用的就是当时冻结的 448 预测。

逐类召回（448 → 裁剪）：正常 71.6% → 84.5%、白内障 72.5% → 85.0%、其他 55.3% → 74.5%、近视 86.1% → 88.9%、糖网 42.9% → 45.7%、青光眼 43.3% → 43.3%、AMD 68.8% → 65.6%、高血压 30.8%（4/13）→ 0.0%（0/13）。

## 与开发集的方向差异

开发集和留出集在"哪一类错误移动"上给出了相反的结果。

| | 开发集（3,685 张） | 留出集（655 张） |
| --- | --- | --- |
| 糖网→正常 | 167 → 127（区间不含 0） | 24 → 28（区间跨 0） |
| 正常→糖网 | 79 → 98（区间跨 0） | 49 → 6（区间不含 0） |
| 宏 F1 | +2.83 个百分点（区间不含 0） | +1.93 个百分点（区间跨 0） |
| 整图准确率 | — | 65.95% → 75.42% |

一个可能的解释是两份数据本身不同：同样的 448 对照，开发集正常→糖网为 3.53%，留出集为 12.66%，相差三倍多。裁剪把不同画幅的黑边统一掉，可能正好消掉了留出集里那部分导致误报的画幅差异；而在开发集上，它换来的额外细节对正常眼的干扰略多。这只是观察，不是已证实的机制。

两份数据上方向一致的只有：八类宏 F1 都不下降（开发集显著上升，留出集点估计上升、区间跨 0）；高血压召回都下降（开发集 -5.6 个百分点，留出集 0/13）；AMD 召回都略降（-2.0 与 -3.2 个百分点）。

## 执行与复现

留出评估在独立复核通过之后运行。开发集五折最佳轮数为 6、6、7、9、10，取中位数 7，从原始 ImageNet 权重在 3,685 张裁剪后的开发图上重训；检查点重载后对 655 张留出图各推理一次。训练用时 452 秒，PyTorch 峰值已分配显存 5.44 GiB。留出图的裁剪审计：573 张裁剪、81 张不变、1 张回退（`region_not_compact`，保留原图并记录原因），裁剪图被裁面积中位数 39.0%。

```powershell
$artifacts = './algorithm/artifacts/single_eye_top1_v1'
$images = 'D:/Work/code/eye-diagnosis/algorithm/datasets/DataSet/Training_Dataset/Training_Dataset'
$out = "$artifacts/runs/b0-448-retina-crop-holdout"
foreach ($stage in 'lock', 'train', 'evaluate') {
    & "$artifacts/.venv/Scripts/python.exe" -B -u './algorithm/experiments/single_eye_top1/run_b0_retina_crop_holdout.py' $stage --artifacts $artifacts --images $images --out $out
    if ($LASTEXITCODE -ne 0) { throw "Stage failed: $stage" }
}
```

`evaluate` 会校验锁回执、训练回执、检查点、概率存档与逐图 CSV 的哈希；已完成后重复运行只做校验，不重新推理。

- [留出评估入口](../../../../algorithm/experiments/single_eye_top1/run_b0_retina_crop_holdout.py) · [裁剪对照开发集结果](b0-retina-crop-oof.md)
- [锁定回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-retina-crop-holdout/locked.json) · [训练回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-retina-crop-holdout/train.json) · [留出回执与配对统计](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-retina-crop-holdout/holdout.json)
- [逐图预测](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-retina-crop-holdout/holdout-b0.csv) · [概率存档](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-retina-crop-holdout/holdout-probabilities.npz) · [留出裁剪审计](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-retina-crop-holdout/holdout-crop-audit.json)
- [448 留出预测](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-holdout/holdout-b0.csv) · [448 留出回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-448-holdout/holdout.json)

## 结论

裁剪候选在开发集上显著减少糖网漏诊，在留出集上显著减少正常眼误报，但两者互换了方向，没有任何一份数据能同时改善两侧。按既有规则，候选**不满足推进条件**：开发集未通过「正常→糖网不增加」的点估计，留出集未通过「糖网→正常减少」的点估计。

本轮到此归档，不替换现有 448 预处理，也不进入部署验证。下一步若要继续这条线，应先解释开发集与留出集方向差异的来源（画幅分布、正常眼构成），再决定是否调整裁剪边距或检测器；调整后需要重新做开发集五折与留出评估。
