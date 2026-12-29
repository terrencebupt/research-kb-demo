# 科研知识库 Demo 总验收报告

验收日期为 2026-12-29，使用北京时间。范围覆盖原知识库平台、P8–P11 科研功能、P12–P16 修复和上线。适用于面试演示和可复现的工程验证。

[线上科研助手](https://terrencebupt.github.io/research-kb-demo/) · [评测中心](https://terrencebupt.github.io/research-kb-demo/#/knowledge/assistant?view=evaluation) · [平台首页](https://terrencebupt.github.io/research-kb-demo/#/home) · [项目首页](../../README.md) · [旧版备份](https://terrencebupt.github.io/research-kb-demo/legacy.html)

**验收结论**　通过面试演示验收。主分支 16 组浏览器回归 303/303 通过，未跳过任何用例。公网部署后独立复测通过。冻结题集 69/70 通过，A01 保留原判。真实模型做了两轮双题抽测，未重跑整套付费批次。[直接查看逐题结果和实测日志](delivery-results.json)

## 一、验收范围和版本

| 阶段 | 提交 | 本轮验收 |
| --- | --- | --- |
| P12 基线和 A01 | [7a7075d](https://github.com/terrencebupt/research-kb-demo/commit/7a7075d1b066175c718726cd947706bc9fe3a5e8) · [e12f0c0](https://github.com/terrencebupt/research-kb-demo/commit/e12f0c0b1d54c465354f5f269b4caf3d1c38baef) | 247 项单测通过。补充复核和冻结标注分开，新增 16 套浏览器回归执行入口 |
| P13 模型接入 | [5699c72](https://github.com/terrencebupt/research-kb-demo/commit/5699c7262ba4bc64dd2a3d68963e45103fb3271a) | 在本机执行两轮真实调用，每轮两题。验证选证、引用核验、显式降级及取消 |
| P14 Pages 适配 | [715a648](https://github.com/terrencebupt/research-kb-demo/commit/715a64889e0752c0a143e3259f75776733bbbef8) · [首次部署](https://github.com/terrencebupt/research-kb-demo/actions/runs/52434635069) | 完整平台支持子路径和深链刷新，六份 PDF 文件指纹匹配，保留轻量版 |
| P15 全平台回归 | [d28a48a](https://github.com/terrencebupt/research-kb-demo/commit/d28a48aeb7b00ace497f9485bb6004f08cfbf395) · [a345e94](https://github.com/terrencebupt/research-kb-demo/commit/a345e949acc75ccbb5731708e609d6a11b139b6c) · [6f12f5a](https://github.com/terrencebupt/research-kb-demo/commit/6f12f5ad5d8272926b329e7a6551a300a620595f) · [22c5e56](https://github.com/terrencebupt/research-kb-demo/commit/22c5e56294b6ba12bc7518f8b08c2bf58f858581) | 修复智能体 JSON 导入、库设置和算子保存时序、任务提交与刷新时序。增加实站检验及模型服务不可用测试 |
| P16 交付 | [5de654c](https://github.com/terrencebupt/research-kb-demo/commit/5de654c569a75f549c42b5d8794f6366e15f109f) · [Pages 1681734](https://github.com/terrencebupt/research-kb-demo/commit/1681734e3ad1e28d8fb297c764046e6c0e87ec23) | 核验主页、流程、示例、截图、架构和来源许可。对照线上与本地 18 个文件，全部一致 |

## 二、面试题验收

在同一会话中输入“穿心莲提取物能显著降低肺炎发生率吗？”。正式版报告 P = 0.112，初稿报告 P = 0.039。界面同时展示两组事件数及分母、统计显著性变化和撤回提示。点开每个编号，会切换到同一研究的相应文件，而非统一跳到最新稿。

| 引用 | 预期核验位置 | 实际结果 |
| --- | --- | --- |
| E1 正式版 | 第 3 页，P = 0.112 | 文件指纹匹配，定位并高亮 |
| E2 已撤回的预印本 v1 | 第 12 页，P = 0.039 | 保留历史状态，定位并高亮 |
| E3 撤回声明 | 第 1 页 | 独立核验撤回范围与依据 |
| 对照研究 A | 四药联合 28 天死亡率 | 正确识别统计口径变化，区分正式版 HR、RD 与预印本 aRD |

![并排核验与原文定位](screens/pdf.png)

**故障注入与复测**　把 E1 的来源换成预印本。显示原文匹配由 3/3 降为 2/3，登记问题、填写处理说明、去除模拟错误复测后恢复 3/3。刷新后可重新打开记录。未修改论文原件和历史答案。这项测试证明错引检测和问题流转有效，无法据此推算模型的自然错引率。

![模拟错误的归因与复测](screens/retest.png)

## 三、真实模型与本地降级

使用已配置的本机服务和公开论文证据，两次运行同一个双题测试均通过。以下为第二次输出。服务读取本机密钥，客户端仅获得模型名、证据编号、核验重点和用量。模型负责选证及同稿排序，系统校验编号、保留必需证据并据原文组织答案。

| 真实请求 | 模型 | 返回的编号 | 引用通过 | 服务报告的 tokens |
| --- | --- | --- | ---: | ---: |
| 穿心莲与肺炎发生率 | deepseek-flash | E1、E2、E3 | 3/3 | 417 |
| 四药联合与 28 天死亡率 | deepseek-flash | E1、E2、E3、E4 | 4/4 | 718 |

- **正常本地模式**。公开网页不请求模型代理。本机默认也用本地规则，需主动选择 DeepSeek 才会发出请求。
- **异常模式**。浏览器拦截并返回 503 后显示「本地降级」，两版数字和 3 条有效引用保留，未重试。单测另覆盖不存在的编号、用户取消、权限阻断。严格批量评测保留模型失败。
- **测量范围**。本次真实请求验证模型与证据链的集成。下表 70 题是本轮本地回归。历史批次的 66 次模型调用及 4 道本地处理题见 [P6 原始记录](p6-results.json)。没有把历史数字当作新跑的全量模型分数。

## 四、70 题与 A01

将原始 20 题和扩展 50 题作为已知回归集。使用六份文件的实际入库测试，并验证公开示范库即时评分。相关文件见[补充标注](supplement-v1.json)与[原件来源](https://terrencebupt.github.io/research-kb-demo/pdf-credits.html)。

| 指标 | 本轮冻结结果 | 解释 |
| --- | ---: | --- |
| 整题通过 | 69/70 | 唯一未通过的是 A01 |
| 必答观点覆盖 | 137/137 | 所有必答观点均出现 |
| 严格引用正确 | 138/139 | 有一条额外观点未被冻结标注覆盖 |
| 跨版本错引 | 0/70 | 按题统计，仅说明该回归集中未检出 |
| 原文落点 | 147/147 | 链接、版本与锚点通过程序检查，未逐一人工打开 147 次 |
| 差异类型正确 | 20/20 | 冲突类型判断正确 |
| 差异题整题通过 | 19/20 | 还要求该题所有观点与来源通过 |
| 无变化误报 | 0/11 | 对照题未误报 |

**A01 的处理依据**　预印本第 21 页四药组 17/159 对 28/161，额外报告 aRR 0.62，95% CI 0.33–1.18。该项有原文依据，初始金标未收录。复核要求稿件、终点、组别、计数、数值、页码和证据行同时一致，且去掉可选观点后原题仍须独立通过。仅在事后补标口径下为 **70/70、139/139**。从未修改冻结成绩，不计入模型提升。新一轮泛化评估仍需新论文和独立标注。

## 五、测试与发布证据

[主分支浏览器回归](https://github.com/terrencebupt/research-kb-demo/actions/runs/52435698644)运行在源码提交 22c5e56。下表按 Playwright 报告汇总，失败、跳过和不稳定用例均为 0。后续交付提交仅包含文档与验收记录。

| 测试套件 | 通过 | 测试套件 | 通过 |
| --- | ---: | --- | ---: |
| 科研助手 | 7/7 | 基础浏览器 | 8/8 |
| 智能体 | 38/38 | 个人中心 | 21/21 |
| 系统管理 | 38/38 | 知识库 | 21/21 |
| 首页 | 15/15 | 文档 | 14/14 |
| 公共框架 | 34/34 | 流程设计 | 23/23 |
| 高级能力 | 20/20 | 流程执行 | 15/15 |
| 数据洞察 | 11/11 | 治理 | 11/11 |
| 运营 | 9/9 | 工作台 | 18/18 |

- **构建**。类型检查、ESLint、本地生产包、Pages 包全部通过。另从 Git 导出源码，不带本机密钥和 PDF，复用已安装的依赖进行构建。生成的 assets 目录与上线版本一致。Vite 提示主 JS 包超过 500 kB，构建成功。
- **单测**。无原件环境执行 34 个文件共 243 项。加入两项研究六份 PDF 和独立留出材料后，同一套件共 249 项通过。两者互有包含，不相加。独立版另有 32 项测试通过。命令行示例输出与仓库样例一致。
- **浏览器环境**。本机 macOS 未允许 Chromium 注册所需系统端口，故 P11 本机启动限制仍在。改用 GitHub Actions 的 Linux Chromium 执行实际页面操作。覆盖普通浏览器场景和本地 Node 预览服务，未验证 macOS 离线包的双击启动或 Safari。
- **失败追踪**。[首轮](https://github.com/terrencebupt/research-kb-demo/actions/runs/52433847854)通过 262 项，管理端 1 项失败、1 项 PDF 跳过，智能体模块未载入。补入 JSON 类型声明和原件准备步骤后，发现页面在持久化完成前关闭确认框的问题。[后续一轮](https://github.com/terrencebupt/research-kb-demo/actions/runs/52435477012)通过 302/303，剩余 B24 在任务刚提交时立即刷新。修复后保留刷新和结果断言，先验证已保存一版输入，不等生成完毕就刷新。
- **实站**。[最终部署](https://github.com/terrencebupt/research-kb-demo/actions/runs/52435718091)完成后，另行触发[实站验收](https://github.com/terrencebupt/research-kb-demo/actions/runs/52436101271)，确认载入线上入口 index-F7rKb8Fc.js。两项研究、三处原文高亮、追问、会话恢复、模拟错引、问题复测和重新打开、70 题即时评测、知识库与首页均通过。无模型请求，未捕获页面错误。

## 六、复现与边界

使用 Node.js 24 和 npm 11。在仓库根目录执行下面的命令。安装依赖、下载公开原件和实站验收需要联网。浏览器套件需要本机允许 Playwright 启动 Chromium。

```sh
npm ci
npm run typecheck
npm run lint
npm run test:unit
npm run test:research
npm run build
node scripts/fetch-originals.mjs
npx playwright install chromium --only-shell
PW_CHANNEL=headless-shell AIS_PAPER_DIR=artifacts/integration node scripts/regress-platform.mjs
node qa/pages.mjs
npm run build:pages
node scripts/stage-pages.mjs
```

- 本机预览使用 `npm run dev`，打开 `/knowledge/assistant`。运行全部 249 项测试需按 [P6 原件说明](p6-report.md)另加 PMC7884931.pdf，再执行 `AIS_P6_DIR=artifacts/integration npm run test:unit`。公开演示不依赖第七份文件。
- 可选真实模型测试会产生调用费用。仅在本机配置 `.env.research.local`，在构建后用 `AIS_PREVIEW_PORT=4492 node scripts/serve.mjs` 启动。在另一终端执行 `AIS_LIVE_ORIGIN=http://127.0.0.1:4492 npx vitest run --reporter=verbose --silent=false tests/unit/presetConsult.test.ts`。默认单测不会发起真实请求。
- 线上保留平台导航与自建库功能。示范库只读，自建数据在当前浏览器内，清除站点数据会删除本地记录。仅使用公开材料。模型密钥、私有 PDF 和用户数据不随前端发布。
- 当前提取依赖可解析文本和已支持的统计结构。扫描件需另做 OCR。在线示范库无法替代任意学科的充分验证、生产级身份权限管理或医学判断。
