# Literature Flow for Zotero

[主文识别与缓存重建](docs/WORKFLOW_0330.md) · [全库巡检与任务恢复](docs/WORKFLOW_0270.md) · [从旧版迁移](docs/MIGRATION.md) · [双机配置与提醒](docs/WORKFLOW_0120.md) · [重复 PDF 和批注](docs/PDF_SELECTION_AND_DUPLICATES.md)

**0.33.1 正式版**　[下载安装包](https://github.com/PracticeEarnestly/zotero-literature-flow/releases/download/v0.33.1/zotero-literature-flow-0.33.1.xpi) · [SHA-256](https://github.com/PracticeEarnestly/zotero-literature-flow/releases/download/v0.33.1/zotero-literature-flow-0.33.1.xpi.sha256) · [发布说明](https://github.com/PracticeEarnestly/zotero-literature-flow/releases/tag/v0.33.1)

**0.33.1 新增[主文与附录识别、历史来源追溯和 MinerU 缓存重建](docs/WORKFLOW_0330.md)。** 新任务可在核实附录边界后只读正文。全库巡检可对照旧笔记的原始输入，支持[逐级复核和独立补读](docs/WORKFLOW_0321.md)。执行端可选择本机解析目录并开启自动重建，优先检查已知空缓存。新 ZIP 单独保存，原附件和批注保留。

**0.30.0 支持[任务恢复与索引保护](docs/WORKFLOW_0300.md)。** 插件可在本地修复 L2、L3 输出的标题格式。开启自动处理后，受支持的本机 Qwen 可为缺失的 1–3 节追加一次请求。执行端可备份已核对的 OCR 索引，在文字丢失时恢复，并自动归档已确认删除条目的失败记录。

**0.29.0 新增[文献健康中心](docs/WORKFLOW_0290.md)。** 执行端点击「全库只读巡检」，可按全文来源风险、正式版候选、数据编号、历史缺项和索引异常筛选。点击题名可定位到 Zotero 条目。修正 GEO 编号前需逐条确认，插件会先备份原笔记。历史补齐和索引重建支持分批预览。

**0.27.6 支持从「需要处理」直接定位文献。** 点击标题或下方的异常说明，Zotero 会选中对应条目。右侧「查看原因」仍可单独展开详情，展开后的标题也可点击。定位操作不会重试任务。

**0.27.5 支持复核暂留任务。** 历史批次停止或结束后，可在「工作流检查」中选择「复核暂留并继续」。插件会先核对并复用已保存的结果，再处理空答复和剩余文献。本机 Qwen 返回空正文时，最多自动重试一次。任务中心的「历史」会显示长文请求是否完整接收了流式响应。

**分级推理。** 在执行端的「自动处理 → 推理强度 · 本机 Qwen」中可分别设置 L1、L2、L3 和章节补全。默认 L1、L2 和章节补全使用 `medium`，L3 使用 `xhigh`。任务中心可查看每次请求的档位、耗时和 Token 用量，并提示需要核对的 GEO 编号和浓度单位。详见[分级推理与批次恢复](docs/WORKFLOW_0270.md)。

在「工作流检查」中可先做全库只读巡检，再选择恢复已存结果或分批补齐高评分文献的缺项。历史补齐会新建独立阶段笔记，保留已有笔记、附件和批注。

[主文选择与批注管理指南](docs/PDF_SELECTION_AND_DUPLICATES.md) · 执行端可分别设置优先阅读版本、AI 分析范围和文件保护。遇到相邻文章混排的两页通信，可先预览并核对正文边界。特殊字体导致符号失真时，可保留阅读版本并暂停分析。历史摘录支持逐条核对与撤销。

Literature Flow 把 PDF、L1、L2、L3 放进同一任务中心。右键文献可检查工作流、恢复附件或找全文。Mac 阅读端可将请求交给 P520，全文获取和自动整理由执行端处理。聚联登录失效时可通过 Hermes 发送飞书提醒，手机验证后自动继续。

- **多 PDF 整理**。优先选用可核实的正式版。文件不同但正文相同的候选支持手动逐页比对。单侧有内嵌标记时，须单独确认保留带标记的原文件。相同自指目录保留一套。兼容的批注可以合并，版式不同的批注可另存为笔记。历史副本先预览再处理，新增 PDF 自动整理需在执行端单独开启。详见[多 PDF 整理与撤销](docs/PDF_SELECTION_AND_DUPLICATES.md)。
- **损坏副本保护**。截断副本经备份校验后才移入回收站。只有确认它逐字节匹配完整主文前段并通过保护检查，才允许自动回收。字节不同的候选项须逐份复核。清空回收站后无法撤销。
- **MinerU 缓存恢复**。多 PDF 整理会在执行设备独立备份识别出的两侧缓存 ZIP。若其他插件移除了缓存，可在“整理历史与撤销”中先撤销，再点“补回缺失缓存”。
- **PDF 健康检查与修复**。执行端可按所选文献、分类或个人文库扫描，检查下载完整性，尝试从多个来源修复并保留备份。带批注的截断文件需单篇核对。修复时新增聚联传递与修复失败飞书提醒默认关闭。详见[PDF 恢复说明](docs/PDF_REPAIR.md)。

0.10.0 起已将 FullTextFlow 的全文获取、额度等待和重复 PDF 管理并入 Literature Flow。现有 AI Butler 可保留。详见[历史笔记与全文工作流](docs/FULLTEXT_0100.md)和[上一版工作流](docs/WORKFLOW_092.md)。

[0.8.0 附件触发与 OCR 安全](docs/ATTACHMENT_CANCEL_OCR_SAFETY.md) · [0.7.1 附件、远程状态和取消策略](docs/PDF_REMOTE_CANCEL_PLAN.md) · [0.6.2 异常处理与来源校验](docs/PROBLEM_RECOVERY.md) · [0.6.1 PDF 网页链接识别](docs/PDF_WEB_LINKS.md) · [0.6.0 PDF 状态与恢复](docs/PDF_STATUS_DIAGNOSIS.md) · [0.5.6 右键阅读 L1](docs/READ_L1_CONTEXT.md) · [0.5.5 跨设备手动提交](docs/REMOTE_MANUAL_REQUESTS.md) · [0.5.4 自动排除与右键快捷入口](docs/EXCLUSIONS_AND_CONTEXT_ACTIONS.md) · [0.5.3 输出校验恢复](docs/OUTPUT_VALIDATION_RECOVERY.md) · [0.5.2 任务队列界面优化](docs/TASK_QUEUE_UI.md) · [0.5.1 前置级别识别修复](docs/APPENDED_LEVEL_RECOVERY.md) · [0.5.0 自动 L1 补漏](docs/AUTO_L1_RECONCILIATION.md) · [0.4.9 已保存失败响应恢复](docs/FAILED_RESPONSE_RECOVERY.md) · [0.4.8 自动 L1 队列恢复](docs/AUTO_L1_RECOVERY.md) · [设计与实现](docs/DESIGN.md) · [AI 笔记合并设计](docs/AI_NOTE_MERGE_DESIGN.md) · [0.4.7 分类任务与进度](docs/COLLECTION_TASKS_AND_PROGRESS.md) · [0.4.6 实机验收](docs/GENERATION_AWARE_MERGE.md) · [验收记录](docs/VALIDATION.md) · [迁移与回滚](docs/MIGRATION.md)

新增附件触发自动阅读的规则见 [PDF 补入与自动处理](docs/PDF_ADDITION_AUTOMATION.md)。

## 安装与更新

首次安装请从 [最新正式版](https://github.com/PracticeEarnestly/zotero-literature-flow/releases/latest) 下载 `.xpi` 文件，在 Zotero 中打开「工具 → 插件 → 齿轮 → 从文件安装插件」。已有旧流程的用户请先阅读[迁移说明](docs/MIGRATION.md)，避免独立 FullTextFlow 和合并版同时执行。

0.12.4 起，插件从正式 Release 的 [update.json](https://github.com/PracticeEarnestly/zotero-literature-flow/releases/latest/download/update.json) 检查更新，按 Zotero 的插件更新设置安装。预览版原有的更新地址继续可用。若想立即升级，可在插件管理器的齿轮菜单中检查更新。没有更新地址的早期安装包需要先手动安装一次。更新本插件不会升级 Zotero 本体。

## 日常操作

选中一篇或多篇文献，右键点击 **Literature Flow · 找全文（交给 P520）**。在 P520 上，菜单名称为 **Literature Flow · 找全文**。确认前可查看本批篇数和跳过原因。详见[找全文与旧版功能入口](docs/FULLTEXT_0100.md#右键找全文)。

统一任务中心按论文分组。默认显示未结束任务。需要单独操作某一级时，在执行端展开「本机阅读任务明细」。主动取消默认保持，明确启用自动恢复的设置继续生效。详细说明见 [批量管理任务](docs/BATCH_TASK_ACTIONS.md)。

在条目或分类右键菜单打开 **Literature Flow · 工作流与队列**，先检查当前范围，再选择操作：

- 按评分或手动补齐至 L1 / L2 / L3；只生成缺失的级别。
- Extra `rate: 2–4` 对应 L2，`rate: 5` 对应 L3；L1、L2、L3 按前置结果顺序执行。
- 只读检查、标签修复、失败重试、取消、明确重生成和旧 Note 保护副本。
- 分类可包含子分类；条目、附件与 Note 会归一化到父文献并去重。
- 所有写操作先显示范围预览；重生成前保存本机私有备份。
- 每篇文献维护一条综合笔记，依次追加 L1 概览、L2 证据卡、L3 深度阅读。
- “整合并清理分散笔记”只处理当前所选条目或分类：按 L1 → L2 → L3 合并；同级结果采用修改日期最新的一条；私有备份成功后，将所有明确识别的 AI Butler / Literature Flow 来源笔记移入 Zotero 回收站，不调用模型。
- 没有明确 AI 标签或有效 Literature Flow 记录的笔记不会被合并或删除；确认框会先显示文献数、来源笔记数和同级重复组数。
- “导出综合笔记 Markdown”将当前综合笔记保存为 `.md`，包含人工补充内容。
- 综合笔记可在原版 AI 管家的“总结 → AI 总结”直接预览；后续级别仍更新同一条笔记。

默认只阅读，不会调用模型或修改文献库。首次在“高级设置”填写连接，点击“保存并开启”，确认本机是唯一执行设备。日常只使用顶部的“暂停自动处理 / 继续自动处理”；暂停也会暂停手动队列。首次开启只记录当前文献，恢复或重新开启沿用原历史记录，后续仅新增或实际评分变化产生自动任务。

自动化卡片直接显示处理规则和任务数量，任务表紧随其后。连接、角色与配置导入导出默认收起。见 [0.3.4 界面与实机验证](docs/AUTOMATION_UI.md)。

遇到标签格式错误且有已保存响应时，可在任务表点击 **检查已存结果**，先利用缓存检查，不重复调用模型。只有明确选择 **重新请求** 才重新推理。见 [0.3.5 修复与恢复验证](docs/OUTPUT_TAGS_JSON_FIX.md)。

## 输入和输出

冻结了 P520 AI Butler **5.1.0.3** 的现用三份提示词及 hash，没有把 L3 改成逐图解读。三层都需要全文。可使用明确绑定到主文 PDF 的已保存 MinerU Markdown/HTML，或页数覆盖完整的 Zotero PDF 索引。缺文件、部分索引、多主文候选、无法确认来源或全文过长均等待处理。

结果以 Markdown 编排，渲染为 Zotero 可直接阅读和编辑的普通子 Note。支持标题、加粗、列表、引用、代码块和表格；后续级别更新在同一条综合笔记中，其他级别的正文和人工补充保持原样。使用 `LF:Note` 与可同步的可见任务标记；通过 `AI-Summary` 标签接入原版 AI Butler 总结预览，不输出 h1/h2。程序维护 `AI:L1/L2/L3` 和既有允许值的 `Evidence:E0–E5`、`Data:` 标签，不更改人工评分。未知旧格式、单独完成标签或冲突结果均待核对。

0.4.5 的输入状态中文显示见 [验证记录](docs/INPUT_DISPLAY.md)。0.4.4 的按层级择新、整合和来源清理见 [验证记录](docs/LATEST_STAGE_MERGE.md)。0.4.1 的原版 AI 管家预览兼容见 [实机验证](docs/BUTLER_PREVIEW.md)。0.4.0 的合并、原文保护和原生 Markdown 导出实测见 [综合笔记验证](docs/COMBINED_NOTES.md)。

## 当前边界

- 安装目标为 **Zotero 9–11**；0.9.2 已在 macOS Zotero 10.0.11 与 11.0 的独立配置完成菜单、凭据、队列及归档实机验证。具体已验收版本和范围见验收记录。
- 自动化默认关闭；只支持人为指定唯一执行端，没有跨设备选主。
- UI 默认仅个人库；群组库、Zotero 10 多分类选择、保存后同步保真均未实机验收。
- 现用提示词已冻结，已读取真实旧 Note 并修复多级合并笔记的识别；未知旧格式继续保守等待。
- 暂不提供动态提示词包导入、自动 MinerU 服务调用、视觉输入或流式传输。当前使用已冻结的非流式请求契约。
- Zotero 要求声明更新 URL；本预览通道提供空更新清单，不投放自动升级，也不使用旧版 latest 清单。

## 可复现构建

使用 Node.js 24 或更高版本及 Python 3。构建时由 npm ci 安装固定版本的 TypeScript，Zotero 运行插件无需 Node.js。

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run build
python3 scripts/verify-package.py
```

XPI 输出到 `dist/`。构建脚本不会安装插件、改写 Zotero profile、修改文献库或访问模型服务。重复构建产生相同 SHA-256。

源码及历史版本采用 AGPL-3.0-or-later，见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。v0.2.1 Release 源码已纳入 Git 历史；新实现使用独立偏好命名空间，不继承旧版自动运行开关。
