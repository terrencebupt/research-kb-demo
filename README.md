# 科研知识库｜同一篇论文，两个版本的结论不同，该引用哪一版？

**[打开在线演示](https://terrencebupt.github.io/research-kb-demo/)**　·　[查看演示版源码](https://github.com/terrencebupt/research-kb-demo/tree/8fbf154a9b5cf5a18b8e594d8a3306765f347afc)　·　[论文原件与许可](https://terrencebupt.github.io/research-kb-demo/pdf-credits.html)　·　[评测中心](https://terrencebupt.github.io/research-kb-demo/#/operation/evaluations)

同一项研究，两版的病例数完全一致，预印本说组间差异显著，正式版却得出不同判断。若助手只检索到旧稿，即使附上真实出处，读者仍可能引用已撤回的结论。

这个 Demo 把版本识别、知识治理、回答引用和离线评测放在同一个知识库平台里。你可以先看助手怎么回答，再点进论文核对，最后模拟一次错误，找出问题发生在哪个环节。

## 第一次打开，建议按这个顺序浏览

建议使用电脑浏览器。无需安装、注册或填写 API 密钥。首次打开时，等首页「公开论文示范库」显示 **已发布 6 / 6 份**，再点 **前往问答**。若导入中断，点「继续导入」。建议在同一浏览器内完成下面的步骤。

### 1. 先体验问答和原文核验（约 1 分钟）

> 正式版说穿心莲组肺炎发生率显著更低吗？

**先看正式版的结论，再逐条点击回答中的引用。** 两组观察到的病例数不同，但正式版没有检出统计学显著差异。对照三份材料，可以看出为什么旧稿的说法不能直接沿用。

| 打开哪份材料 | 核对什么 | 如何使用 |
| --- | --- | --- |
| 正式版，第 3 页 | 穿心莲组 0/29，安慰剂组 3/28，P = 0.112 | 回答当前研究结果。未达显著也不能推断已证明无效 |
| 预印本 v1，第 12 页 | 同样的病例数，P = 0.039 | 解释旧结论从何而来，同时标明该稿已撤回 |
| 撤回声明，第 1 页 | 作者指出原统计分析有误 | 用于确认撤回原因。声明未说明的具体检验方法不作推测 |

再试一次追问，检验助手能否区分不同指标。

> 正式版肺炎发生率比较的 P 值是 0.023 吗？

这里的 0.023 对应第 5 天 CRP 指标。核对时要看表格里的具体行，仅找到同一篇论文还不够。

### 2. 回到知识库，查看版本差异（约 1 分钟）

- **[首页](https://terrencebupt.github.io/research-kb-demo/#/home) → 查看论文**。两项研究共六份材料。打开原文及加工记录，看看同一研究各版如何独立保存。
- **[知识健康](https://terrencebupt.github.io/research-kb-demo/#/knowledge-health/analytics) → 论文复核**。点「公开论文示范库」对应的问题数量，打开肺炎发生率的详情，核对两版证据和处理状态。只浏览无需提交复核。
- **回到问答**。若看到「待确认」，可到治理记录查看人工复核进度。论文已撤回的事实仍应在回答中明确提示。

### 3. 进入评测中心，定位一次错误（约 2 分钟）

1. 在主导航打开 **[评测中心](https://terrencebupt.github.io/research-kb-demo/#/operation/evaluations)**，点「创建任务」→「指定题目」，搜索并勾选 **B01**，点「开始评测」→「查看评测报告」。
2. 点 B01 查看原答、评分依据和「执行轨迹 Trace」。重点看正式版证据有没有被找到、有没有被保留、最终引用打开的是哪份原文。
3. 关闭逐题详情，点「诊断对照 · 8 题」→「跨题分析 · 8 题」。打开「N07 证据筛选」下的 **T02**，再关闭详情并从题目列表选择 **T01** 对照。这些是独立的故障演练，原任务和原始成绩保持不变。

| 演练 | 从 Trace 读到的区别 | 应优先处理 |
| --- | --- | --- |
| T01 | N04 原始召回时就没有正式版主证 | 检查检索范围、查询和召回条件 |
| T02 | N04 找到了，N07 筛选时被排除，N08 因而没有收到 | 检查版本过滤与证据保留规则，再做同题复测 |
| T05 | 关键记录不足，无法证明在哪一步丢失 | 补足记录再跑，暂缓归因 |

想继续试一次修复，可以在 T02 的「问题与复测」中选择「登记演练问题」，保持原复测标准 S1，勾选「放行正式版主证」，填写处理意见后点「执行修改后复测」。对照 N07 和 N08，检查正式版证据是否保留并送达，再核对回答和实际引用。

在 [问题跟踪](https://terrencebupt.github.io/research-kb-demo/#/operation/evaluations/issues) 中查看已登记问题，比较原答和复测结果。首次使用时该列表可能为空。

## 处理思路

| 要解决的问题 | 产品处理方式 |
| --- | --- |
| 如何判断两份材料属于同一研究 | 保留各稿的原文件与修订，结合题名、作者、试验登记号等线索建立关联。依据不足时交给人工复核 |
| 如何区分真实变化与口径变化 | 对齐研究终点、时间窗、分组、分子分母和统计指标。区分数值改变、显著性改变、指标不同及撤回事件 |
| 如何给出可核对的答案 | 优先满足用户指定的稿别与指标，比较时分清现行依据和历史证据。每条引用可查版本、页码和原文，缺少依据时说明限制 |
| 答错之后如何改进 | 从问题理解、召回、筛选、上下文、生成、引用到评分逐步检查，找出最早能被证实的偏差，关联处理记录后另建任务复测 |

**另一个值得试的问题**　「四药联合能显著降低 28 天死亡率吗？」

这个例子考察统计口径。正式版报告的 HR 为 0.53，95% 置信区间为 0.29 至 0.96。绝对风险差为 −0.08，95% 置信区间为 −0.20 至 0.05。两者衡量的对象不同，不能把前者的显著性直接用于后者。

## 演示范围与复现

- **V1.1 体验预览（P51）**。公开站使用浏览器本地规则和预置公开证据，无实时大模型调用。会话、评测和治理记录保存在当前浏览器。仅使用公开示例，请勿上传敏感资料。研究案例仅用于演示文献核验，不构成医疗建议。
- **评测范围**。[原始 20 题](https://github.com/terrencebupt/research-kb-demo/blob/8fbf154a9b5cf5a18b8e594d8a3306765f347afc/docs/research/research-gold.json)与[扩展 50 题](https://github.com/terrencebupt/research-kb-demo/blob/8fbf154a9b5cf5a18b8e594d8a3306765f347afc/docs/research/blind-50.json)均为已知样本。冻结标准下 69/70 通过，A01 保留补充观点的标注争议。26 题存在诊断记录缺口，部分引用仍需人工核对具体表列或图号。独立阅读和新题诊断盲验待完成。该成绩不能代表开放问题准确率。
- **源码说明**。仓库首页提供导览。当前线上版本对应 [P51 源码快照](https://github.com/terrencebupt/research-kb-demo/tree/8fbf154a9b5cf5a18b8e594d8a3306765f347afc)，请按下方命令获取同版源码。默认分支保留较早实现及[历史运行说明](https://github.com/terrencebupt/research-kb-demo/blob/724a593235732ff27bec7bb4daa1c2048d8ed39d/README.md)。
- **验证记录**。[全站回归](https://github.com/terrencebupt/research-kb-demo/actions/runs/52996807593) · [候选包与回退检查](https://github.com/terrencebupt/research-kb-demo/actions/runs/53068928885) · [线上复测](https://github.com/terrencebupt/research-kb-demo/actions/runs/53069336147) · [Pages 发布提交](https://github.com/terrencebupt/research-kb-demo/commit/3a1d03815eb87e07fb2dfd733d406306ffee40bf) · [当前静态包清单](https://terrencebupt.github.io/research-kb-demo/release.json)

<details>
<summary>在本机运行同一版本（Node.js 24）</summary>

```sh
git clone https://github.com/terrencebupt/research-kb-demo.git
cd research-kb-demo
git checkout --detach 8fbf154a9b5cf5a18b8e594d8a3306765f347afc
npm ci
node scripts/fetch-originals.mjs
npm run dev
```

按终端显示的地址打开首页。下载脚本获取六份公开原件并校验文件指纹。只体验网页时无需执行上述命令。

</details>

第三方名称、标识和素材归各自权利人所有。项目未授予开源许可，公开分发或商用前需另行确认授权。
