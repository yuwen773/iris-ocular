# 轻度关键词层开发集盲审

**状态：142 张图和空白复核表已生成并核验，等待眼科专业复核。**

开发集轻度非增殖性糖网关键词层有 102 张图、97 位患者。224 和 448 各有 84 张判为正常，其中 72 张两者都判为正常，12 张只被 224 判为正常，另有 12 张只被 448 判为正常。全部 102 张进入复核，以覆盖持续误判及两个改变方向。

另选 40 张对照图，来自中度关键词层和正常标签各 20 张。中度层包括至少一组判为正常的 10 张，以及至少一组判为糖网且两组均未判为正常的 10 张。正常层包括至少一组判为糖网的 10 张和两组都判为正常的 10 张。每张对照图来自不同患者，且与轻度层患者无交集。按固定种子 42 的图像路径哈希选择对照并排序。对照组是目的抽样，原始误判率仍以开发集完整折外预测计算。

## 复核材料

- [复核说明](../../../../algorithm/artifacts/single_eye_top1_v1/runs/mild-keyword-review/review/README.md) · [空白复核表](../../../../algorithm/artifacts/single_eye_top1_v1/runs/mild-keyword-review/review/review.csv) · [盲审图像](../../../../algorithm/artifacts/single_eye_top1_v1/runs/mild-keyword-review/review/images/)
- [生成入口](../../../../algorithm/experiments/single_eye_top1/build_mild_review.py) · [开发集误判审查](diabetes-error-review.md) · [分辨率对照](b0-resolution-comparison.md)

复核者只需使用 `review/` 目录。图像以复核编号命名，复核表含编号、相对路径和空白记录字段。原始清单对应项、分组、模型预测和图像哈希保存在本机 `internal/`。所有 142 个图像已逐一核对源文件 SHA-256；病例全部来自开发集，与留出患者无交集。专业复核返回后按复核编号回连，先检查标注、图像质量和两种预测方向，再确定需要验证的开发集假设。
