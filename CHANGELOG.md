# Changelog

## 0.5.20

- **DSH 桌面端邮件反馈修复**：桌面应用的外壳会拦截页面里的原生 `mailto:` 导航，导致点击「✉️ 邮件反馈」没有反应。现在桌面端点击会改由本机 Host 的受登录保护路由 `POST /plugins/dsh-radar/open-email` 调用系统邮件客户端（macOS `open`、Windows `rundll32 url.dll,FileProtocolHandler`、Linux `xdg-open`，不经过 shell），收件人固定为 `dsh_radar@163.com`，只接收受长度限制的主题 / 正文模板；浏览器端继续使用原生 `mailto:`。打开中显示「正在打开邮件客户端…」，失败后显示中英文原因与「复制邮箱」「复制反馈模板」兜底按钮，并支持剪贴板失败时的提示。
- **测试与文档**：`test/feedback-test.mjs` 增至 82 条断言（新增桌面端点击拦截 / 状态 / 复制兜底），新增 `test/feedback-open-test.mjs`（36 条断言：Host 邮件路由鉴权、参数校验、固定收件人、平台命令、超时与失败、日志不泄露）；共 45 个测试文件全部通过。e2e 新增浏览器原生直链、DSH 桌面端 Host 路由与失败兜底断言；中英文 README、官网反馈说明与插件详情页同步更新。

## 0.5.19

- **邮件反馈直发**：面板底部改为醒目的「✉️ 邮件反馈」胶囊按钮并直接显示 `dsh_radar@163.com`；点击不再打开弹窗，而是直接拉起系统默认邮件客户端并预填主题和正文模板。模板同时列出「Bug / 问题反馈」与「功能建议」两项，由用户保留需要的一项；已包含反馈内容、复现步骤、期望结果、可选联系方式与可删除的运行信息（仅插件 / DSH 版本、浏览器语言、系统与视口，不读取或上传会话内容）。没有配置默认邮件客户端时可手动复制模板发送；GitHub Issue 表单继续作为次要入口。中英文界面、官网反馈区（含预填模板的邮件按钮）、中英文 README 与插件详情页同步更新。
- **已完成未读修复**：DSH 报告为已完成但尚未查看（`completionUnread`）的会话，现在会计入「已完成」列与计数，也能被 `status:done` 搜索和隐藏/清空已完成正确控制；不再因为没经过本地 running → stopped 变化而从所有列消失。实时运行中或待你处理的会话仍优先保留在原来的列。
- **测试与文档**：重写 `test/feedback-test.mjs`（60 条断言：通用主题、双语模板与两种反馈选项、mailto 编码与 CRLF、运行信息安全边界、页脚直链与醒目样式、GitHub 备用入口），新增 `test/done-unread-test.mjs`（未读完成归档、计数、搜索、隐藏与实时状态优先）；共 44 个测试文件全部通过。`site:check` 新增官网 mailto 模板内容校验，e2e 新增页脚原生直链与模板断言；重新生成中英文十二张截图。

## 0.5.18

- **邮件反馈渠道**：面板底部直接显示反馈邮箱 `dsh_radar@163.com`。点「报告 Bug · 功能建议」打开中英文反馈弹窗：可切换问题反馈 / 功能建议，填写内容与可选联系方式，并选择是否附带运行信息（仅插件 / DSH 版本、浏览器语言、系统与视口，不读取或上传任何会话内容）。支持一键「用邮件发送」（预填主题、正文并带入当前版本号）或「复制反馈内容」、「复制邮箱」；本机没有配置邮件客户端时也能复制后手动发送。弹窗不会自动发送或上传任何内容，原有 GitHub Issue 表单继续作为备用入口保留。
- **提醒菜单窄栏适配**：🔔 菜单改为通过 portal 挂到页面根节点，按雷达侧栏与浏览器视口边界自动限宽、平移；底部空间不足时向上翻转，屏幕高度不足时菜单内部滚动。修复窄侧栏下提醒设置底部按钮被截断的问题，并保留菜单内的按钮、勾选框与键盘可达性。
- **测试与文档**：新增 `test/feedback-test.mjs`（邮件主题 / 正文与版本、运行信息边界与会话内容隐私、复制降级、中英文弹窗交互、反馈类型切换样式回归）和 `test/alert-layout-test.mjs`（宽窄侧栏、边界平移、底部翻转、矮视口滚动回退与无 portal 回退），共 43 个测试文件全部通过；e2e 增加 278px 窄侧栏提醒菜单回归断言。同步更新中英文 README、官网功能卡片 / 截图 / 更新记录、反馈区与发布文档。

## 0.5.17

- **AgentTeams 兼容修复**：DSH 0.4+ 移除了旧的 `workspace.path`，旧版 AgentTeams 的 `/plugins/dsh-agent-teams/state` 路由在拼状态目录时抛出 `TypeError`，被宿主转成空的 HTTP 400，指挥视图只显示「Could not read team status · HTTP 400」。现在 AgentTeams 自己的状态路由失败时，雷达会自动回退到本机只读兼容读取，指挥视图仍能显示团队、成员和任务，不再受 AgentTeams 旧 Workspace API 影响。
- **Host 只读回退路由**：新增受登录保护的 `GET /plugins/dsh-radar/teams`（ETag 协商缓存），通过 `workspaceRegistry.environments.mainDirectory(defaultEnvironmentId)` 解析工作区目录（旧宿主仍回退 `workspace.path`），读取各工作区 `.agent-teams/<teamId>/team.json`，按与 AgentTeams 相同的快照结构投影成员活动、任务依赖、完成进度和未读数；邮箱只统计未读数量，不返回邮件正文。
- **客户端降级策略**：指挥视图只在 AgentTeams 自身 `/state?summary=1` 返回非成功、非缺失错误时再请求雷达回退路由；回退也失败时保留原始错误，未安装 AgentTeams（404/405）时仍静默隐藏。不改变现有指挥视图的布局与交互。
- **测试与文档**：新增 `test/teams-compat-test.mjs`（22 条断言：新旧 Workspace 目录解析、状态投影、未读邮件统计与正文不外泄、垃圾目录跳过、权限与 ETag）；`test/command-view-test.mjs` 增至 93 条断言，补充客户端回退成功与回退失败保留原错误的用例。共 41 个测试文件全部通过。同步更新中英文 README、官网功能卡片 / 更新记录 / 版本徽标与重新生成的十二张截图。

## 0.5.16

- **跨会话回答**：面板顶部新增可折叠的「问所有会话」区（跨会话回答），可用自然语言跨会话提问。Host 新增只读路由 `POST /plugins/dsh-radar/ask`：优先通过 DSH 的 `sessionSearch` 检索提问与回答，索引不可用时回退到本地折叠的最近会话；按相关度截取最多 5 个来源、每个 2 条摘录，再通过 `llm` 与 `agentDefaultModel` 交给当前 DSH 默认模型生成带 `[n]` 引用的回答。路由带 60 秒超时与取消，不写入任何会话，日志不记录提问内容。
- **引用与来源**：回答中的 `[n]` 引用可点击跳到对应会话，下方来源卡片显示会话标题、工作区、轮次与摘录，并可点击「打开会话」；未知引用保持为普通文本。模型不可用、超时、空回答、检索失败或没有命中时都会给出明确原因；没有命中或未配置默认模型时不调用模型，已检索到的来源会保留。
- **交互与降级**：支持 Enter 提交、Shift+Enter 换行与输入法组合输入（IME 不误提交）；等待时显示进度并可取消。展开状态记在 `localStorage` 的 `dsh-radar:ask-open`，默认收起；回答只保存在页面内存中，刷新即清空，全部文案中英文同步。
- **测试与文档**：新增 `test/ask-test.mjs`（80 条断言：Host 检索 / 回退 / 排序 / 截取、鉴权与错误码、默认模型流与超时取消、引用解析与来源渲染、IME / Enter / 取消 / 错误恢复、展开状态与请求中止），共 40 个测试文件全部通过。新增 `docs/screenshots/zh-ask.png` 与 `en-ask.png`，同步更新中英文 README、官网功能卡片 / 使用步骤 / 隐私与 FAQ / 更新记录、`docs/publish.md`、`site:check` 与 `pack-check` 的十二张截图清单校验。

## 0.5.15

- **花费守门**：Host 读取本机 DSH 价目表（默认 `~/.dsh/storages/dsh-context/price-book.v1.json`，可用 `DSH_RADAR_PRICE_BOOK` 覆盖，进程内缓存 5 分钟），按模型输入、输出、缓存读取 / 写入单价把每次助手调用的用量折算为美元（每百万 token 计价）；价目表缺失、模型未定价或日志只提供 `inputTokens` 时均有明确降级与兼容，未定价调用单独计数，不混入估算。会话摘要新增 `usage.costUsd / priced / unpriced` 与按本机日历日切分的 `spendByDay`。
- **今日花费与日预算**：新增只读 Host 路由 `GET/POST /plugins/dsh-radar/spend`，合并请求会话与当天新建的会话（最多 200 个，复用折叠缓存），按工作区返回今日 `usd / total / sessions / unpriced`。面板顶部新增「今日花费」汇总条，按工作区显示已用金额，可设置各工作区日预算；达到或超过预算时标红并显示「超预算」标签，首次跨线在遵守勿扰 / 静音 / 优先级规则的前提下提醒一次。
- **卡片花费与烧钱提示**：每张任务卡显示本次运行花费（悬停提示估算口径与未匹配价格的调用数），未定价时仅显示「未定价」而不显示虚构金额。🔔 菜单新增「花费守门」区域，可编辑各工作区日预算（留空或 0 不限制）与单会话 token 阈值（默认 5 万，0 关闭）；运行中、超过 10 分钟没有新输出且累计消耗达到阈值的会话会带「烧钱?」标签并触发提醒，不打断看板。
- **测试与文档**：新增 `test/cost-guard-test.mjs`（53 条断言：价目表加载 / 缓存 / 降级、各模型逐项计价与未定价计数、日历日归集、`/spend` 鉴权 / 合并 / ETag、预算与「烧钱?」判定、提醒合并与面板 / 菜单交互），共 39 个测试文件全部通过。新增 `docs/screenshots/zh-cost.png` 与 `en-cost.png`，同步更新中英文 README、官网功能卡片 / 截图 / 更新记录、`site:check` 与新截图的回归校验；`pack-check` 的 tarball 大小上限随十张官网截图从 4MB 调整为 6MB。

## 0.5.14

- **多代理指挥视图**：面板顶部新增只读指挥视图，自动读取 AgentTeams 的团队状态并合并到一个面板：显示团队阶段、队长会话、成员活动（运行 / 空闲 / 等待批准 / 等待计划审核）、当前任务与待处理数量；按依赖关系推导「受阻」任务并直接点明瓶颈，例如「卡在复核任务，在等待 @worker 的实现任务」，缺失依赖也会显式标出；成员当前任务若被依赖卡住，会带上「等待依赖」标签。
- **子代理谱系**：新增 Host 路由 `GET /plugins/dsh-radar/lineage`，只返回带父子关系的精简会话列表（`id / parentSession / origin / delegationDepth / cwd / createdAt / updatedAt`，不包含标题、正文或事件），支持 ETag 协商缓存并保持仅登录可访问。客户端把团队队长、成员与子代理会话折进统一树，成员不重复出现在通用子代理分支里，其子节点保留提升；点击队长、成员或子代理节点可跳转对应会话。
- **优雅降级与轮询**：AgentTeams 未安装（404/405）时静默隐藏，单路接口失败不影响另一路；页面隐藏时暂停轮询，回到可见立即刷新；支持手动刷新与展开/收起状态记忆（`dsh-radar:command-open`），全部文案提供中英文。
- **测试与文档**：新增 `test/command-view-test.mjs`（89 条断言：宿主谱系收集与路由鉴权 / 缓存、团队任务瓶颈与等待推导、谱系合并 / 循环与缺失父节点、轮询降级、面板渲染与交互、等待依赖标签），共 38 个测试文件全部通过。新增 `docs/screenshots/zh-command.png` 与 `en-command.png`，同步更新中英文 README、官网功能卡片 / 截图 / 更新记录与 `site:check`。

## 0.5.13

- **跨窗提醒中心**：标题栏 🔔 菜单变成提醒控制台——实时显示桌面通知权限的四种状态（未开启 / 已允许 / 被浏览器拦截 / 当前环境不支持），未决定或曾被拒绝时可一键请求或重新请求；新增「窗口聚焦时也弹系统通知」开关（覆盖你正在看其他标签页 / 应用而面板仍在后台的情况）；支持 Badging API 的应用角标（Dock / 任务栏），不支持的环境自动退回标签页标题角标 `⚠N`；点击系统通知跳回对应会话。
- **Webhook 远程推送**：可配置企业微信、飞书 / Lark、钉钉官方机器人 Webhook（仅 https 默认端口，按官方域名白名单识别渠道），在菜单里启用、保存、发送测试，并直接看到送达或失败原因。会话完成或需要你处理时，同一轮事件合并成一条群消息推送；勿扰、静音工作区与优先级阈值同样作用于 Webhook，勿扰开启时不再显示「已启用」误导状态。Webhook 地址只保存在本机 `localStorage`；实际发送由新增的 Host 路由 `POST /plugins/dsh-radar/webhook` 在服务端完成（按渠道构造文本载荷、1800 字节 UTF-8 安全截断、超时与上游错误映射为可读状态），日志不记录 URL 或其密钥。
- **每日摘要**：菜单可开关每天一次的「昨日完成 / 当前待处理」摘要，通过桌面通知或 Webhook 送达；同一本地日期只送一次，仅在某条通道成功后记为「今日已推送」；无可用通道、勿扰或发送失败时不会误标，重新打开面板或次日会再次尝试。完成数保存在本机 `localStorage`（保留最近 14 天），旧版本已有的完成标记也会计入，修复首轮完成事件被误当作历史事件吞掉的问题。
- **测试与文档**：新增 `test/reminder-center-test.mjs`（权限状态、Badging 降级、Webhook 渠道识别 / 地址校验 / 载荷构造、每日摘要账本与去重、提醒菜单交互）与 `test/webhook-host-test.mjs`（Host 路由鉴权、白名单 / 协议 / 端口校验、渠道载荷、UTF-8 截断、上游错误与超时、日志脱敏）；共 37 个测试文件全部通过。README / README.en、官网中英面板、隐私说明、新增的 `zh-reminders.png` / `en-reminders.png` 截图与发布流程同步更新。

## 0.5.12

- **接力队列**：任务队列新增可选的「接力步骤」（`Relay steps`）：展开后每行写一个后续提示词，当前一步跑完后自动把下一行发回同一会话继续执行，直到链尾才标记完成；中间步骤发送失败时保留已推进的进度，点「重试」发送失败的那一步，不会重跑已完成的步骤。
- **队列界面**：任务行显示「接力 x/y」进度芯片；接力输入框展开后实时显示已填步数，加入队列后清空。接力数据（`followUps` / `step`）保存在本机 `localStorage` 的队列项里，刷新后仍可继续，旧队列项自动兼容为单步。
- 新增中英文 i18n 键 `queueThenToggle` / `queueThenHint` / `queueThenPlaceholder` / `queueChain` / `queueChainTitle`；`test/queue-test.mjs` 增加解析、清洗、上限、链进度、面板交互、驱动自动续跑与失败重试断言；README、官网与截图同步更新。
- 发布自检：`pack-check` 的 tarball 大小上限从 1MB 调整为 4MB（内置官网截图与素材均为二进制，原阈值已过期），README 与官网测试文件计数更新为 35。

## 0.5.11

- **跨会话统一开关**：在任一会话打开 dsh-radar 后，切到别的会话时若那里还没有它，会自动在右侧栏打开；在某个会话把它关掉，之后的新会话就不再自动打开，直到你再次点会话头部的 dsh-radar 按钮或从右侧栏引导页打开。开关记在本机 `localStorage`（`dsh-radar:board-on`）；从旧版本升级且当前会话已经开着面板时自动视为「开」。
- **界面与文档统一命名为 dsh-radar**：会话头部按钮、右侧栏标签与面板标题、提醒标题、导出文件名等不再使用「会话调度台 / Session Board / 调度台」等别名；官网文案、描述、截图与商店元数据同步更新。
- 新增 `test/sidebar-memory-test.mjs`（17 条断言）覆盖开启 / 切换会话 / 关闭 / 引导页打开 / 旧配置迁移 / 会话尚未就绪时的重试；e2e 的标签断言同步改为 `dsh-radar`。

## 0.5.10

- **滚动流畅度自检与修复**：去掉 84 个 `.reveal` 节点上的 `will-change`（合成层爆炸）、两张 1520px 大图的 `animation-timeline: view()` 缩放动画（大图重栅格化）以及吸顶栏的 `backdrop-filter` 毛玻璃（改纯色底）；进场元素由 84 减到 52（功能卡 / 更新条目 / FAQ / 安装两栏 / 页脚 / 截图），过渡 550ms + 60ms 错峰，更柔和。
- **区块吸附重写**：不再用浏览器 `scrollTo({behavior:'smooth'})`，改为自研 rAF `easeInOutCubic` 滑动（220–420ms，与距离相关）；触发条件收紧为静置 240ms 或 `scrollend` 且距板块顶部 < 96px；滚轮 / 触摸 / 键盘输入立即取消滑动（`stopGlide`），不与用户抢滚动。
- `e2e/site-motion.mjs` 增加「滚入视口后卡片浮现」断言；`scripts/site-check.mjs` 增加禁止 `will-change:`、`animation-timeline` 回归及要求 `glideTo`/`stopGlide` 存在的静态校验。

## 0.5.9

- **官网动效（苹果官网式区块吸附）**：`docs/index.html` 新增滚动脚本——当用户停下滚动且某个板块的顶部接近吸顶栏（`NEAR = 110px`）时，平滑滚动使该板块顶部刚好停在吸顶栏下方（`--topbar-h` 动态写入 `scroll-margin-top`，锚点跳转与吸附对齐）；中部阅读不会被打断，`prefers-reduced-motion` 下完全关闭。
- **进场浮现**：`IntersectionObserver` 给首屏文案、功能卡、更新条目、FAQ、安装两栏、页脚等加 `.reveal` + 错峰延迟（0/70/140ms）；两张队列大图在支持的浏览器用 `animation-timeline: view()` 做滚动联动的淡入上浮（`.scroll-shot`）。
- **阅读进度条**：页面顶部 2px 强调色进度条（`requestAnimationFrame` 节流）。
- `scripts/site-check.mjs` 增加动效静态校验；Playwright 验证中英文吸附、锚点、进度条与 reduced-motion（全部通过）。

## 0.5.8

- **反馈渠道**：新增中英双语 GitHub Issue 表单——`.github/ISSUE_TEMPLATE/bug_report.yml`（发生了什么 / 复现步骤 / 期望 / 实际 / 插件版本 / DSH 版本与运行方式 / 系统浏览器 / 界面语言 / 截图日志 / 查重勾选）与 `feature_request.yml`（痛点 / 期望方案 / 替代方案 / 涉及区域 / 影响程度），`config.yml` 关闭空白 issue 并挂上官网、npm 与 CHANGELOG 链接（bug → `bug`，feature → `enhancement`）。
- **调度台底部反馈入口**：页脚新增 `vX.Y.Z · 报告 Bug · 功能建议`（英文 `Report a bug` / `Suggest a feature`），链接打开对应 Issue 表单并预填当前插件版本；版本号在构建时由 `scripts/build.mjs` 从 `package.json` 注入（`__RADAR_VERSION__` 占位符）。
- **官网反馈区**：中英面板各新增「反馈与贡献 / Feedback & contributing」区（报告 Bug、功能建议、查看全部 Issue）并加入页内导航；`scripts/site-check.mjs` 校验两个面板的反馈链接、三份模板文件存在以及 `client.js` 内含反馈链接且不再含版本占位符。
- 新增 i18n 键 `feedbackBug` / `feedbackIdea`；测试全部通过。

## 0.5.7

- **官网展示下载量**：首屏徽标新增 `⬇ 本月下载 … · 累计 …`（英文对应 `… downloads this month · … all time`），由页面脚本实时读取 npm 官方接口 `api.npmjs.org/downloads/point`（本月区间 + 自 2026-12-12 起的累计区间，CORS 公开接口，失败时保留 `—`），点击直达 npm 包页；隐私说明同步注明这是页面唯一的外部请求。
- `scripts/site-check.mjs` 增加下载量徽标与官方接口的检查；页面版本、截图微调至 v0.5.7。

## 0.5.6

- **官网双语化**：<https://y-adrian.github.io/dsh-radar/> 现支持中文 / English 一键切换（也支持 `?lang=zh|en`），两种语言各有独立的介绍文案与界面截图（`docs/screenshots/zh-overview.png`、`zh-queue.png`、`en-overview.png`、`en-queue.png`）；截图由 `scripts/site-shots.mjs`（`npm run shots`）用 Playwright 渲染真实 `client.js` 生成。
- **页面与新版本同步的校验**：新增 `scripts/site-check.mjs`（`npm run site:check`），检查页面版本 = `package.json` = `CHANGELOG` 顶部版本、中英面板齐全、四张截图存在且被引用、`最近更新` 包含最新 4 个版本、无本地路径或旧包名；已接入 `ci.yml`，以后忘改官网会直接失败。`docs/publish.md` 写明每次发版更新官网的步骤，README / README.en 增加主页说明。
- **英文批准文案**：`approvalDoCommand` 的英文标签补上空格（`Run: git push …`）。

## 0.5.5

- **任务队列**：面板新增可折叠的「⚡ 任务队列」区——输入一段提示词加入队列，点「开始」后按 P1→P5 优先级（同优先级按加入时间）依次自动执行；每个条目可调优先级、重试、移除、打开对应会话，等待你处理（批准/回答/计划确认）时自动停在该条并提示。
- **Host 入队接口**：新增 `POST /plugins/dsh-radar/queue`（`{prompt, sessionId?|cwd?}`）——给定 `sessionId` 时用 `sessionController.prompt(..., mode:'queue')` 续跑该会话；留空时按 `cwd` 匹配工作区（否则按 `cwd` 新建）并新建会话执行。队列存于 `localStorage['dsh-radar:queue']`，开关存 `dsh-radar:queue-active`。
- 测试：新增 `test/queue-test.mjs`（排序、持久化、`enqueueRun` 契约、面板渲染），共 34 个测试文件全部通过，e2e 通过。
- 文档：README / README.en 补充任务队列说明。

## 0.5.4

- **提醒增强**：标题栏 🔔 菜单新增「勿扰与静音」区——勿扰模式（暂停系统通知与提示音，仍保留标题角标）、静音工作区（按 `cwdGroup` 静音桌面通知）、只提醒高优先级（全部 / P1–2 / 仅 P1，按卡片优先级筛选，已完成事件记 P3）。偏好存于 `localStorage['dsh-radar:alert-prefs']`。
- **合并通知**：同一轮里多个会话出现新待处理/完成事件时，合并成一条系统通知（标题「{n} 项待你处理 · 调度台」，正文按「状态: 会话名」逐行列出，点击打开第一条）；单个事件的通知格式不变。
- **标签页角标**：标签页标题前加 `⚠N · ` 显示待处理会话数（审批/提问/计划确认），无待处理时自动还原。
- 测试：新增 `test/alerts-prefs-test.mjs`（勿扰、静音工作区、优先级阈值、合并通知、角标与还原，10 项断言）；共 33 个测试文件全部通过，e2e 通过。
- 文档：README / README.en 补充提醒设置说明与 `dsh-radar:alert-prefs` 存储键。

## 0.5.3

- **跨会话正文搜索**：搜索框的自由词现在同时检索所有会话的**用户提问与助手回答全文**（此前只能匹配标题/摘要/已加载提纲）。Host 新增 `POST /plugins/dsh-radar/search`：按会话缓存折叠后的正文语料（每会话 ≤120k 字符、单条 ≤6000 字符，跟随列表折叠缓存复用），不区分大小写、空格分词 AND（最多 8 词），每个会话返回最多 3 条带上下文的片段及总命中数；`@工作区`、`status:`、`p:1-5` 等过滤符只作用于面板列表，不进入正文查询。
- 面板：正文命中以列表形式展示在队列上方，片段中命中词高亮；点击结果直接打开对应会话；输入防抖 300ms、请求序号防乱序、旧结果自动作废；搜索不可用时给出降级提示。
- 测试：新增 `test/content-search-test.mjs`（语料收集、匹配、片段、上限）与 `test/content-search-ui-test.mjs`（防抖请求、高亮渲染、过滤符不注入）；共 32 个测试文件全部通过，e2e 通过。
- 文档：README / README.en 补充正文搜索说明；界面文案（中/英）更新为「搜索会话、摘要、正文…」。

## 0.5.2

- **DSH 0.4 兼容性验证**：在 DSH 0.4.0-rc.1 下运行 30 个单测文件与 Playwright e2e 全部通过；静态确认所用的客户端/宿主 API（`PendingApproval`、`sessionQuery.readSession`、`createUserMessage`、`agent.steer`、`sidebarRightTabs` 等）在 0.4.0 的包中仍然存在。兼容范围：DSH ≥ 0.2.2-rc.5（0.2.2-rc.5 与 0.4.0-rc.1 实测）、Node ≥ 22.15。
- 安装文档更新：移除过期的 0.4.2 tarball 与版本提示，改为 npm / GitHub 源码 / 本地目录三种方式并写明兼容要求。

## 0.5.1

- **英文界面**：确认 UI 全部走字典（`DICTS.en`），新增 `test/en-locale-test.mjs` 校验英文渲染不混入中文、且中英字典键完全一致；界面语言跟随 DSH 的全局语言设置，设为 English 时看板、菜单、提示全部为英文。
- 插件市场的 `locale/en.json` 与 `docs/plugin-details.md` 已是英文；`docs/market-entry.yml` 提供 en/zh 两段描述。

## 0.5.0

- **批量选择**：头部「选择」进入批量模式，卡片前出现勾选框，可一次「批量暂缓」或把优先级改成高/中/低。
- **已完成归档**：「已完成 (n)」切换完成卡片显示/隐藏（偏好持久化），「清空已完成」移除所有完成标记。
- 新增 `test/done-archive-test.mjs`、`test/batch-test.mjs`。

## 0.4.9

- **搜索语法**：`@工作区`、`status:running|approval|question|plan|done|stalled`、`p:1-5`，过滤条件与自由词可组合。
- **导出队列**：头部新增导出按钮，把当前筛选结果复制为 Markdown 清单。
- 新增 `test/search-export-test.mjs`（搜索语法 + 导出入口）。

## 0.4.8

- **浏览器冒烟测试**：新增 `e2e/`（Playwright + 单份 React 副本的免网络 harness），真实加载 `client.js`，验证模块 id 与包名一致、五个 slot 注册、侧边栏 tab 标题、标题栏徽标、批准按钮回传与 `j`/`Enter` 键盘打开会话；CI 中安装 Chromium 后执行 `node e2e/run.mjs`。
- devDependencies 增加 `playwright` 与 `react-dom`（仅测试用）。

## 0.4.7

- **提醒设置菜单**：标题栏新增「🔔」菜单，可分别开关「完成时提示音」和「批准/提问到达时提示音」，并选择卡住判定时长（10/15/30 分钟）；设置写入 `dsh-radar:notify-done` / `dsh-radar:notify-approval` / `dsh-radar:stall-minutes`。
- 卡住判定不再写死 15 分钟，`stallMs()` 读取本地设置。
- 新增 `test/alerts-test.mjs`：覆盖菜单渲染、开关持久化、卡住阈值生效与批准提示音的静音/恢复。

## 0.4.6 — 2026-12-12

- 卡片显示 token 用量（汇总 `assistant/message.usage`，标题给出 input/output/total 明细）。
- 卡片展开后新增「最近消息」时间线：最近 12 条用户/助手消息，带相对时间，按需拉取。
- `GET /plugins/dsh-radar/outline` 同时返回 `messages`；新增 `test/fold-test.mjs`，共 24 个测试文件。

## 0.4.5 — 2026-12-12

- 卡片内直接回复：展开 ↩ 输入框发送走 `POST /plugins/dsh-radar/reply`，
  宿主用 `createUserMessage` + `agent.steer` 投递并 flush；非 live 会话返回 409 并提示。

## 0.4.4 — 2026-12-12

- 桌面通知（Web Notification）：页面隐藏时，会话刚进入待处理或刚完成才提醒，
  点击通知跳转到该会话；需浏览器授权，首轮不打扰。

## 0.4.3 — 2026-12-12

- 键盘：`/` 聚焦搜索、`j`/`k` 与方向键移动选中、`Enter` 打开会话，选中卡片有强调边框。
- 卡住检测：运行中超过 15 分钟没有更新的会话，卡片标出「卡住?」。

## 0.4.2 — 2026-12-12

- 拖拽归类时工作区分组显示框才出现；默认隐藏边框，减少视觉噪声。


## 0.4.1 — 2026-12-12

- 首次公开发布。npm 包名：**`dsh-radar-board`**；仓库：`y-Adrian/dsh-radar`。
- 更名：`dsh-session-board` → **`dsh-radar`**（雷达 / 调度台）。包名、宿主路由
  （`/plugins/dsh-radar/*`）、客户端模块 id、面板与侧栏 tab id、localStorage 键
  全部换成 `dsh-radar` 前缀；旧版本地状态不再复用（相当于重置面板偏好）。

## 0.4.0 — 2026-12-12

- 列表精简：会话回复不再内联每张卡片的轮次提纲，只带 `outlineCount`；新增
  `GET /plugins/dsh-radar/outline`，卡片首次展开时按需拉取并缓存。
- 工作区过滤：头部 chips 按 cwd 末段分组过滤队列，选择持久化到 localStorage。
- 搁置：卡片 ⏸ 隐藏 30 分钟，头部「恢复搁置 (n)」一次恢复，到期自动回来。
- 批量批准：只读工具（read / glob / grep / list / search）的待批准请求可批量批准，
  首次点击仅armed、二次确认才下发；写文件/执行/联网请求永不批量。
- 发布：`npm run pack:check` tarball 自检、README 演示 GIF（`npm run demo:gif`）、
  新增 `features-test` / `outline-test`，共 17 个测试文件。

## 0.3.2 — 2026-12-12

- known 路径折叠不再列语料：`updatedAt` 与缓存一致时直接复用，GET 枚举才列目录。

## 0.3.1 — 2026-12-12

- 宿主折叠改走 `sessionQuery.observeSession` 点读（按 revision 缓存、用后释放租约），
  不再对每个 id `readSession` 重放与克隆；无观察 API 时回退读取。

## 0.3.0 — 2026-12-12

- 刷新改为事件驱动：跟随会话列表 `updatedAt`/`running`，700ms 去抖合并突发活动；
  页面隐藏时延后，可见补拉；60s（运行中 30s）安全兜底只防漏推。

## 0.2.0 — 2026-12-12

- 发布就绪：MIT LICENSE、GitHub Actions CI、CHANGELOG、详情页预览图（docs/preview.svg）。
- 测试基建：本地 `react` devDependency 优先、profile 回退；新增字典 parity 测试；`npm test` 在干净环境可跑。
- 可维护性：`client.js` 由 `src/` 拆分后经 `scripts/build.mjs` 打包，产物仍为单文件。
- 体验：卡片支持键盘换列（Tab 聚焦后 Alt+←/→），批准菜单焦点陷阱与 Esc 关闭，会话执行完成时可选提示音。

## 0.1.0 — 2026-12-12

- 首个可用版本：右侧边栏调度台、CFS 优先级队列、待批准/待回答/待计划卡片与就地批准、中文转译与沙箱提权解释、三列看板（拖拽归类，30 分钟过期）、完成保留、声音与弹窗提醒、窄屏适配、5% 缩放。
