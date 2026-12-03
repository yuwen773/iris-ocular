# B0 224 与 448 等权融合的开发集验证

**保留 448 单模型作为开发集对照。** 等权融合增加了糖网判为正常的数量，也降低了宏 F1，未满足锁定的推进条件。

在同一批 3,685 张开发图、2,122 位患者上，按图对齐 B0 224 与 448 的五折折外概率。每个类别取两模型概率的算术平均，再取最大类别。比较规则、三项推进条件和统计方法在计算结果前保存至锁定回执。使用相同的患者分折，无额外训练、加权搜索或留出集推理。

| 指标 | 224 | 448 | 等权融合 | 融合 − 448（百分点） | 患者配对 95% 区间（百分点） |
| --- | ---: | ---: | ---: | ---: | ---: |
| 糖网→正常 | 179/370 | 167/370 | 176/370 | +2.43 | -0.28 至 +5.26 |
| 糖网召回 | 114/370 | 162/370 | 149/370 | -3.51 | -6.68 至 -0.77 |
| 正常→糖网 | 187/2239 | 79/2239 | 78/2239 | -0.04 | -0.76 至 +0.71 |
| 八类宏 F1 | 53.07% | 63.08% | 62.37% | -0.71 | -1.93 至 +0.36 |

糖网→正常和宏 F1 的点估计未通过，两项区间均跨 0。正常→糖网通过点估计条件，少 1 张。轻度关键词层的糖网→正常由 448 的 84/102 增至融合的 91/102，糖网召回由 12/102 降至 7/102。中度层糖网→正常为 79/215 与 80/215，糖网召回为 111/215 与 107/215。

区间按患者配对重采样 2,000 次，种子 42。开发集关键词标签的眼科专业复核待回收。历史 224 和 448 折外概率各来自一个训练种子，区间反映对患者抽样的敏感性。各折验证图也用于选择该折最佳训练轮数，结果用于开发集内部比较。后续 320 单模型实验用于检验一次推理下的分辨率折中，原冻结留出结果继续归档。

## 复现

在原实验工作树的 PowerShell 7 中运行以下命令。

```powershell
$a = './algorithm/artifacts/single_eye_top1_v1'
& "$a/.venv/Scripts/python.exe" -B -u './algorithm/experiments/single_eye_top1/evaluate_b0_oof.py' lock fusion --artifacts $a
if ($LASTEXITCODE -ne 0) { throw 'Failed to lock development comparison' }
& "$a/.venv/Scripts/python.exe" -B -u './algorithm/experiments/single_eye_top1/evaluate_b0_oof.py' evaluate fusion --artifacts $a
```

- [入口](../../../../algorithm/experiments/single_eye_top1/evaluate_b0_oof.py) · [锁定回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-fusion-oof/locked.json) · [逐图预测](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-fusion-oof/predictions.csv) · [完整统计](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-fusion-oof/result.json)

## 独立复核

子代理独立重建 3,685 条候选预测、五折混淆、全部患者配对区间、关键词分层和推进条件，结果与归档一致。复核还核对了五折权重、概率、协议和结果哈希，以及开发与留出患者隔离。结论为实验通过复核、融合候选暂不推进。
