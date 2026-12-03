# B0 裁剪检查点反向对照与持续漏判

**保留整图训练的 B0 448 配整图推理。** 裁剪训练模型的糖网→正常在切回整图输入后由 **127/370 升至 202/370**，表明归档裁剪模型的收益依赖其推理输入。整图训练模型两路都判为正常的 **147 张**中，轻度关键词 79 张、中度 65 张。清晰度、亮度和黑边指标未给出稳定的排序，优先核对来源标签和逐眼所见。

## 四种训练与推理输入组合

| 训练输入 | 推理输入 | 糖网→正常 | 糖网召回 | 正常→糖网 | 八类宏 F1 |
| --- | --- | ---: | ---: | ---: | ---: |
| 整图 | 整图 | 167/370（45.14%） | 162/370（43.78%） | 79/2,239（3.53%） | 63.08% |
| 整图 | 裁剪 | 175/370（47.30%） | 173/370（46.76%） | 71/2,239（3.17%） | 60.43% |
| 裁剪 | 整图（本轮新增） | 202/370（54.59%） | 123/370（33.24%） | 35/2,239（1.56%） | 56.72% |
| 裁剪 | 裁剪 | 127/370（34.32%） | 201/370（54.32%） | 98/2,239（4.38%） | 65.91% |

固定裁剪训练检查点，从整图换成裁剪输入时，糖网→正常少 75 张（84 张移出、9 张新增），差 **−20.27 个百分点**（患者配对 95% 区间 −25.07 至 −15.29）。正常→糖网多 63 张，宏 F1 上升 9.19 个百分点。糖网候选图的平均糖网分数由 32.54% 升至 52.09%。固定整图训练检查点时，同样换成裁剪输入，糖网→正常反而多 8 张（+2.16 个百分点，区间跨 0）。

因此，旧裁剪模型的糖网收益未保留在整图推理上。裁剪训练配裁剪推理的开发集糖网召回和宏 F1 较高，同时正常→糖网从 79 增至 98。归档模型来自相同的开发折和训练设置，但各自选检查点。这是两套已训练模型对两种输入的响应，训练种子间的稳定性未测量。 [原裁剪训练比较](b0-retina-crop-oof.md) · [整图模型固定检查点对照](b0-fixed-checkpoint-crop-oof.md)

## 147 张持续漏判

统一以整图训练模型的两路结果定义这一组：候选标签为糖网，整图、裁剪两路 Top-1 均为正常。共 147/370 张、130 位患者。其中 129 张实际裁过，18 张原图保持不变。分折为 32/66、30/70、32/76、25/77、28/81，五折均出现这一错误。

| 来源关键词 | 持续判成正常 / 本层图数 | 本层比例 |
| --- | ---: | ---: |
| 轻度非增殖性 | 79/102 | 77.5% |
| 中度非增殖性 | 65/215 | 30.2% |
| 其他糖网关键词 | 3/53 | 5.7% |

把 147 张交叉到裁剪训练模型，整图输入时 124 张仍判正常、12 张改判糖网，裁剪输入时 102 张仍判正常、32 张改判糖网。有 **97 张在四种组合中都判为正常**，其中 58 张为轻度、39 张为中度关键词。整图训练模型在这 147 张上的糖网分数中位数为 3.16%（整图）和 3.70%（裁剪）。

### 图像质量与构图

分层阈值从全部 370 张开发集候选糖网图计算。分子为持续判成正常张数。每行从该指标较低到较高排列，各行各自分箱。分位点相同的样本放在边界较高一档。

| 影像指标 | 第 1 档 | 第 2 档 | 第 3 档 | 第 4 档 |
| --- | ---: | ---: | ---: | ---: |
| 绿色通道清晰度代理 | 28/93 | 43/92 | 32/92 | 44/93 |
| 绿色通道前景动态范围 | 32/91 | 46/89 | 42/93 | 27/97 |
| 绿色通道前景亮度中位数 | 31/88 | 51/95 | 34/94 | 31/93 |
| 绿色通道暗前景比例 | 44/93 | 30/92 | 31/92 | 42/93 |
| 原图近黑像素比例 | 48/93 | 38/91 | 28/91 | 33/95 |
| 眼底定位区域占比 | 30/93 | 30/92 | 39/92 | 48/93 |

近黑比例最低档的持续漏判较多，但在轻度层内比较两端是 29/38 与 17/23，在中度层内是 16/44 与 16/55，分层后差距收窄。清晰度最低档的持续漏判反而少于最高档。眼底占比总体较高的档有更多漏判，轻度和中度层内的方向不稳定。指标复用已有绿色通道特征与开发图元数据，属于像素代理，可能同时受视野内容和图像采集影响。关键词为候选标签来源，不能用这些分层认定疾病分级或确诊漏诊。

## 核验和后续

五个裁剪训练折均用同一检查点、归档整图和裁剪 448 缓存回放。裁剪八类概率逐比特匹配原归档，491 张未实际裁过的图两路也逐比特一致。开发集共 3,685 张，无重训，未读取留出影像、预测或检查点。另从两份逐图 CSV 独立重算四种混淆矩阵、147 张集合、关键词、折与质量分层，复核通过。

先保留现有 448 整图路线，避免混用训练与推理输入。用已有轻度关键词盲审材料覆盖 79 张轻度持续漏判图，避免重复送审。优先核对 97 张在四种输入与模型组合下都判为正常的病例，其中 58 张轻度图已在既有轻度盲审包。48 张分歧盲审仍按原流程等待回传。先确认标签与所见，再决定优先修订标签还是验证保留整图构图的预处理。 [既有轻度盲审](mild-keyword-review.md)

### 97 张持续漏判的逐眼复核

**复核材料齐备，等待评阅回传。** 既有轻度关键词盲审材料覆盖其中 59 张（58 张轻度和 1 张中度对照），沿用原编号。其余 38 张开发集原图随机打散后装入补充 ZIP，只有匿名图像、空白复核表和填写说明。核验了 97 张的编号与源图哈希，并确认这一组与此前 48 张分歧盲审无图像重叠。两份材料按各自的复核编号回收，本机映射负责汇总目标病例。待标注锁定后，再对照归档预测和原始关键词。

- [补充盲审包](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-crop-checkpoint-whole-oof/persistent-miss-audit/blind-review/eye-review-supplement.zip)
- [既有盲审说明](mild-keyword-review.md) · [补充包生成脚本](../../../../algorithm/experiments/single_eye_top1/build_persistent_dr_blind_review.py)

### 分析命令

```powershell
$artifacts = 'algorithm/artifacts/single_eye_top1_v1'
$images = 'D:/Work/code/eye-diagnosis/algorithm/datasets/DataSet/Training_Dataset/Training_Dataset'
& "$artifacts/.venv/Scripts/python.exe" -B -u 'algorithm/experiments/single_eye_top1/evaluate_b0_crop_checkpoint_whole.py' --artifacts $artifacts
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& "$artifacts/.venv/Scripts/python.exe" -B -u 'algorithm/experiments/single_eye_top1/analyze_b0_persistent_dr_misses.py' --artifacts $artifacts --images $images
```

- [反向对照脚本](../../../../algorithm/experiments/single_eye_top1/evaluate_b0_crop_checkpoint_whole.py) · [分层分析脚本](../../../../algorithm/experiments/single_eye_top1/analyze_b0_persistent_dr_misses.py)
- [反向对照回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-crop-checkpoint-whole-oof/result.json) · [反向对照逐图预测](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-crop-checkpoint-whole-oof/predictions.csv)
- [四组合与分层回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-crop-checkpoint-whole-oof/persistent-miss-audit/result.json) · [370 张逐图分析](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-crop-checkpoint-whole-oof/persistent-miss-audit/development-dr-images.csv) · [结果图](../../../../algorithm/artifacts/single_eye_top1_v1/runs/b0-crop-checkpoint-whole-oof/four-conditions-and-misses.png)
