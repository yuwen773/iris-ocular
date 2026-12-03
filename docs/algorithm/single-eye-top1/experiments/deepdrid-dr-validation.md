# 独立糖网专项验证

## 本地验证目录的来源

本地验证目录包含 501 位病例的提交模板和 1,002 张图。图像路径与模板逐行匹配。说明指定参赛者填写预测结果，第一例仅供演示。类别列只有这一例有值，因此没有可用于计分的参考真值。

按原文件 SHA-256 核对，本地验证图有 178 张与当前开发清单的图像完全一致，36 张与冻结留出清单的图像完全一致。提交模板 ID 列中的字面患者编号也分别重叠 341 和 60 个。它不满足本轮独立评估的数据条件。本机轻度关键词盲审表的 142 行目前均为空。 [本地清查回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/independent-validation-preflight/local-inventory.json)

## 作者发布的 DeepDRiD

选取 DeepDRiD 常规眼底图的官方验证目录。数据固定在作者仓库提交 `56d8af71319803150d0e7b90533e0918c7bf85ee`，仓库声明 CC BY-SA 4.0。目录包括 100 位患者、400 张图以及作者提供的逐眼糖网分级和图像质量标记。组织方将同一患者的影像分组，统计按患者重采样。 [作者仓库](https://github.com/deepdrdoc/DeepDRiD/tree/56d8af71319803150d0e7b90533e0918c7bf85ee) · [原始数据论文](https://doi.org/10.1016/j.patter.2022.100512)

主要分析使用作者的质量标记为 1、具有 0–4 逐眼糖网分级的图像。次要分析使用全部符合分级条件的图像。0 级操作化为无糖网，1–4 级为有糖网。比较冻结 B0 448 的原图推理、全部分歧转复核、带置信度筛选的转复核。转复核的图继续计入原分母，在二类宏 F1 和糖网召回中按自动判读未完成处理。区间按患者配对重采样 2,000 次。

外部数据提供的是糖网分级。本轮的二类宏 F1 与前面的八类宏 F1 分属两套端点。图像重叠筛查对原 4,340 张图和外部图逐一计算 SHA-256，并用原来的四种感知哈希候选筛查及 ORB 配准。任一对图完全相同，或候选图对的配准内点至少 12 时，排除整个外部患者。受限于不同数据源的去标识编号，图像筛查覆盖可检测的重复，患者无法跨库做身份级核验。

- [数据核验入口](../../../../algorithm/experiments/single_eye_top1/audit_deepdrid_cohort.py) · [比较入口](../../../../algorithm/experiments/single_eye_top1/validate_b0_deepdrid.py)

## 筛查与结果

外部 400 张图的原文件与本项目开发集、留出集没有完全相同的图像。感知哈希筛出与开发集的 3,407 对和与留出集的 535 对候选。其中 65 对和 17 对触发配准排除条件，共涉及 22 位外部患者。该筛查可能保守地排除相似眼底图。排除后，次要分析覆盖 78 位患者的 312 张图，主要分析覆盖 50 位患者的 140 张图。

**两种转复核规则均未显示出比原 448 更好的自动分类表现。** 在主要分析中，它们各少输出 1 个「正常」结果给有糖网的图，但无糖网图误判糖网均保持 6 张。全部分歧策略的自动糖网召回少 4 张，置信度筛选少 2 张。筛选减少了复核量，其二类宏 F1 的配对区间跨 0。

| 主要分析指标 | 原 448 | 全部分歧 | 置信度筛选 | 筛选 − 原 448（95% 区间，百分点） |
| --- | ---: | ---: | ---: | ---: |
| 有糖网→正常 | 10/102 | 9/102 | 9/102 | -0.98（-3.19 至 0.00） |
| 自动糖网召回 | 82/102 | 78/102 | 80/102 | -1.96（-6.52 至 0.00） |
| 无糖网→糖网 | 6/38 | 6/38 | 6/38 | 0.00（0.00 至 0.00） |
| 二类宏 F1 | 78.71% | 74.88% | 77.78% | -0.93（-3.24 至 +0.76） |
| 转复核占比 | 0/140 | 9/140 | 4/140 | +2.86（0.00 至 +6.52） |

全部分歧策略的二类宏 F1 差值为 -3.84 个百分点（95% 区间 -7.19 至 -1.01）。次要分析的原 448、全部分歧和置信度筛选的二类宏 F1 分别为 78.00%、74.13%、76.56%，转复核分别为 0、26、12 张。结果支持继续保留单次原图推理作为研究对照。外部比较覆盖糖网与无糖网及自动复核分流，八类表现和真实复核效果仍待独立验证。

- [重叠筛查回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-dr-validation/overlap-audit.json) · [锁定回执](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-dr-validation/locked.json) · [逐图概率存档](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-dr-validation/probabilities.npz) · [完整统计](../../../../algorithm/artifacts/single_eye_top1_v1/runs/deepdrid-dr-validation/result.json)

## 复现

数据留在本机 Git 忽略目录，签出的作者版本及标签文件的哈希均由锁定回执核对。使用带 OpenCV 的 Python 做重叠筛查，既有 CUDA 环境负责推理。

```powershell
$a = './algorithm/artifacts/single_eye_top1_v1'
$d = "$a/runs/independent-validation-preflight/deepdrid"
$original = 'D:/Work/code/eye-diagnosis/algorithm/datasets/DataSet/Training_Dataset/Training_Dataset'
$e = './algorithm/experiments/single_eye_top1'
$audit = "$a/runs/deepdrid-dr-validation/overlap-audit.json"
if (-not (Test-Path -LiteralPath $audit)) {
    & 'D:/programe/anaconda-mini/python.exe' -B -u "$e/audit_deepdrid_cohort.py" --dataset $d --original-images $original --manifest "$a/manifest_reviewed.csv" --out $audit
    if ($LASTEXITCODE -ne 0) { throw 'Overlap check failed' }
}
foreach ($stage in 'lock','evaluate') {
    & "$a/.venv/Scripts/python.exe" -B -u "$e/validate_b0_deepdrid.py" $stage --artifacts $a --dataset $d
    if ($LASTEXITCODE -ne 0) { throw "External comparison stage failed: $stage" }
}
```

## 独立复核

子代理独立重扫两侧图像重叠，重新计算主要和次要组的混淆、二类宏 F1 和 20 项患者配对区间，均与回执一致。外部标签、锁定权重及逐图概率已核对。若原始对照图发生变化，须重新计算重叠筛查。
