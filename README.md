# dsh-radar

[English](README.en.md) · [插件介绍页](https://y-adrian.github.io/dsh-radar/) · [更新日志](CHANGELOG.md)

**dsh-radar** 是 DeepSeek Harness 的一个插件：它把右侧边栏变成跨会话调度台，把所有会话当成一条工作队列来管理。会话头部入口、右侧栏标签和面板标题都显示为 `dsh-radar`；「跨会话调度台」是它的功能说明，npm 包名是 `dsh-radar-board`。

![dsh-radar 演示](docs/demo.gif)

*演示：运行中/待批准/已完成三种状态，批准只读请求的二次确认，以及批准后卡片移入「已完成」。*

商店详情页的高清截图由仓库根目录的 `screenshots.json` 声明（`assets/screenshot-1.png` ~ `screenshot-3.png`，1120×1600），由 `npm run demo:gif` 一并生成。

- **队列分组**：进行中 / 待你处理 / 已完成，列内按 CFS 虚拟运行时间与优先级排序，
  五档优先级、实时执行计时、完成后保留到查看为止。
- **就地批准**：等批准/等回答/等计划批准的会话直接显示成卡片，可在面板里批准或拒绝，
  不必逐个打开会话；新请求有声音和弹窗提示，并按时间先后处理。
- **看得懂再批准**：批准卡片与详情菜单会把工具名、命令、路径、修改内容翻成中文摘要，
  并给危险字段标色（删除/覆盖/写操作）。
- **手动归类**：把卡片拖到另一列即可覆盖归类，30 分钟后自动回到真实状态；卡片标「手动」。
- **折叠不丢事**：折叠的分组若含等待处理的会话，组头保留 ⚠ 数量；问题/计划批准给出「打开会话处理」。
- **卡片内操作**：待回答 / 待计划批准可直接在卡片里作答；普通运行中会话可展开 ↩ 输入框直接回复，不必离开面板。
- **用量与时间线**：卡片右上显示 token 用量；展开后可见最近 12 条消息时间线（相对时间、单行摘要）。
- **桌面通知**：页面不在前台时，新待处理请求与任务完成会发系统通知（需授权），点击通知跳回会话。
- **卡住提醒**：运行中超过 15 分钟没有新事件的会话，卡片标出「卡住?」；阈值可在标题栏 🔔 菜单里改为 10/15/30 分钟。
- **提醒设置**：标题栏 🔔 菜单可开关提示音、卡住阈值，以及**勿扰模式**（暂停系统通知、Webhook 推送与提示音）、**静音工作区**、**只提醒高优先级**（全部 / P1–2 / 仅 P1）；同一轮多个事件合并为一条系统通知；标签页标题显示待处理数（`⚠N`）。
- **跨窗提醒中心**：🔔 菜单里直接显示桌面通知权限状态（未开启 / 已允许 / 被浏览器拦截 / 当前环境不支持），可一键请求或重新请求权限；新增「窗口聚焦时也弹系统通知」开关；支持 Badging API 的应用角标（Dock / 任务栏，环境不支持时自动退回标题角标 `⚠N`）；点击系统通知跳回对应会话。菜单自动适配窄侧栏与视口边界，底部按钮不再被截断。
- **Webhook 远程推送**：可配置企业微信、飞书 / Lark、钉钉官方机器人 Webhook（仅 https 默认端口，域名白名单识别），在面板里保存、启用、发送测试并看到送达或失败原因。会话完成或需要你处理时，把同一轮事件合并成一条群消息推送；勿扰、静音工作区、优先级阈值与桌面通知同样生效。Webhook 地址保存在本机 `localStorage`，实际发送由本机 Host 路由完成，不记录含密钥的 URL。
- **每日摘要**：可选每天推送一次「昨日完成 / 当前待处理」摘要，可用桌面通知或 Webhook 送达；同一天只送一次，任一通道成功后记为「今日已推送」，无可用通道、勿扰或发送失败时不会误标，重新打开面板（或次日）会再尝试。每日完成数保存在本机 `localStorage`，旧版本已有的完成标记会一并计入。
- **花费守门**：Host 读取本机 DSH 价目表（默认 `~/.dsh/storages/dsh-context/price-book.v1.json`，可用 `DSH_RADAR_PRICE_BOOK` 覆盖，进程内缓存 5 分钟），按每次运行的输入、输出、缓存读取 / 写入 token 折算美元；未定价调用单独计数、不混入估算。每张任务卡显示本次花费（悬停可看逐项明细与部分未定价提示）；顶部「今日花费」按工作区汇总并展示当日预算，超预算标红；🔔 菜单可设各工作区日预算和单会话「烧钱?」阈值（默认 5 万 token；运行中且 10 分钟没有新活动、累计消耗达到阈值时提示）。预算不足、无价格等异常都不会中断看板。
- **多代理指挥视图**：面板顶部合并展示 AgentTeams 的团队、成员、任务与依赖关系，并自动标出当前阻塞瓶颈（如「卡在复核任务，在等待 @worker 的实现任务」）、成员当前任务与待你批准状态；当前任务被依赖卡住的成员会被标上「等待依赖」标签。同时按持久化的父子会话关系把子代理折进谱系树。点击队长、成员、子代理或普通会话节点即可打开对应会话；AgentTeams 未安装或单路接口失败时静默降级，不影响看板其余功能。在 DSH 0.4+ 上若 AgentTeams 自己的状态路由报错（旧版本读取了已移除的 `workspace.path`），雷达会回退到本机只读兼容读取 `.agent-teams` 的团队状态，指挥视图仍可正常显示。
- **任务队列**：面板顶部「⚡ 任务队列」可输入提示词加入队列，点开始后按 P1→P5 优先级（同优先级按加入顺序）依次自动新建会话执行，也可指定已有会话或工作区；单条可改优先级、重试、移除。遇到需要批准/回答的会话会停在「等待你处理」，处理完继续。展开「接力步骤」可为一项任务接力：每行写一个后续提示词，当前步结束后自动把下一步发回同一会话（行内显示「接力 x/y」）；发送失败时重试的是失败的那一步。
- **搜索语法**：搜索框支持 `@工作区`、`status:running|approval|question|plan|done|stalled`、`p:1-5`，可与自由词组合。
- **跨会话正文搜索**：自由词还会在所有会话的用户提问与助手回答全文里检索（Host 侧缓存语料，最多 80 个会话、每个 3 条命中片段），结果带高亮片段，点击直达会话；`@工作区`/`status:`/`p:` 过滤符不进入正文查询。
- **跨会话回答**：面板顶部「问所有会话」（跨会话回答）可用自然语言提问，先用 DSH 会话索引（`sessionSearch`）找候选会话，索引不可用时回退到本地折叠的最近会话，按提问 / 回答摘录排序后把有限片段交给当前 DSH 默认模型生成带 `[n]` 引用的回答；引用可点击跳回原会话，下方附来源卡片（标题、工作区、轮次与摘录）。没有匹配来源、未配置默认模型、模型超时或失败时都有明确提示并保留已检索到的来源；不会向任何会话写入内容。
- **邮件反馈**：面板底部直接显示反馈邮箱 `dsh_radar@163.com`。点「报告 Bug · 功能建议」打开中英文反馈弹窗，可切换问题 / 建议、填写内容与可选联系方式，并选择是否附带运行信息（仅插件 / DSH 版本、浏览器语言、系统和视口，不读取或上传会话内容）；一键用邮件发送或复制反馈内容，本机没有邮件客户端时也能手动发送。GitHub Issue 表单继续作为备用入口。
- **批量操作**：头部「选择」进入批量模式，勾选卡片后可一次暂缓或批量调整优先级。
- **已完成归档**：头部「已完成 (n)」隐藏/显示完成卡片，「清空已完成」移除标记让卡片回到真实状态。
- **导出队列**：头部「导出队列」把当前筛选结果复制成 Markdown 清单（状态/标题/工作区/优先级/摘要）。
- **键盘可用**：`/` 聚焦搜索，`j`/`k`（或方向键）在队列里移动，`Enter` 打开会话；
  `Alt+←/→` 直接换列；批准菜单把 Tab 关在对话框内，Esc 关闭。
- **工作区过滤**：头部按工作目录末段分组成 chips，点一下只看某个项目的队列，
  选择记在本机；「全部工作区」随时回到全局队列。
- **搁置**：卡片上的 ⏸ 先把这一条藏 30 分钟，头部「恢复搁置」可一次放回；
  隐藏期间不参与配额，跑完也会自己回来。
- **批量批准**：只读工具（read / glob / grep / list / search）的待批准请求，
  头部会出现「批准只读 (n)」，第一次点击只进入「确认批准」，第二次才真正下发；
  写文件、执行命令、联网的请求永远不会被批量批准。
- **跨会话记住开关**：在任一会话打开 dsh-radar 后，切到别的会话若那里还没有它，会自动在右侧栏打开；在任一会话里把它关掉，之后的新会话就不再自动打开，直到再次点会话头部的 `dsh-radar` 按钮或从右侧栏引导页打开（偏好存于 `localStorage['dsh-radar:board-on']`）。
- **完成提示**：会话跑完但尚未查看时播放一声较柔和的提示音；浏览器里设置
  `localStorage['dsh-radar:notify-done'] = '0'` 可关闭。
- **隐私**：列表只展示每条会话的首条提问、最后一条回答、轮数与 token 用量；
  消息时间线仅在卡片展开时按需拉取最近 12 条摘要，全部在本机由 `sessionQuery` 折叠产生。
  花费估算只读取本机价目表与会话用量，不上传任何费用数据；预算、烧钱阈值保存在本机 `localStorage`。
  除你主动配置并启用 Webhook 之外，插件只请求本机 DSH 的同源路由（相对路径 `/plugins/dsh-radar/...`）以及本机 AgentTeams 插件自己的只读状态路由（`/plugins/dsh-agent-teams/state?summary=1`），不连接任何第三方服务；
  AgentTeams 状态路由失败时，本机 Host 会只读解析工作区下的 `.agent-teams` 状态目录生成同样的指挥视图快照；邮箱只统计未读数量，不把邮件正文返回给浏览器。
  插件市场静态扫描标出的 Network 能力就来自这些同源 fetch。启用 Webhook 后，Host 会把你配置的机器人地址作为目标，发送的仅是提醒事件标题 / 会话标题或摘要计数（不含会话正文），不发送 API key，也不记录 URL；具体隐私说明以你使用的企业微信 / 飞书 / 钉钉服务条款为准。
  仅在你主动使用「问所有会话」时，问题与命中的有限会话摘录才会发送给当前 DSH 默认模型，由 DSH 既有的模型通道处理；来源不足或模型不可用时不发送，日志不记录提问内容。

## 在线主页

📄 <https://y-adrian.github.io/dsh-radar/> — 中英文双语（右上角切换，`?lang=zh` / `?lang=en` 也行），两种语言各配一套介绍与界面截图：

- `docs/index.html` 单文件静态页（无构建、无外部字体/脚本），`docs/screenshots/{zh,en}-{overview,queue,reminders,command,cost,ask}.png` 十二张实拍截图（总览、任务队列、提醒中心、多代理指挥视图、花费守门、跨会话回答各中英文一张）；
- 截图由 `npm run shots` 用 Playwright 渲染真实 `client.js` 生成（`scripts/site-shots.mjs`，中英各一套界面）；首屏徽标实时显示 npm 本月与累计下载量（npm 官方接口，页面唯一的外部请求，失败显示 `—`）；
- 新功能发布时同步更新页面两处面板和 `最近更新`；`npm run site:check`（CI 也跑）会校验页面版本 = `package.json` = `CHANGELOG`、两套面板/截图齐全，忘改会失败。流程见 [`docs/publish.md`](docs/publish.md)。
- 站点源：GitHub Pages → Source **main** / `/docs`。旧手绘 `docs/demo.gif` 与 `assets/screenshot-*.png` 仍供 dsh-market 商店详情页使用。

## 安装

要求：DSH ≥ 0.2.2-rc.5、Node ≥ 22.15；已在 DSH 0.2.2-rc.5 与 0.4.0-rc.1 上跑通单元测试与 Playwright e2e。

```sh
# 1) npm（推荐）
dsh plugin add dsh-radar-board
# 指定 profile
dsh plugin --profile desktop add dsh-radar-board

# 2) 从源码仓库安装（client.js 已预编译提交，无需构建）
dsh plugin --profile desktop add github:y-Adrian/dsh-radar

# 本地目录
dsh plugin --profile desktop add /path/to/dsh-radar
```

> npm 新版本发布后 24 小时内，`dsh plugin add` 需要显式写版本（如 `dsh-radar-board@0.5.2`），满 24 小时后可省略版本号。

## 使用

安装并刷新 Web 界面后，可以从两个入口打开 **dsh-radar**：

- **会话头部**：打开任意会话，点右上角带雷达图标的 `dsh-radar` 按钮；
- **右侧边栏**：打开右侧边栏的标签菜单，选择 `dsh-radar`。

面板标题同样是 `dsh-radar`。打开后看到的是所有会话的跨会话队列：

1. **看队列**：会话按「进行中 / 待你处理 / 已完成」分区；顶部可搜索、按工作区筛选和调整优先级。卡片带摘要、提纲索引、用量与最近消息时间线。
2. **就地处理**：待批准、待计划审阅、待回答的请求会出现在「待你处理」里，可以直接批准、拒绝或回答；需要完整上下文时点「打开会话」。
3. **批量执行**：展开顶部「⚡ 任务队列」，写提示词、选优先级和目标会话（留空则新建会话），点「开始」依次执行；需要多步接力时展开「接力步骤」，每行写一个后续提示词，当前步完成后会自动发给同一会话。
4. **整理与归档**：头部可以批量操作、暂缓单个会话 30 分钟、隐藏或清空「已完成」，也可以导出当前筛选后的队列。
5. **跨会话提问**：展开顶部「问所有会话」，用自然语言问一个跨会话的问题（例如「上次调研得出了什么结论？」），按 Enter 或点「提问」；等待时显示「查询中…」，可随时取消。答案里的 `[n]` 引用和下方来源卡片都可点击跳到对应会话，模型不可用或没有命中时会直接说明原因。

完整的界面说明见[插件介绍页](https://y-adrian.github.io/dsh-radar/)。

## 工作方式

- 宿主（`index.js`）注册以下需登录的路由：
  - `POST /plugins/dsh-radar/sessions`：接收 `{ ids, known }`，用
    `sessionQuery.observeSession` 点读（按持久化 revision 缓存，冷会话未变更不读盘）折叠
    会话日志，返回摘要、首问、末答、消息/轮数、轮次提纲；`known` 里的 `updatedAt`
    与本插件上次折叠的 `updatedAt` 一致时直接复用（不读盘、不列目录）；只有空 id 列表（GET 枚举）才列一次语料。
  - `GET /plugins/dsh-radar/toolcall?session=&call=`：按需取某次工具调用的参数，
    用于批准卡片的中文转译，参数值按隐私上限截断。
  - `GET /plugins/dsh-radar/outline?session=`：按需取某次会议的轮次提纲
    （列表回复只带 `outlineCount`），卡片第一次展开时才拉，取到后留在本地缓存。
  - `GET /plugins/dsh-radar/lineage`：只读返回带父子关系的精简会话列表（`{ id, parentSession, origin, delegationDepth, cwd, createdAt, updatedAt }`，不包含标题、正文或事件），带 ETag 协商缓存；客户端用它把子代理折进谱系树。
  - `GET /plugins/dsh-radar/teams`：AgentTeams 状态路由的兼容回退，读取各工作区 `.agent-teams/<teamId>/team.json` 并投影成与 AgentTeams 相同的团队快照（成员、任务依赖、未读计数；不返回邮件正文），带 ETag 协商缓存；仅在 AgentTeams 自身 `/state` 路由失败时由客户端调用，需要登录。
  - `POST /plugins/dsh-radar/webhook`：接收 `{ url, text }`，校验 URL 属于企业微信 / 飞书 / Lark / 钉钉官方机器人域名（https、默认端口、无内嵌凭据），由 Host 在服务端转发并按渠道构造文本载荷（UTF-8 安全截断到 1800 字节），带超时与上游错误映射；日志不记录 URL 或其密钥。
  - `GET /plugins/dsh-radar/spend`（也接受 `POST { ids }`）：把请求里的会话 id 与当天新建的会话合并去重（最多 200 个），从持有缓存的 `foldSession` 汇总 `{ day, workspaces, generatedAt }`；每个工作区包含今日 `usd / total / sessions / unpriced`，`day` 使用本机日历日，响应带 ETag 协商缓存（`no-store` 兜底）。
  - `POST /plugins/dsh-radar/ask`：接收 `{ question, ids? }`（问题最多 1200 字），先用 `sessionSearch` 全局检索提问与回答，索引不可用时回退到 `listSessions` + 本地折叠；排序截取最多 5 个来源、每个 2 条摘录后，通过 `llm` 与 `agentDefaultModel` 让当前 DSH 默认模型生成带编号引用的回答，返回 `{ status, answer, provider, model, sources, retrieval, scanned }`。无来源或模型不可用时仍保留 `sources`，模型流带 60 秒超时；该路由只读，不写入会话，日志不记录问题内容。
- 客户端（`client.js`，由 `src/` 拼接构建）以 slots 方式挂载：`main` 面板、右侧边栏标签页、
  会话头部入口、两个 `shell.overlay`（批准菜单与提醒弹窗）。
- 刷新：推送驱动。会话列表的 `updatedAt` / `running` 一变（每次持久活动、运行开始/结束），
  面板在 700ms 去抖后拉取一次宿主摘要；空闲时零请求，页面隐藏时延后到可见时补拉，
  另有 60 秒（运行中 30 秒）安全兜底只防漏推。

## 本地数据

浏览器 `localStorage`：

| 键 | 用途 |
| --- | --- |
| `dsh-radar:kanban` | 手动归类（含时间戳，30 分钟过期） |
| `dsh-radar:collapsed` | 分组折叠状态 |
| `dsh-radar:zoom` | 面板缩放 |
| `dsh-radar:sched` | 优先级、虚拟运行时间、累计执行时间 |
| `dsh-radar:finished` | 已完成但未查看的标记 |
| `dsh-radar:snooze` | 搁置的会话与到期时间（30 分钟） |
| `dsh-radar:workspace` | 当前选中的工作区过滤 |
| `dsh-radar:notify-done` | 设为 `0` 关闭完成提示音 |
| `dsh-radar:alert-prefs` | 提醒偏好 JSON：`{dnd, muted:{工作区:true}, maxPriority, focusNotify, webhookUrl, webhookEnabled, digest, budgets:{工作区:美元}, burnTokens}`；`webhookUrl`、预算与烧钱阈值仅保存在本机 |
| `dsh-radar:daily-ledger` | 每日完成计数（最后 14 天），供每日摘要统计昨日完成数 |
| `dsh-radar:digest-day` | 已成功送达每日摘要的本地日期（`YYYY-MM-DD`），用于同日去重 |
| `dsh-radar:command-open` | 指挥视图展开/收起状态（默认展开） |
| `dsh-radar:ask-open` | 跨会话回答区展开/收起状态（默认收起） |

## 反馈与贡献

遇到 Bug 或想提体验建议，中英文都欢迎。**国内用户优先发邮件**，不用登录 GitHub：

- 📮 **反馈邮箱：[dsh_radar@163.com](mailto:dsh_radar@163.com)** — 写明问题现象或期望功能；附上插件版本（面板底部或反馈弹窗里可复制）、DSH 版本、系统 / 浏览器与复现步骤，能帮助我们更快定位。
- 调度台面板底部直接显示反馈邮箱；点「报告 Bug · 功能建议」会打开**反馈弹窗**：先选问题反馈或功能建议，再填写内容与可选的联系方式。运行信息默认附带且可取消勾选，只包含插件 / DSH 版本、浏览器语言、系统和视口，**不会读取或上传任何会话内容**。
- 弹窗里的「用邮件发送」会打开默认邮件客户端并预填主题和正文；若未配置邮件客户端，点「复制反馈内容」后粘贴到任意邮箱发送即可，也可以单独「复制邮箱」。弹窗不会自动发送或上传任何内容。
- 习惯 GitHub 的开发者也可以使用：[报告 Bug](https://github.com/y-Adrian/dsh-radar/issues/new?template=bug_report.yml) / [功能建议](https://github.com/y-Adrian/dsh-radar/issues/new?template=feature_request.yml)；GitHub 入口作为备用方式保留在反馈弹窗和官网 [反馈区](https://y-adrian.github.io/dsh-radar/#feedback-zh) 中，提交前请先搜一下已有 Issue。

## 测试与发布自检

```sh
npm test            # 43 个测试文件：宿主路由、队列、正文搜索、提醒、跨窗提醒中心、Webhook 自检、多代理指挥视图、AgentTeams 兼容回退、花费守门、跨会话回答、反馈通道等
npm run site:check  # 校验 docs/index.html 双语内容/截图/版本与发布一致
npm run shots       # 重新生成 docs/screenshots/{zh,en}-*.png（需要 Playwright Chrome）
npm run pack:check  # 只打包不落盘，检查必需文件齐全、src/测试未泄漏
npm run demo:gif    # 重新生成 docs/demo.gif（需要 rsvg-convert 与 ffmpeg）
```

测试用 React 模拟钩子离线渲染 DOM 树。`react` 优先取本包 `node_modules`（`npm install`
后可用），找不到时回退到 `~/.dsh/profiles/*/node_modules` 的 DSH 自带副本。
覆盖：队列顺序、去重、批准转译、弹窗、声音、悬浮、折叠告警、拖拽归类与 30 分钟过期、
缺失 API 的降级提示、窄屏适配、键盘换列、完成提示音、字典中英文键一致。

## 开发

```sh
npm install        # 仅装 react（测试用）
npm run build      # src/ → client.js（零依赖拼接，无转译）
npm test           # 构建 + 全部离线测试
```

源码分片在 `src/`，按依赖顺序拼接为一个 factory 作用域；改完源文件务必重新构建，
提交前跑 `npm test`。详情页预览图在 `docs/preview.svg`（纯图形、无文字）。

## 已知限制

- 面板列出所有工作区的会话，不按当前工作区过滤（按设计）。
- 手动归类只持续 30 分钟；这是刻意的，避免看板长期背离真实状态。
- 宿主路由需登录，未经鉴权的请求返回 401。
