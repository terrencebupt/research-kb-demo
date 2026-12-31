# 科研知识库 · 同一篇论文，两版结论该引哪一版？

**[完整平台首页](https://terrencebupt.github.io/research-kb-demo/)**　·　[知识库](https://terrencebupt.github.io/research-kb-demo/#/knowledge)　·　[知识健康](https://terrencebupt.github.io/research-kb-demo/#/knowledge-health/analytics)　·　[评测中心](https://terrencebupt.github.io/research-kb-demo/#/operation/evaluations)　·　[问题跟踪](https://terrencebupt.github.io/research-kb-demo/#/operation/evaluations/issues)

P32 将两项研究的六份原件放入完整平台。进入首页，等到「已发布 6 / 6 份」，再点「前往问答」。首次使用会在当前浏览器解析 PDF。无需安装、登录或配置密钥。公开站只做本地核验。请用公开样例，数据保存在当前浏览器。

## 三分钟演示

| 操作 | 核验重点 |
| --- | --- |
| 1. 首页点「查看论文」 | 按研究筛选，穿心莲 4 份、四药联合 2 份。点「加工记录」可核对原件指纹、解析记录和 440 个切片。 |
| 2. 回首页点「前往问答」，输入“正式版说穿心莲组肺炎发生率显著更低吗？” | 正式版 P = 0.112，初稿 P = 0.039。正文提示初稿已撤回，治理状态单独显示。 |
| 3. 展开「对比两版」，依次点 E1、E2、E3 | 对照正式版第 3 页、初稿第 12 页、撤回声明第 1 页。关闭后追问“那 CRP 呢？”核对无变化项。 |
| 4. 进入「知识健康」或从回答点「查看治理记录」 | 对照同一个肺炎发生率问题及两侧原文，可分派、退回、复核。改判后重问，原答仍保留当时的治理状态。 |
| 5. 从主导航打开「评测中心」 | 「关联原答」可对比同题回答。选题集 → 创建任务 → 指定题目 B01 → 开始评测 → 查看评测报告。打开 B01 核对标准、原答、实际跳转目标和执行轨迹。 |
| 6. 在 B01 详情点「演练 E1 错引」 | 跟踪问题 → 登记问题 → 填写操作理由 → 关联变更 → 恢复 E1 并复测 → 人工确认关闭。三次匹配数依次为 3/3、2/3、3/3。模拟故障只改副本。 |

[P32 逐题记录](docs/research/p32/P32逐题回归记录.md)　·　[P32 验收记录](docs/research/p32/P32全站验收与交付记录.md)　·　[历史验收](docs/research/final-acceptance.md)　·　[系统架构](docs/research/architecture.md)

原 20 题 19/20，已调试扩展 50 题 50/50。冻结标准保留 A01 标注争议。引用正确 138/139，原文落点 147/147，版本不符 0/66。历史错题 8 道是子集。本次没有调用付费模型，分数仅说明已知样本的本地回归情况。

[原文出处与许可](https://terrencebupt.github.io/research-kb-demo/pdf-credits.html) · [查看复测截图](docs/research/screens/retest.png) · [旧版轻量演示](https://terrencebupt.github.io/research-kb-demo/legacy.html) · [下载单文件示例](https://github.com/terrencebupt/research-kb-demo/raw/refs/heads/main/examples/paper-demo.html)

## 怎样区分错引与标注遗漏

- **错引**。回答声称使用正式版，实际证据却来自预印本。系统逐条核对稿别、实际链接、文件与修订、页码、证据行、研究终点和数值。相同版本内引错行也会失败，单独归因。
- **标注遗漏**。A01 的额外观点是预印本第 21 页的 aRR 0.62（95% CI 0.33 至 1.18）。[补充标注](docs/research/supplement-v1.json)仅在版本、组别、事件数、指标和原文都满足条件，且其余必答观点独立通过时生效。冻结成绩保留 69/70 与 138/139，补标复核为 70/70 与 139/139。
- **范围限制**。自由提问核验现有引用，回归题另检查应答观点是否齐全。70 题来自两项已知研究。公开网页的即时评测、归档的 DeepSeek 回归和历史模型抽测分别记录。

## 一次问答，三处证据

**问：四药联合能显著降低 28 天死亡率吗？**

**答：需要区分统计指标。** 正式版的生存分析报告 HR 0.53，95% 置信区间不含 1。正式版的绝对风险差和预印本的调整后风险差区间都包含 0。不能把 HR 的显著性套用到绝对风险差上。

| 对应版本 | 论文报告的结果 | 核验原件 |
| --- | --- | --- |
| 正式版 | HR 0.53，95% CI 0.29 至 0.96 | [第 3 页，生存分析结果](https://pmc-oa-opendata.s3.amazonaws.com/PMC8686571.1/PMC8686571.1.pdf#page=3) |
| 正式版 | RD −0.08，95% CI −0.20 至 0.05 | [第 8 页，绝对风险差](https://pmc-oa-opendata.s3.amazonaws.com/PMC8686571.1/PMC8686571.1.pdf#page=8) |
| 预印本 v1 | aRD −0.07，95% CI −0.17 至 0.04 | [第 21 页，Table 2](https://www.medrxiv.org/content/medrxiv/early/2021/07/10/2021.07.06.21260085.full.pdf#page=21) |

这是统计口径变化。再看「穿心莲提取物」，同一终点的 P 值从[初稿的 0.039](https://www.medrxiv.org/content/medrxiv/early/2021/07/11/2021.07.08.21259912.full.pdf#page=12)变成[正式版的 0.112](https://cdn.fortunescholar.org/articles/efficacy-and-safety-of-andrographis-paniculata-extract-in-patients-with-mild.pdf#page=3)。[撤回声明](https://www.medrxiv.org/content/medrxiv/early/2021/08/05/2021.07.08.21259912.full.pdf#page=1)单独说明初稿状态。以上仅用于文献核验。

## 怎样发现引错版本

在[轻量版](https://terrencebupt.github.io/research-kb-demo/legacy.html)的「错引测试」选择 **保留正式版标签，链接跳到预印本**，点击「注入错误」。左侧 HR 数值和正式版标签不变，右侧实际出处变为预印本第 21 页。评分器报告「跳转目标错误」。点击「恢复正确引用」可对照。另有跨版、同版错指标、同表错行、漏撤回和缺引用五种测试。[查看六种错误的实际输出](examples/cli-output.txt)

真实入库评测还会检查文件指纹、修订、解析批次、页内位置、指标和数值。一个观点用到多个原文行时，会分别核对每个落点。

| 2026-12-28 归档实测 | 结果 | 如何理解 |
| --- | ---: | --- |
| 固定证据回归 | 70/70 | 已整理证据，跳过 PDF 解析与关联 |
| 真实 PDF 入库回归 | **69/70** | 2 项研究、6 份原件，人工确认关联后运行 |
| 版本不符题数 | 0/70 | 本轮未检出跨版错引 |
| 原文跳转目标一致 | 147/147 | 程序检查目标与锚点，不代表所有观点都通过评分 |
| 严格引用核验 | 138/139 | A01 多给出的预印本 aRR 有来源，冻结标注未收录，保留扣分 |

2026 年 12 月 28 日的归档回归中，66 题调用 DeepSeek，4 题在本地澄清或拒答。模型选择和排序证据，系统保留必要出处。P32 的本地核验结果见本文开头。另选一篇新论文，首次仅通过 1/4，改进解析后同题复测 4/4。[查看失败分析及复跑方法](docs/research/p6-report.md)

## 运行与开发

**P23 历史入口**　[科研论文助手](https://terrencebupt.github.io/research-kb-demo/)使用统一会话。进入[评测工作区](https://terrencebupt.github.io/research-kb-demo/#/agent/evaluations)发布题集、执行任务。正式点踩、失败轮次和批量错题可进入[问题跟踪](https://terrencebupt.github.io/research-kb-demo/#/agent/evaluations/issues)。上方截图来自此前版本。

**命令行示例**　用 Node.js 24 在项目根目录运行 `node scripts/paper-example.mjs`。无需安装依赖，可查看两个案例、缺证据时的回答和六类错误检测。[实际输出](examples/cli-output.txt)

**完整平台**　使用 Node.js 24 和 npm 11，首次安装通常需要联网。

```sh
# P32 源码在开发分支，main 保持原版本。
git clone --branch feat/research-delivery-p12 https://github.com/terrencebupt/research-kb-demo.git
cd research-kb-demo
npm ci
node scripts/fetch-originals.mjs
npm run dev
```

打开本机 [平台首页](http://127.0.0.1:5173/)。本地查看 PDF 高亮可先执行 `node scripts/fetch-originals.mjs`，从演示站点下载并校验六份原件至 `artifacts/integration`。遇到指纹不符会停止，保留已有文件。也可用「选择本地 PDF」逐份核验。

**使用 DeepSeek**　将密钥填入项目根目录的 `.env.research.local`（变量名 `DEEPSEEK_API_KEY`），重启本机服务。在公开示范库顶部选择「DeepSeek 核验」，再提问。模型选择并排序证据，系统按原文组装回答。服务异常会显示「本地降级」。刷新历史读取已保存的回答与执行记录，不重新请求模型。自建库的评测从「评测中心」进入，调用失败单独计入。模型请求会产生费用。

**自行上传论文**　从首页「从空库上传」开始。

1. **上传与发布**　使用演示身份「甲」提交库名称，进入「论文版本 → 上传论文」。将[研究 A 的两份 PDF](docs/research/p7-demo.md#原件清单)分别作为独立文档上传，确认解析并发布，保留两版原文。
2. **版本关联与冲突治理**　在「论文版本」核对 DOI、试验号和作者，到「冲突治理」对照指标与原文。关联不确定时由人工复核。
3. **提问与追溯**　在「科研问答」选本地核验，提问“四药联合能显著降低 28 天死亡率吗？”，点击各条「核验原文」。再问“只给出预印本的调整后风险差和区间。”检查引用范围。
4. **评测与复盘**　在「评测中心」绑定自建库，发布题集，先跑 A03 单题。完整 70 题需两项研究的六份匹配原件和人工关联。[逐题结果](docs/research/p6-results.json) · [运行指南](examples/README.md)

默认本地运行，数据保存在当前浏览器和端口的 IndexedDB。可选 DeepSeek 需在服务端的 `.env.research.local` 配置 `DEEPSEEK_API_KEY`。只有选择模型模式并提交后，才会发送问题、候选观点、版本标签和必要摘录。请勿提交密钥、私有文件或无权外发的内容。

| 开发任务 | 命令或入口 |
| --- | --- |
| 重新生成单文件示例 | `npm run build:example` |
| 类型、规范与测试 | `npm run typecheck`、`npm run lint`、`npm run test:unit`、`npm run test:research` |
| 构建与生产预览 | `npm run build` 后运行 `npm run preview` |
| Pages 构建 | `npm run build:pages`，有匹配原件时再执行 `node scripts/stage-pages.mjs` 和 `node scripts/verify-pages.mjs`。仅部署生成的 `dist-pages/` |
| 浏览器回归 | 构建后执行 `npx playwright install chromium --only-shell`，再运行 `PW_CHANNEL=headless-shell AIS_PAPER_DIR=artifacts/integration node scripts/regress-platform.mjs`（先准备六份原件） |
| 公网验收 | `node qa/pages.mjs` 使用 Playwright 直接检查公开页面 |
| 原知识库平台 | [技术方案](docs/03-技术方案文档.md) · [演示手册](docs/05-演示说明.md) · [数据约定](docs/02I-全站数据与状态约定.md) |
| 历史独立版与验收 | [独立版运行说明](docs/research/README.md) · [分阶段验收范围](docs/research/integration-acceptance.md) |

第三方名称、标识和素材归各自权利人所有。项目未授予开源许可，公开分发或商用前需另行确认授权。
