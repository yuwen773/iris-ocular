# B0 448 水平翻转推理的开发集验证

**保留原图单次推理为 448 开发集对照。** 翻转平均提高了宏 F1，但糖网→正常和正常→糖网的计数都增加，未达到锁定的推进条件。

复用 448 方案原有五折检查点和 448 解码缓存。使用归档中的原图八类概率，再对同一验证图做一次水平翻转并推理。逐图对两组概率等权平均，取概率最大的类别。训练阶段已使用随机水平翻转，本次固定检查点和训练设置，研究推理阶段多一遍翻转的影响。规则、源回执和代码哈希在推理前锁定。

| 指标 | 448 原图 | 448 原图与翻转平均 | 平均 − 原图（百分点） | 患者配对 95% 区间（百分点） |
| --- | ---: | ---: | ---: | ---: |
| 糖网→正常 | 167/370 | 170/370 | +0.81 | -1.32 至 +2.94 |
| 糖网召回 | 162/370 | 165/370 | +0.81 | -1.56 至 +3.05 |
| 正常→糖网 | 79/2239 | 80/2239 | +0.04 | -0.48 至 +0.57 |
| 八类宏 F1 | 63.08% | 64.06% | +0.97 | +0.08 至 +1.91 |

轻度关键词层糖网→正常由 84/102 增至 85/102，糖网召回由 12/102 降至 11/102。中度层对应 79/215 至 81/215、111/215 至 113/215。报告使用 3,685 张开发图、2,122 位患者，按患者配对重采样 2,000 次，种子 42。各折验证图也曾用于选择该折最佳训练轮数，这次比较用于开发集内部筛选。留出预测仍归档，未参与这次推理或候选选择。

## 复现

在原工作树的 PowerShell 7 中运行。

```powershell
$a = './algorithm/artifacts/single_eye_top1_v1'
$images = 'D:/Work/code/eye-diagnosis/algorithm/datasets/DataSet/Training_Dataset/Training_Dataset'
$entry = './algorithm/experiments/single_eye_top1/evaluate_b0_flip_oof.py'
& "$a/.venv/Scripts/python.exe" -B -u $entry lock --artifacts $a --images $images
if ($LASTEXITCODE -ne 0) { throw 'Failed to lock flip comparison' }
& "$a/.venv/Scripts/python.exe" -B -u $entry evaluate --artifacts $a --images $images
if ($LASTEXITCODE -ne 0) { throw 'Failed to evaluate flip comparison' }
```

- [入口](../../../../algorithm/experiments/single_eye_top1/evaluate_b0_flip_oof.py) · [锁定回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-flip-oof/locked.json) · [运行日志](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-flip-oof/run.log) · [逐图预测](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-flip-oof/predictions.csv) · [完整结果](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-flip-oof/result.json)

## 独立复核

子代理独立重建了 3,685 条逐图等权预测、每折混淆、两组患者配对区间及关键词分层。代码、协议、权重、缓存与逐折概率均与回执相符，开发和留出患者零重叠。复核通过，翻转候选未达到推进条件。
