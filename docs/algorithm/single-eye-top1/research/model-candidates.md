# 单眼八类 Top‑1 模型调研

当前任务是输入一张眼底照片，预测这只眼标注的主要类别。候选数据通过单眼关键词推导，开发集 3,686 张、留出集 655 张。留出集中正常图占 387/655，高血压性视网膜病变只有 8 位患者。本机检测到 RTX 4060 Laptop GPU，8 GiB 显存。对清单里的 4,341 个图像文件逐个计算 SHA‑256，未发现字节级重复。重编码、裁剪等近重复尚未核对。旧 B4 训练摘要没有可追溯的训练患者清单。

## 与项目接近的研究

- DKCNet 从 ODIR 左右眼关键词拆分患者标签，可以参考它处理标签归属的方式。论文评估的是多标签任务，所报指标和项目的单眼 Top‑1 口径不同。 [论文](https://arxiv.org/abs/2207.07918)
- Havel 的 ODIR 实验使用冻结的 DINOv2 编码器和单眼关键词派生标签，提供了接近本项目的训练参考。其评估将双眼预测合并为患者级多标签结果，指标口径与本项目不同。 [论文第 3 章](https://dspace.cuni.cz/bitstream/handle/20.500.11956/207010/120534995.pdf?sequence=1#page=36)
- 一项七类单眼研究在纠正患者标签广播、来源分辨率捷径等问题后，按患者划分 ODIR，用 RFMiD 做外部验证。修正分析里 ConvNeXt‑Small 有竞争力，具体架构的差异需要结合区间解读。研究还披露了跨患者编号的重复图。可借鉴逐眼标注、近重复检查和患者重采样的评估方法。研究未覆盖本项目定义的「其他」类。 [论文修正分析和表 6–8](https://www.mdpi.com/2075-4418/16/19/3109)
- RETFound 原始研究验证了眼底领域预训练的迁移价值。另一项同时比较 ResNet50、ViT‑Base 和 RETFound 的研究发现，在其完整微调数据设置下，眼病检测性能相近。眼底领域预训练和模型规模在本项目上的收益需要实测。 [RETFound 原始研究](https://www.nature.com/articles/s41586-023-06555-x) · [独立比较研究](https://doi.org/10.1016/j.landig.2026.101031)

## 候选路线

| 候选 | 推荐试法 | 需要回答的问题 |
| --- | --- | --- |
| EfficientNet‑B0 | ImageNet 初始化，轻量微调 | 低开销方案能否达到所需的逐类识别水平。TorchVision 默认规格为 224 输入、约 5.3M 参数、0.39 GFLOPs。 [TorchVision 模型表](https://docs.pytorch.org/vision/main/models) |
| DINOv2 ViT‑S/14 | 冻结图像编码器，缓存特征，训练八类线性头 | 少量标注下，通用自监督特征是否有优势。作者提供冻结特征评估方法，代码和权重采用 Apache 2.0。冻结会降低训练开销，在线推理仍需运行完整编码器。通用预训练数据与本地样本的绝对不重叠尚未证实。 [作者代码与模型](https://github.com/facebookresearch/dinov2) · [模型卡](https://github.com/facebookresearch/dinov2/blob/main/MODEL_CARD.md) |
| DenseNet‑121 | ImageNet 初始化，按与 B0 相同的输入尺寸和微调预算比较 | 已有 ODIR 单眼七类研究实测，可作为有相近任务证据的 CNN 对照。当前仓库训练入口缺少 DenseNet 选项，需补模型构建和分类头。 [七类研究，表 6–8](https://www.mdpi.com/2075-4418/16/19/3109) · [TorchVision 模型表](https://docs.pytorch.org/vision/main/models) |
| ResNet‑50 | ImageNet 初始化，复用现有训练模型构建 | 适合做经典 CNN 对照。当前仓库已有 ResNet‑50 训练入口；纳入对照时用冻结的单眼标签和患者分折。若候选胜出，仍需接入当前固定加载 B4 的 gRPC 服务。 [独立比较研究](https://doi.org/10.1016/j.landig.2026.101031) · [训练入口](../../../../algorithm/train_model.py#L47) |
| ConvNeXt‑Tiny | ImageNet 初始化，轻量微调 | 更现代的 CNN 在同一数据上能否改善少数类。七类单眼论文给出的是 Small 等变体的结果，Tiny 的收益要单测。Tiny 的默认规格约 28.6M 参数、4.46 GFLOPs。 [作者项目](https://github.com/facebookresearch/ConvNeXt) · [TorchVision Tiny](https://docs.pytorch.org/vision/main/models/generated/torchvision.models.convnext_tiny.html) |
| EfficientNet‑B4 | 时间允许时从可追溯初始权重重训 | 提供现有架构的迁移参照，检验更大输入是否有收益。默认规格为 380 输入、约 19.3M 参数、4.39 GFLOPs。不同默认分辨率下的计算量是部署线索，实际延迟需实测。 [TorchVision B4](https://docs.pytorch.org/vision/0.21/models/generated/torchvision.models.efficientnet_b4.html) |
| RETFound CFP | 后续研究对照，先核对具体权重和预训练来源 | Green 论文明确列出 ODIR‑2019 为 Green 和 DERETFound 的预训练来源，两者都需要独立数据验证泛化。Green 仓库采用自定义非商业研究许可。原始 Nature CFP 权重须申请访问，模型卡标明 CC BY‑NC 4.0。 [Green 原文，Methods](https://www.nature.com/articles/s41467-025-62123-z.pdf) · [Green 仓库许可](https://github.com/justinengelmann/RETFound_Green/blob/main/LICENSE) · [Nature CFP 权重模型卡](https://huggingface.co/YukunZhou/RETFound_mae_natureCFP) |

## 建议的首轮实验

1. 先跑 DINOv2‑Small 冻结特征，随后跑 B0 微调。训练、挑权重和任何调参只使用开发集内部的患者隔离划分，可沿用现有开发集分折。两者比较的是完整候选方案，包含预训练来源、骨干和训练方式。如果要单独判断骨干或分辨率的贡献，后续在开发集内固定其余条件再做消融。
2. 固定标签顺序、患者划分、训练图像范围和评估代码，记录各权重的来源、版本、输入尺寸、随机种子和计算成本。在锁定配置后评一次留出集。主指标用 Top‑1 宏平均 F1，同时给逐类召回、混淆矩阵、患者级不确定性区间和样本数。可用始终预测「正常」的 59.1% 留出集准确率作为解释整体准确率的参照。
3. 测训练显存、推理 P50/P95 延迟、内存和权重体积。候选若接近，优先选运行成本更低、少数类召回可接受的方案。如果需要第三个对照，可以先试 DenseNet‑121，利用相近任务的公开证据检验另一种 CNN。若优先复用仓库代码，可以先跑 ResNet‑50。ConvNeXt‑Tiny 仍是可选候选。需要衡量旧架构的替换代价时，再补同数据的 B4 重训。

本轮完成资料和本机文件核对。仍需实验确认适合项目的骨干、输入分辨率和推理成本。关键词派生标签上的留出集成绩只衡量与本次标签规则的一致性。
