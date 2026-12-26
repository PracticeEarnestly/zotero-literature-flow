# 历史笔记与全文工作流

## 检查旧摘要

在执行端打开「工具 → Literature Flow · 工作流与队列 → 检查遗漏」。旧 AI 管家笔记需同时具有来源标记、生成标签和可读的 SUMMARY 正文。综合笔记中缺少 L1 标题时，还会检查父条目标签与现有记录归属。高级别标题、标签或备份本身都不能证明现有笔记含 L1。

同一笔记有多个摘要时，统计其版本数，不选定某个版本。多份笔记冲突时保留原件，点击「定位文献」逐一核对。单独识别的旧摘要不参与自动清理，也不会据此推断数据开放情况。新生成的 L1 仍需通过当前数据字段校验。

若仅剩高阶笔记或标签，可点击「查看备份摘要」。只读查找本机配置目录中同一用户、同一父条目的合并前备份。结果供比对，插件不会把备份写回文库或提交给模型。恢复前请先核对版本和内容。

## 获取全文

1. 在执行端恢复队列。独立 FullTextFlow 正在运行时，内置模块暂停。单插件迁移时先备份配置，停用独立版后再检查「全文与 PDF」。原配置、凭据库和队列仍使用旧版的本机存储位置。
2. 在「工具 → Literature Flow · 全文与 PDF」选择获取策略。默认沿用聚联模式，会向聚联提交文献检索信息。只用 Zotero 时选择「仅使用 Zotero」。
3. 在任务队列勾选缺少 PDF 的任务，选择「获取所选全文」并核对提交范围。按文献合并请求，跳过已有附件或已在全文队列中的文献。已有任务可在「全文任务中心」查看、取消、重试或清理。额度用尽的任务会保留，到期后在执行端恢复运行时复查。
4. 也可右键选择文献或分类获取全文。分类自动获取需单独开启。附件到达后，阅读队列按原有自动化、评分、取消保护及全文可用性规则继续处理。
5. 在「重复 PDF 与批注」中核对副本和保留件，再按需执行批注合并或移入回收站。安装、检查遗漏及查看队列均不会执行这些操作。

## 维护与回退

全文源码及原有测试位于 `fulltext/`，来自 [FullTextFlow 0.5.3](https://github.com/PracticeEarnestly/zotero-fulltext-flow/commit/d4a337c9de13e258dc18744525a0a2ecb941461f)，保留 MIT 许可。构建时编译为单一 XPI 内的模块。预览版本仅在 Zotero 10 验证本次合并。回退时暂停执行、退出 Zotero，恢复先前 XPI 和必要的插件状态备份，保留最新文库。避免两个设备同时执行同一队列。

## 0.10.1 聚联会话

执行端运行时，已提交任务通过正常轮询检查进度。仅等待次日额度时，约每 30 分钟查询一次任务列表，空队列不发请求。等待登录时按 5、10、20、30 分钟逐步延长复查间隔，受轮询周期影响。服务端仍可使登录过期，状态检查不能保证延长登录期限。

若本机聚联网页已有更新的有效凭据，会先查验再保存。遇到确实过期的会话，队列保留。已提交或下载阶段的任务继续查询进度，未提交任务先核对条目、取消状态与 PDF 是否已存在。

如需辅助重新登录，在「工具 → Literature Flow · 全文与 PDF → FullTextFlow 聚联账号」保存账号，再勾选「登录失效时打开聚联并尝试登录一次」。此项默认关闭。一次登录中断只自动打开一次页面，验证码、机构认证等仍需本人完成。也可直接使用「聚联登录」手动登录，无需保存账号密码。

## 0.10.2 聚联个人中心识别

登录窗口会同时确认聚联 API 和网页状态。新版兼容账号菜单中的“退 出”及个人中心的传递列表、检索记录等组合标记。仅出现“退出”两个字不足以确认登录。登录表单、登录路由及重新登录提示优先处理。

若提示 API 可用但网页状态未确认，请在插件内的聚联页面点击右上角头像，进入个人中心后选择“检测双重登录状态”。验证通过会自动继续等待的任务并关闭窗口。仅在网页成功登录不会开启保存账号密码或辅助登录选项。

后台检查会使用 Zotero 10 主窗口读取同一聚联站点的网页会话。旧凭据失效且网页有更新的凭据时，先用只读的任务列表请求验证，再更新本机登录管理器。若两者均已过期，保留队列等待重新验证。

## 0.10.3 聚联验证与飞书提醒

关闭辅助登录后，插件不会自行打开登录窗口或自动填入账号。遇到需要验证的全文任务时，插件先检查已有会话。确认无法继续登录时保留任务，并在执行端的 Zotero 配置目录写入 `literature-flow-v1/jlss-session.json`。文件只含格式版本、此次失效的时间标识和更新时间。空队列、临时网络错误和单纯额度不足不触发新提醒。

收到提醒后，在 P520 的 Zotero 选择「工具 → Literature Flow · 全文与 PDF → FullTextFlow 聚联登录」。在聚联页面完成手机验证。网页与 API 验证通过后，等待登录的任务自动继续。已提交的任务沿用原任务编号，已取消或已有可用 PDF 的条目跳过提交。仍在等待额度的任务保留原计划。

### 可选的 Hermes 通知

Linux 执行端需已有 Hermes、可用的飞书默认私聊和用户级 systemd。安装 XPI 本身不会配置消息服务。下列命令使用本项目 P520 的 Hermes 安装布局，其他机器按需调整单元文件中的路径和脚本里的设备名称。请将 PROFILE 指向执行端当前 Zotero 配置目录。

```sh
test -f "$PROFILE/literature-flow-v1/jlss-session.json" || exit 1
umask 077
mkdir -p ~/.local/lib/literature-flow-jlss ~/.config/systemd/user
cp scripts/jlss_feishu.py ~/.local/lib/literature-flow-jlss/
cp scripts/literature-flow-jlss.service scripts/literature-flow-jlss.timer ~/.config/systemd/user/
printf 'JLSS_SIGNAL=%s/literature-flow-v1/jlss-session.json\n' "$PROFILE" > ~/.config/literature-flow-jlss.env
systemctl --user daemon-reload
systemctl --user enable --now literature-flow-jlss.timer
systemctl --user list-timers literature-flow-jlss.timer
```

定时器约每 30 秒查看一次本地状态。只有出现有效的新失效事件时才调用 Hermes。提醒只含固定操作说明。发送成功后按事件去重，状态存放在 `~/.local/state/literature-flow-jlss/delivery.json`。未收到成功回执时按 1、2、4、8、16、30 分钟退避重试，暂停或超过 40 分钟未更新的事件会被忽略。若消息已送达但回执丢失，重试可能导致重复提醒。

运行 `python3 scripts/test_jlss_feishu.py` 只做模拟测试。脚本的 `--test` 参数会向 Hermes 配置的真实飞书私聊发一条测试通知。停用提醒用 `systemctl --user disable --now literature-flow-jlss.timer`。
