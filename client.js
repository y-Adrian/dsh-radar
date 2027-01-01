/**
 * Browser half of dsh-radar — the cross-session dispatch board.
 *
 * Data comes from two places:
 *  - live UI status from the framework hook seats (`useSessions`,
 *    `useSessionStatus`): running state, the pending interaction awaiting the
 *    user (approval / question), and completion-unread;
 *  - persisted summaries and user-message outlines from the Host route
 *    `/plugins/dsh-radar/sessions` (a cross-session projection read is
 *    unsupported, so the Host folds the logs).
 *
 * The board is read-only. It never answers, approves or stops anything: it
 * tells you which conversation is waiting and opens it.
 */

window.__ModuleLoader__.load({
  id: 'dsh-radar-board',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState } = React
    // Optional on purpose: unit-test shims only provide React. In the app this
    // lets the alerts menu portal out of the right Sidebar's clipping layer.
    let ReactDOM = null
    try { ReactDOM = require('react-dom') } catch {}
    const createPortal = ReactDOM !== null && typeof ReactDOM.createPortal === 'function' ? ReactDOM.createPortal : null

    const NS = 'radar.board'
    const PANEL_ID = 'radar'
    const ROUTE = '/plugins/dsh-radar/sessions'

    // Injected by scripts/build.mjs from package.json — shown in the footer and prefilled into issue links.
    const RADAR_VERSION = '0.5.20'
    const ISSUE_BASE = 'https://github.com/y-Adrian/dsh-radar/issues/new'
    // Email-first feedback channel: GitHub is not reliably reachable from mainland China.
    const FEEDBACK_EMAIL = 'dsh_radar@163.com'

    const SIDEBAR_TAB_ID = 'radar'
    const SIDEBAR_TAB_KIND = 'radar'
    /** Global (cross-session) switch: should the board be in every session's right Sidebar? */
    const BOARD_ON_KEY = 'dsh-radar:board-on'
    /**
     * The board refreshes from pushes, not from a timer: session activity
     * arrives through the client session list (updatedAt/running), and one
     * coalesced fetch lands shortly after the burst. The safety poll only
     * covers missed pushes (reconnects, dropped events).
     */
    const ACTIVITY_DEBOUNCE_MS = 700
    const ACTIVITY_PENDING_RETRY_MS = 300
    const SAFETY_POLL_MS = 60_000
    /** Same safety net while anything runs: a dropped push must not stall the board. */
    const SAFETY_POLL_ACTIVE_MS = 30_000
    /** On-demand turn outline for one expanded card. */
    const OUTLINE_ROUTE = '/plugins/dsh-radar/outline'
    const REPLY_PATH = '/plugins/dsh-radar/reply'
    /** On-demand Tool call lookup for the approval detail menu. */
    const TOOLCALL_ROUTE = '/plugins/dsh-radar/toolcall'
    /** Cross-session content search (host folds prompts + answers). */
    const SEARCH_ROUTE = '/plugins/dsh-radar/search'
    /** Today's token spend per workspace (host folds usage + price book). */
    const SPEND_ROUTE = '/plugins/dsh-radar/spend'
    /** Desktop app: hand the feedback mailto to the OS mail client (the shell blocks mailto navigation). */
    const OPEN_EMAIL_ROUTE = '/plugins/dsh-radar/open-email'
    /** Board -> root overlay: show this pending approval menu. */
    const MENU_EVENT = 'dsh-radar:approval-menu'
    /** Root overlay -> board: close the approval menu. */
    const MENU_CLOSE_EVENT = 'dsh-radar:approval-menu-close'

    const DICTS = {
      zh: {
        title: 'dsh-radar',
        navLabel: 'dsh-radar',
        searchPlaceholder: '搜索会话、摘要、正文…',
        contentHits: '正文命中',
        contentSearching: '搜索正文…',
        contentSearchNone: '正文里没有找到匹配',
        contentSearchFailed: '正文搜索暂不可用',
        contentSearchRoleUser: '你',
        contentSearchRoleAssistant: '助手',
        refresh: '刷新',
        queueEmpty: '没有正在运行、排队或等待你的会话。',
        allTitle: '全部会话',
        zoomOut: '缩小',
        zoomIn: '放大',
        zoomReset: '重置缩放',
        select: '选择',
        selectHint: '进入批量选择，勾选卡片后一次性暂缓或调优先级',
        batchSnooze: '批量暂缓',
        batchCancel: '取消选择',
        batchPrio: '优先级',
        exportQueue: '导出队列',
        exportCopied: '已复制',
        exportTitle: 'dsh-radar 队列',
        alerts: '提醒',
        alertsTitle: '提醒设置',
        alertsDone: '完成时播放提示音',
        alertsApproval: '批准/提问到达时播放提示音',
        alertsStall: '超过该时长无输出视为卡住',
        alertsMinutes: ' 分钟',
        noSessions: '还没有会话',
        loading: '读取会话…',
        routeUnavailable: '界面已就绪，但 Host 读取端点未挂载（sessionQuery 不可用）。',
        routeError: '读取会话摘要失败',
        statusApproval: '等待批准',
        statusPlan: '等待计划',
        statusQuestion: '等待回答',
        statusUnread: '已完成',
        statusRunning: '运行中',
        statusIdle: '空闲',
        stallTag: '卡住?',
        stallTitle: '运行中但 15 分钟没有日志更新，可能卡住或等待外部输入',
        notifyApproval: '等待批准',
        notifyQuestion: '等待回答',
        notifyPlan: '等待确认计划',
        notifyDone: '任务已完成',
        queueTitle: '任务队列',
        queueHint: '按优先级 P1→P5 依次自动执行（同级按加入顺序）；选定目标会话则向它发送消息，留空则新建会话。执行期间请保持 dsh-radar 面板打开。',
        queuePlaceholder: '输入要执行的提示词…',
        queueTarget: '目标会话',
        queueNewSession: '新建会话…',
        queueCwd: '工作区路径（新建会话时可选）',
        queueCwdDefault: '默认当前工作区：{path}',
        queueAdd: '加入队列',
        queueStart: '▶ 开始',
        queuePause: '⏸ 暂停',
        queueClear: '清除已结束',
        queueEmpty: '队列为空',
        queueIdleActive: '队列已启动，等待新任务；添加提示词后会自动开始。',
        queueNetworkError: '无法连接到 DSH 宿主，请确认 dsh-radar 面板由 DSH 打开后重试。',
        queueQueued: '等待',
        queueRunning: '执行中',
        queueWaiting: '等待你处理',
        queueDone: '已完成',
        queueFailed: '失败',
        queueRetry: '重试',
        queueRemove: '移除',
        queueOpen: '打开',
        queuePriority: '优先级',
        queueWaitingHint: '该会话正在等待你处理，队列已暂停推进；处理完会自动继续。',
        queueThenToggle: '接力步骤',
        queueThenHint: '每行一个后续提示词：当前步骤结束后，自动把下一行发回同一会话继续执行。',
        queueThenPlaceholder: '每行一个后续步骤，例如：\n根据结果补充测试\n最后更新文档',
        queueChain: '接力 {step}/{total}',
        queueChainTitle: '接力第 {step} 步，共 {total} 步；完成后自动发送下一步',
        notifyMergedTitle: '{n} 项待你处理 · dsh-radar',
        alertsQuiet: '勿扰与静音',
        alertsDnd: '勿扰模式（暂不弹系统通知与提示音）',
        alertsMutedWorkspaces: '静音工作区（不弹通知）',
        alertsNoWorkspace: '暂无工作区',
        alertsPrioTitle: '只提醒这些优先级',
        alertsPrioAll: '全部',
        alertsPrioTop2: 'P1–2',
        alertsPrioTop1: '仅 P1',
        alertsPush: '窗口之外',
        alertsNotifyTitle: '桌面通知权限',
        notifyPermGranted: '已允许',
        notifyPermDenied: '已被浏览器拦截',
        notifyPermDefault: '未开启',
        notifyPermUnsupported: '当前环境不支持',
        notifyEnable: '开启桌面通知',
        notifyRetry: '重新请求权限',
        alertsFocusNotify: '窗口聚焦时也弹系统通知',
        alertsBadgeHint: '支持时同步应用角标（Dock / 任务栏）；标签页标题始终显示 ⚠待处理数。',
        alertsWebhookTitle: 'Webhook 远程推送',
        alertsWebhookEnable: '启用企业微信 / 飞书 / 钉钉推送',
        alertsWebhookPlaceholder: '粘贴机器人 Webhook URL（https）',
        alertsWebhookSave: '保存',
        alertsWebhookSaved: '已保存',
        alertsWebhookTest: '发送测试',
        alertsWebhookTesting: '发送中…',
        alertsWebhookOk: '测试消息已送达',
        alertsWebhookFail: '发送失败：{error}',
        alertsWebhookEmpty: '请先填写 Webhook URL',
        alertsWebhookUnrecognized: '无法识别，支持企业微信、飞书 / Lark、钉钉官方机器人域名（https，默认端口）',
        alertsWebhookDetected: '已识别：{provider}',
        alertsWebhookAutoHint: '会话完成或需要你处理时，合并成一条群消息推送；勿扰模式生效。',
        alertsWebhookAutoOk: '已推送到群机器人',
        webhookProviderWecom: '企业微信',
        webhookProviderFeishu: '飞书 / Lark',
        webhookProviderDingtalk: '钉钉',
        webhookTestText: 'dsh-radar 测试消息：Webhook 配置成功。',
        alertsDigestTitle: '每日摘要',
        alertsDigestToggle: '每天推送一次摘要（昨日完成 / 当前待处理）',
        alertsDigestPreview: '昨日完成 {done} 个 · 待处理 {waiting} 个',
        alertsDigestSent: '今日已推送',
        alertsDigestPending: '今日尚未推送，将在首次可用时送达',
        alertsDigestNoChannel: '需允许桌面通知或启用 Webhook 才能送达',
        digestTitle: 'dsh-radar 每日摘要',
        digestBody: '昨天完成 {done} 个，当前等你处理 {waiting} 个。',
        costUnpriced: '未定价',
        costTitle: '按 DSH 价格表估算的本会话花费（USD）',
        costPartial: '{n} 次调用未匹配到价格',
        costUnpricedTitle: 'DSH 价格表里没有该模型，仅显示 token',
        burnTag: '烧钱?',
        burnTitle: '本轮已消耗大量 token，且超过 10 分钟没有新输出',
        budgetTag: '超预算',
        budgetTagTitle: '该工作区今日估算花费已达到日预算',
        notifyBurn: 'Token 消耗异常',
        notifyBurnBody: '{title} · 已消耗 {tokens} tok 且 10 分钟没有新进展',
        notifyBudget: '工作区预算超限',
        notifyBudgetBody: '{workspace} 今日估算 {spent}，已达日预算 {budget}',
        spendTodayTitle: '今日花费',
        spendSetBudgetHint: '在 🔔 提醒设置里为工作区设置日预算',
        spendUnpricedHint: '{n} 次调用未定价，未计入估算',
        alertsSpendTitle: '花费守门',
        alertsBudgetHint: '每个工作区每日预算（USD），留空或 0 表示不限制；达到后当天提醒一次',
        budgetPlaceholder: '日预算 USD',
        alertsBurnTitle: 'Token 消耗异常',
        alertsBurnLabel: '单会话触发 token 数',
        alertsBurnHint: '运行中的会话超过该 token 数且 10 分钟没有新输出时提醒；0 表示关闭',
        spendUsed: '已用 {spent}',
        replyTitle: '直接在当前会话里回复（不切换页面）',
        replyPlaceholder: '输入消息，⌘/Ctrl + Enter 发送',
        replySend: '发送',
        replyHint: '发送到该会话',
        replySending: '发送中…',
        replySent: '已发送',
        replyFailed: '发送失败（会话可能已结束或正在处理）',
        usageTitle: '已消耗 token',
        timelineTitle: '最近消息',
        statusApprovalTitle: '等待批准，需要放行',
        statusPlanTitle: '等待确认计划',
        statusQuestionTitle: '等待回答',
        statusUnreadTitle: '已完成，尚未查看',
        statusRunningTitle: '正在运行',
        statusIdleTitle: '空闲，没有进行中的工作',
        approvalTitle: '批准请求',
        questionOpen: '打开会话',
        questionCustomPlaceholder: '其他回答（可选）',
        questionSubmit: '提交回答',
        questionSubmitting: '提交中…',
        questionFailed: '提交失败：',
        approvalFallbackTool: '工具调用',
        approvalOpenHint: '查看工具参数',
        approvalSession: '会话',
        approvalLoading: '正在读取调用详情…',
        approvalNoArgs: '这个请求没有关联的工具调用详情。',
        approvalArgsError: '读取调用详情失败：',
        approvalFailed: '提交失败：',
        approvalLater: '稍后',
        approvalReject: '拒绝',
        approvalAllow: '批准一次',
        approvalBusy: '提交中…',
        approvalRawToggle: '显示原始参数',
        approvalRawHide: '隐藏原始参数',
        approvalFieldCommand: '命令',
        approvalFieldDescription: '说明',
        approvalFieldFile: '文件',
        approvalFieldPath: '路径',
        approvalFieldEdit: '变更',
        approvalFieldRemoved: '删除',
        approvalFieldAdded: '新增',
        approvalFieldLines: '行',
        approvalFieldContent: '内容',
        approvalFieldUrl: '链接',
        approvalFieldQueries: '查询',
        approvalFieldPattern: '模式',
        approvalFieldPrompt: '任务说明',
        approvalDoCommand: '执行命令：',
        approvalFieldPermission: '触发权限',
        labelSeparator: '：',
        approvalFieldAction: '操作',
        approvalFieldTarget: '目标',
        approvalFieldName: '名称',
        approvalFieldEnabled: '状态',
        approvalFieldSession: '会话',
        approvalFieldTool: '工具',
        approvalFieldLimit: '数量',
        approvalFieldOffset: '偏移',
        approvalFieldMessage: '消息',
        approvalFieldId: '标识',
        approvalFieldSandbox: '沙箱权限',
        approvalFieldJustification: '理由',
        approvalDoPlugin: '插件操作：',
        permSandbox: '提升沙箱权限',
        sandboxModeWorkspaceWrite: '仅工作区写入',
        sandboxModeFullAccess: '完全磁盘访问',
        escalationTarget: '申请访问',
        escalationExplain: '该请求希望临时扩大本会话的沙箱写入范围，仅对本次操作生效；拒绝则保持现有沙箱限制，不会改动任何文件。',
        permCommand: '执行终端命令',
        permFileWrite: '写入本地文件',
        permFileRead: '读取本地文件',
        permNetwork: '访问网络',
        permPlugin: '管理插件与配置',
        permAgent: '启动子代理任务',
        permOther: '调用工具',
        actInstallBundle: '安装插件包',
        actRemoveBundle: '卸载插件包',
        actSetPlugin: '修改插件开关',
        actListPlugins: '查看插件列表',
        actListBundles: '查看插件包列表',
        actSetExemption: '设置版本豁免',
        approvalReasonLabel: '申请说明',
        approvalResourceLabel: '目标资源',
        capCamera: '摄像头（拍照/录像）',
        capMicrophone: '麦克风（录音）',
        capScreen: '屏幕捕获',
        capClipboard: '剪贴板读写',
        capLocation: '位置信息',
        capContacts: '通讯录',
        capCalendar: '日历',
        capNotification: '发送通知',
        capCredentials: '密钥/凭据访问',
        capDevice: '蓝牙/USB 等设备',
        approvalDoOpen: '打开链接：',
        approvalDoSearch: '搜索：',
        approvalDoFile: '访问文件：',
        open: '打开会话',
        outline: '提纲',
        outlineLoading: '正在读取提纲…',
        workspaceAll: '全部工作区',
        snoozeTitle: '搁置 30 分钟',
        snoozeRestore: '恢复搁置',
        doneShow: '已完成',
        doneHidden: '显示已完成',
        doneHide: '隐藏已完成',
        doneClear: '清空已完成',
        doneClearHint: '移除所有「已完成」标记，让卡片回到真实状态',
        batchReadOnly: '批准只读',
        batchConfirm: '确认批准',
        batchTitle: '只读工具的待批准请求，可一次性批准',
        outlineFailed: '提纲读取失败',
        updatedPrefix: '更新',
        turnsPrefix: '轮',
        emptySummary: '（无摘要）',
        subagent: '子代理',
        filterAll: '全部',
        filterWaiting: '等待中',
        errorAuth: '需要浏览器会话认证，无法读取',
        expandPage: '展开',
        toSidebar: '侧栏',
        collapse: '收起',
        close: '关闭',
        dockWaiting: '等待',
        dockRunning: '运行中',
        viewAll: '全部会话',
        guideHint: '跨会话查看谁在等你处理',
        priority: '优先级',
        prioHighest: '最高',
        prioHigh: '高',
        prioMid: '中',
        prioLow: '低',
        prioLowest: '最低',
        prioHint: '从左到右：最高 → 最低；点击色点设置显示优先级。只影响同一分组内的显示顺序，不改变实际执行、提醒或接力队列。运行越久排得越靠后，高优先级后移更慢，新建会话靠前，等待不后移',
        prioOrder: '色点顺序：左 = 最高，右 = 最低（红 → 橙 → 黄 → 蓝 → 灰）',
        keysHint: '快捷键：j/k 选择，Enter 打开，/ 搜索，Esc 取消',
        feedbackCta: '邮件反馈',
        feedbackSubject: 'dsh-radar 用户反馈 v{version}',
        feedbackTypePrompt: '反馈类型（请二选一：保留要发送的那一项，删除另一项）',
        feedbackKindBug: 'Bug / 问题反馈',
        feedbackKindIdea: '功能建议',
        feedbackDescriptionLabel: '反馈内容',
        feedbackDescriptionHint: '请描述遇到的问题，或希望增加 / 改进的功能',
        feedbackStepsLabel: '复现步骤（Bug 反馈请填写）',
        feedbackExpectedLabel: '期望结果（可选）',
        feedbackContactLabel: '联系方式（可选）',
        feedbackDiagnostics: '运行信息（自动生成，可删除）',
        feedbackDiagPlugin: '插件版本',
        feedbackDiagDsh: 'DSH 版本',
        feedbackDiagLocale: '浏览器语言',
        feedbackDiagPlatform: '浏览器 / 系统',
        feedbackDiagViewport: '视口',
        feedbackGithubHint: '习惯 GitHub 的开发者也可以：',
        feedbackGithubBug: 'GitHub Bug',
        feedbackGithubIdea: 'GitHub 建议',
        feedbackMailHint: '点击邮件反馈会直接打开系统默认邮件客户端，并自动生成反馈模板；请在邮件里选择 Bug 或功能建议。若未配置邮件客户端，可复制内容后发送到 dsh_radar@163.com。',
        feedbackOpening: '正在打开系统默认邮件客户端…',
        feedbackOpened: '已请求打开系统邮件客户端；若没有弹出写邮件窗口，请从程序坞或任务栏切到邮件应用。',
        feedbackOpenFailed: '未能自动打开邮件客户端。可复制下面的邮箱或反馈模板，手动发送到 dsh_radar@163.com。',
        feedbackCopyEmail: '复制邮箱',
        feedbackCopyTemplate: '复制反馈模板',
        feedbackCopiedEmail: '已复制邮箱',
        feedbackCopiedTemplate: '已复制反馈模板',
        feedbackCopyFailed: '复制失败，请手动选择并复制。',
        schedHint: '色点仅影响同组显示，不改变实际执行、提醒或接力队列；运行越久越靠后，高优先级后移更慢。',
        kanbanDoing: '进行中',
        kanbanReview: '待你处理',
        kanbanDone: '已完成',
        kanbanReset: '重置归类',
        columnEmpty: '暂无会话',
        groupToggleHint: '点击折叠/展开；把会话拖到其他分组可调整归类',
        unsupported: '当前 DSH 版本缺少会话状态接口，dsh-radar 无法显示任务队列。',
        manualTag: '手动',
        manualTagTitle: '已手动拖动归类，30 分钟后自动恢复真实状态；点右上角 ↺ 立即恢复',
        openToHandle: '打开会话处理',
        runTimeTitle: '累计执行时间（本插件统计）',
        commandTitle: '指挥视图',
        commandHide: '收起指挥视图',
        commandShow: '展开指挥视图',
        commandRefresh: '刷新团队与子代理状态',
        commandSummary: '{teams} 个团队 · {agents} 个子代理 · {workspaces} 个工作区',
        commandCurrentSession: '当前会话',
        commandActiveWorkspace: '当前活跃',
        commandWorkspaceTeams: '{n} 个团队',
        commandWorkspaceAgents: '{n} 个子代理',
        commandWorkspaceSessions: '{n} 个会话',
        commandWorkspaceEmpty: '暂无未归档的可见会话',
        commandUnknownWorkspace: '其他工作区',
        commandScopeLabel: '监控工作区',
        commandScopeAll: '全部 {n} 个',
        commandScopeCount: '{selected} / {total} 个',
        commandScopeTitle: '选择要纳入指挥视图的工作区',
        commandScopeSelectAll: '全选',
        commandScopeClear: '清空',
        commandScopeNone: '未选择工作区。展开「监控工作区」勾选要纳入的工作区。',
        commandScopeActiveHidden: '当前活跃工作区未纳入',
        commandTeamsError: '团队状态读取失败',
        commandLineageError: '子代理谱系读取失败',
        teamFallback: '未命名团队',
        teamCaptain: '队长',
        teamTaskDone: '已完成',
        teamTaskFailed: '失败',
        teamTaskCancelled: '已取消',
        teamTaskRunning: '进行中',
        teamTaskPending: '等待中',
        teamBlocked: '受阻',
        teamWaitingOn: '等待：{deps}',
        teamWaitingDependency: '等待依赖',
        teamWaitingUserApproval: '等你批准',
        teamWaitingUserPlan: '等你审核计划',
        teamWaitingUserQuestion: '等你回答',
        teamActivityWorking: '执行中',
        teamActivityIdle: '空闲',
        teamActivityUnknown: '状态未知',
        teamDependencyMissing: '#{id}（任务不存在）',
        teamUnassigned: '未分配',
        teamStatusHalted: '团队已暂停，等待你恢复。',
        teamStatusPlan: '计划待审核：{task}',
        teamStatusBlocked: '卡在「{task}」，在等 {deps}',
        teamStatusStalled: '「{task}」标为进行中，但执行者 {who} 当前不在工作',
        teamStatusFailed: '任务「{task}」执行失败，等待处理',
        teamStatusProgress: '正在推进「{task}」',
        teamStatusPending: '下一项待领取：{task}',
        teamStatusEmpty: '团队暂无任务',
        teamStatusDone: '所有任务已结束',
        teamUnread: '未读消息 {n}',
        teamMembers: '成员',
        teamNoMembers: '还没有成员',
        teamTasks: '任务',
        teamNoTasks: '还没有任务',
        teamPhaseStaged: '待批准',
        teamPhaseRunning: '执行中',
        teamHalted: '已暂停',
        teamCurrentTask: '当前：',
        teamOpenMember: '打开成员会话',
        askTitle: '问所有会话',
        askSummary: '用自然语言跨会话提问，由默认模型总结并给出处',
        askToggle: '折叠跨会话提问',
        askToggleShow: '展开跨会话提问',
        askPlaceholder: '比如：我们之前是怎么决定缓存策略的？',
        askSubmit: '提问',
        askAsking: '检索并总结…',
        askCancel: '取消',
        askHint: '问题与命中的会话片段会发送给 DSH 的默认模型用于总结；不会写入任何会话。',
        askShortcut: 'Enter 提问，Shift+Enter 换行。',
        askNoSources: '没有找到相关的会话片段。换个说法，或补上项目名、函数名等关键词试试。',
        askErrTooLong: '问题太长了，请精简到 1200 字以内。',
        askErrModelUnavailable: 'DSH 没有配置可用的默认模型，暂时无法生成回答；下面仍展示检索到的出处。',
        askErrModelTimeout: '默认模型响应超时，下面仍展示检索到的出处。',
        askErrModelFailed: '默认模型没能生成回答，请稍后重试；下面仍展示检索到的出处。',
        askErrUnavailable: '跨会话检索暂不可用（sessionQuery 未就绪）。',
        askErrFailed: '提问失败，请稍后重试。',
        askEmptyQuestion: '请输入一个问题。',
        askResultMeta: '基于 {n} 个会话片段',
        askSourcesTitle: '出处 · {n} 个会话',
        askTurn: '第 {n} 轮',
        askOpenSource: '打开会话 {id}',
      },
      en: {
        title: 'dsh-radar',
        navLabel: 'dsh-radar',
        searchPlaceholder: 'Search sessions, summaries, content…',
        contentHits: 'Matched in content',
        contentSearching: 'Searching content…',
        contentSearchNone: 'No matches in message content',
        contentSearchFailed: 'Content search unavailable',
        contentSearchRoleUser: 'You',
        contentSearchRoleAssistant: 'Assistant',
        refresh: 'Refresh',
        queueEmpty: 'Nothing is running, queued, or waiting for you.',
        allTitle: 'All sessions',
        zoomOut: 'Zoom out',
        zoomIn: 'Zoom in',
        zoomReset: 'Reset zoom',
        select: 'Select',
        selectHint: 'Pick cards and snooze or reprioritize them in one go',
        batchSnooze: 'Snooze',
        batchCancel: 'Cancel',
        batchPrio: 'Priority',
        exportQueue: 'Export',
        exportCopied: 'Copied',
        exportTitle: 'dsh-radar queue',
        alerts: 'Alerts',
        alertsTitle: 'Alert settings',
        alertsDone: 'Chime when a task finishes',
        alertsApproval: 'Chime when an approval or question arrives',
        alertsStall: 'Treat as stalled after',
        alertsMinutes: ' min',
        noSessions: 'No sessions yet',
        loading: 'Reading sessions…',
        routeUnavailable: 'The UI is ready, but the Host read route is not mounted (sessionQuery unavailable).',
        routeError: 'Failed to read session summaries',
        statusApproval: 'Approval',
        statusPlan: 'Plan',
        statusQuestion: 'Question',
        statusUnread: 'Done',
        statusRunning: 'Running',
        statusIdle: 'Idle',
        stallTag: 'Stalled?',
        stallTitle: 'Running but no log update for 15 minutes; it may be stuck',
        notifyApproval: 'Awaiting approval',
        notifyQuestion: 'Waiting for your answer',
        notifyPlan: 'Plan needs review',
        notifyDone: 'Task finished',
        queueTitle: 'Task queue',
        queueHint: 'Runs prompts one by one from P1 to P5 (FIFO within a level): a chosen target session receives the message, an empty target creates a new session. Keep the dsh-radar panel open while the queue runs.',
        queuePlaceholder: 'Type a prompt to run…',
        queueTarget: 'Target session',
        queueNewSession: 'New session…',
        queueCwd: 'Workspace path (optional for a new session)',
        queueCwdDefault: 'Default current workspace: {path}',
        queueAdd: 'Add to queue',
        queueStart: '▶ Start',
        queuePause: '⏸ Pause',
        queueClear: 'Clear finished',
        queueEmpty: 'The queue is empty',
        queueIdleActive: 'Queue is running. Add a prompt and it will start automatically.',
        queueNetworkError: 'Could not reach the DSH host. Open dsh-radar inside DSH and try again.',
        queueQueued: 'Queued',
        queueRunning: 'Running',
        queueWaiting: 'Needs you',
        queueDone: 'Done',
        queueFailed: 'Failed',
        queueRetry: 'Retry',
        queueRemove: 'Remove',
        queueOpen: 'Open',
        queuePriority: 'Priority',
        queueWaitingHint: 'This session needs you; the queue is paused and will resume once you respond.',
        queueThenToggle: 'Relay steps',
        queueThenHint: 'One follow-up prompt per line: when the current step finishes, the next line is sent back to the same session automatically.',
        queueThenPlaceholder: 'One follow-up step per line, e.g.\nAdd tests for the result\nUpdate the docs',
        queueChain: 'Relay {step}/{total}',
        queueChainTitle: 'Relay step {step} of {total}; the next step is sent automatically when this one finishes',
        notifyMergedTitle: '{n} items need you · dsh-radar',
        alertsQuiet: 'Quiet mode',
        alertsDnd: 'Do not disturb (no desktop alerts or sounds)',
        alertsMutedWorkspaces: 'Muted workspaces (no desktop alerts)',
        alertsNoWorkspace: 'No workspaces yet',
        alertsPrioTitle: 'Only alert for these priorities',
        alertsPrioAll: 'All',
        alertsPrioTop2: 'P1–2',
        alertsPrioTop1: 'P1 only',
        alertsPush: 'Beyond this window',
        alertsNotifyTitle: 'Desktop notifications',
        notifyPermGranted: 'Allowed',
        notifyPermDenied: 'Blocked by the browser',
        notifyPermDefault: 'Not enabled',
        notifyPermUnsupported: 'Not supported here',
        notifyEnable: 'Enable desktop notifications',
        notifyRetry: 'Request permission again',
        alertsFocusNotify: 'Also show system notifications while this window is focused',
        alertsBadgeHint: 'Syncs the app badge (Dock / taskbar) where supported; the tab title always shows ⚠pending.',
        alertsWebhookTitle: 'Webhook push',
        alertsWebhookEnable: 'Enable WeCom / Feishu / DingTalk push',
        alertsWebhookPlaceholder: 'Paste a bot Webhook URL (https)',
        alertsWebhookSave: 'Save',
        alertsWebhookSaved: 'Saved',
        alertsWebhookTest: 'Send test',
        alertsWebhookTesting: 'Sending…',
        alertsWebhookOk: 'Test message delivered',
        alertsWebhookFail: 'Delivery failed: {error}',
        alertsWebhookEmpty: 'Enter a Webhook URL first',
        alertsWebhookUnrecognized: 'Unrecognized; use an official WeCom, Feishu / Lark, or DingTalk bot domain over https on the default port',
        alertsWebhookDetected: 'Detected: {provider}',
        alertsWebhookAutoHint: 'Finished or needs-you events are merged into one group message; DND applies.',
        alertsWebhookAutoOk: 'Pushed to the group bot',
        webhookProviderWecom: 'WeCom',
        webhookProviderFeishu: 'Feishu / Lark',
        webhookProviderDingtalk: 'DingTalk',
        webhookTestText: 'dsh-radar test message: Webhook is configured correctly.',
        alertsDigestTitle: 'Daily digest',
        alertsDigestToggle: 'Push a digest once a day (yesterday done / current pending)',
        alertsDigestPreview: 'Done yesterday: {done} · Pending now: {waiting}',
        alertsDigestSent: 'Sent today',
        alertsDigestPending: 'Not sent yet today; delivered as soon as a channel is available',
        alertsDigestNoChannel: 'Allow desktop notifications or enable Webhook to deliver it',
        digestTitle: 'dsh-radar daily digest',
        digestBody: 'Finished yesterday: {done}. Waiting for you now: {waiting}.',
        costUnpriced: 'Unpriced',
        costTitle: 'Estimated session cost (USD) from the DSH price book',
        costPartial: '{n} calls had no matching price',
        costUnpricedTitle: 'This model is not in the DSH price book; tokens only',
        burnTag: 'Burning?',
        burnTitle: 'This run has used many tokens and produced no new output for over 10 minutes',
        budgetTag: 'Over budget',
        budgetTagTitle: 'Today\'s estimated spend for this workspace has reached its daily budget',
        notifyBurn: 'Unusual token burn',
        notifyBurnBody: '{title} · {tokens} tok used with no progress for 10 minutes',
        notifyBudget: 'Workspace budget reached',
        notifyBudgetBody: '{workspace} spent an estimated {spent} today, reaching its {budget} daily budget',
        spendTodayTitle: 'Today\'s spend',
        spendSetBudgetHint: 'Set a daily workspace budget in 🔔 alert settings',
        spendUnpricedHint: '{n} calls unpriced, not included in the estimate',
        alertsSpendTitle: 'Spend guard',
        alertsBudgetHint: 'Daily budget per workspace (USD); blank or 0 means no limit. Alerts once per day when reached.',
        budgetPlaceholder: 'Daily USD',
        alertsBurnTitle: 'Token burn alert',
        alertsBurnLabel: 'Tokens per session',
        alertsBurnHint: 'Alert when a running session exceeds this token count with no new output for 10 minutes; 0 disables.',
        spendUsed: '{spent} used',
        replyTitle: 'Reply in this session without switching pages',
        replyPlaceholder: 'Type a message; ⌘/Ctrl + Enter sends',
        replySend: 'Send',
        replyHint: 'Delivered to that session',
        replySending: 'Sending…',
        replySent: 'Sent',
        replyFailed: 'Could not send (session may be finished or busy)',
        usageTitle: 'Tokens used',
        timelineTitle: 'Recent messages',
        statusApprovalTitle: 'Waiting for approval',
        statusPlanTitle: 'Waiting for plan confirmation',
        statusQuestionTitle: 'Waiting for an answer',
        statusUnreadTitle: 'Finished, not viewed yet',
        statusRunningTitle: 'Running',
        statusIdleTitle: 'Idle, nothing in progress',
        approvalTitle: 'Approval request',
        questionOpen: 'Open session',
        questionCustomPlaceholder: 'Other answer (optional)',
        questionSubmit: 'Send answer',
        questionSubmitting: 'Sending…',
        questionFailed: 'Failed to send:',
        approvalFallbackTool: 'Tool call',
        approvalOpenHint: 'Inspect tool arguments',
        approvalSession: 'Session',
        approvalLoading: 'Reading the call details…',
        approvalNoArgs: 'This request has no correlated tool-call detail.',
        approvalArgsError: 'Failed to read the call detail:',
        approvalFailed: 'Submit failed:',
        approvalLater: 'Later',
        approvalReject: 'Reject',
        approvalAllow: 'Allow once',
        approvalBusy: 'Submitting…',
        approvalRawToggle: 'Show raw arguments',
        approvalRawHide: 'Hide raw arguments',
        approvalFieldCommand: 'Command',
        approvalFieldDescription: 'Description',
        approvalFieldFile: 'File',
        approvalFieldPath: 'Path',
        approvalFieldEdit: 'Change',
        approvalFieldRemoved: 'removed',
        approvalFieldAdded: 'added',
        approvalFieldLines: 'line(s)',
        approvalFieldContent: 'Content',
        approvalFieldUrl: 'URL',
        approvalFieldQueries: 'Queries',
        approvalFieldPattern: 'Pattern',
        approvalFieldPrompt: 'Task',
        approvalDoCommand: 'Run: ',
        approvalFieldPermission: 'Triggered permission',
        labelSeparator: ': ',
        approvalFieldAction: 'Action',
        approvalFieldTarget: 'Target',
        approvalFieldName: 'Name',
        approvalFieldEnabled: 'Enabled',
        approvalFieldSession: 'Session',
        approvalFieldTool: 'Tool',
        approvalFieldLimit: 'Limit',
        approvalFieldOffset: 'Offset',
        approvalFieldMessage: 'Message',
        approvalFieldId: 'ID',
        approvalFieldSandbox: 'Sandbox',
        approvalFieldJustification: 'Justification',
        approvalDoPlugin: 'Plugin action:',
        permSandbox: 'Escalate sandbox permissions',
        sandboxModeWorkspaceWrite: 'workspace write only',
        sandboxModeFullAccess: 'full disk access',
        escalationTarget: 'Requested path',
        escalationExplain: 'This request temporarily widens the sandbox write scope for this call only; rejecting keeps the current limits and touches no files.',
        permCommand: 'Run a terminal command',
        permFileWrite: 'Write a local file',
        permFileRead: 'Read a local file',
        permNetwork: 'Access the network',
        permPlugin: 'Manage plugins and settings',
        permAgent: 'Start a subagent task',
        permOther: 'Call a tool',
        actInstallBundle: 'Install plugin bundle',
        actRemoveBundle: 'Remove plugin bundle',
        actSetPlugin: 'Toggle plugin',
        actListPlugins: 'List plugins',
        actListBundles: 'List bundles',
        actSetExemption: 'Set version exemption',
        approvalReasonLabel: 'Request',
        approvalResourceLabel: 'Target',
        capCamera: 'Camera (photo/video)',
        capMicrophone: 'Microphone (recording)',
        capScreen: 'Screen capture',
        capClipboard: 'Clipboard access',
        capLocation: 'Location',
        capContacts: 'Contacts',
        capCalendar: 'Calendar',
        capNotification: 'Notifications',
        capCredentials: 'Keys and credentials',
        capDevice: 'Bluetooth/USB devices',
        approvalDoOpen: 'Open:',
        approvalDoSearch: 'Search:',
        approvalDoFile: 'Access file:',
        open: 'Open',
        outline: 'Outline',
        outlineLoading: 'Loading outline…',
        workspaceAll: 'All workspaces',
        snoozeTitle: 'Snooze 30 min',
        snoozeRestore: 'Unsnooze',
        doneShow: 'Done',
        doneHidden: 'Show done',
        doneHide: 'Hide done',
        doneClear: 'Clear done',
        doneClearHint: 'Remove every finished marker and fall back to the real status',
        batchReadOnly: 'Approve read-only',
        batchConfirm: 'Confirm approve',
        batchTitle: 'Pending approvals for read-only tools; approve them all at once',
        outlineFailed: 'Outline unavailable',
        updatedPrefix: 'updated',
        turnsPrefix: 'turns',
        emptySummary: '(no summary)',
        subagent: 'subagent',
        filterAll: 'All',
        filterWaiting: 'Waiting',
        errorAuth: 'Browser authentication required',
        expandPage: 'Expand',
        toSidebar: 'Sidebar',
        collapse: 'Collapse',
        close: 'Close',
        dockWaiting: 'waiting',
        dockRunning: 'running',
        viewAll: 'All sessions',
        guideHint: 'See across sessions who is waiting for you',
        priority: 'Priority',
        prioHighest: 'Highest',
        prioHigh: 'High',
        prioMid: 'Normal',
        prioLow: 'Low',
        prioLowest: 'Lowest',
        prioHint: 'Left to right: highest -> lowest; click a dot to set display priority. It only changes the display order within the same group — not actual execution, alerts or the task queue. Longer runs drift back, higher priority drifts slower, new sessions start near the front, and waiting sessions stop drifting',
        prioOrder: 'Dot order: left = highest, right = lowest (red -> orange -> yellow -> blue -> grey)',
        keysHint: 'Keys: j/k select, Enter open, / search, Esc clear',
        feedbackCta: 'Email feedback',
        feedbackSubject: 'dsh-radar feedback v{version}',
        feedbackTypePrompt: 'Feedback type (choose one: keep the option you want and delete the other)',
        feedbackKindBug: 'Bug report',
        feedbackKindIdea: 'Feature idea',
        feedbackDescriptionLabel: 'Details',
        feedbackDescriptionHint: 'Describe what went wrong, or the feature you would like to add or improve',
        feedbackStepsLabel: 'Steps to reproduce (for bug reports)',
        feedbackExpectedLabel: 'Expected behaviour (optional)',
        feedbackContactLabel: 'Contact (optional)',
        feedbackDiagnostics: 'Runtime info (generated automatically, safe to delete)',
        feedbackDiagPlugin: 'Plugin version',
        feedbackDiagDsh: 'DSH version',
        feedbackDiagLocale: 'Browser language',
        feedbackDiagPlatform: 'Browser / OS',
        feedbackDiagViewport: 'Viewport',
        feedbackGithubHint: 'GitHub contributors can also use:',
        feedbackGithubBug: 'GitHub bug',
        feedbackGithubIdea: 'GitHub idea',
        feedbackMailHint: 'Clicking Email feedback opens your default mail app with a ready-to-fill template; choose Bug report or Feature idea inside the email. If no mail app is configured, copy the content and send it to dsh_radar@163.com.',
        feedbackOpening: 'Opening your default mail app…',
        feedbackOpened: 'Asked your system mail app to open. If no compose window appears, switch to your mail app from the Dock or taskbar.',
        feedbackOpenFailed: 'Could not open your mail app automatically. Copy the address or the template below and send it to dsh_radar@163.com.',
        feedbackCopyEmail: 'Copy email',
        feedbackCopyTemplate: 'Copy template',
        feedbackCopiedEmail: 'Email copied',
        feedbackCopiedTemplate: 'Template copied',
        feedbackCopyFailed: 'Copy failed; please select and copy manually.',
        schedHint: 'Dots only change display order within a group — not execution, alerts or the task queue. Longer runs drift back; higher priority drifts slower.',
        kanbanDoing: 'Doing',
        kanbanReview: 'Needs you',
        kanbanDone: 'Done',
        kanbanReset: 'Reset columns',
        columnEmpty: 'No sessions',
        groupToggleHint: 'Click to collapse; drag a session to another group to reclassify it',
        unsupported: 'This DSH build does not expose the session services dsh-radar needs.',
        manualTag: 'Manual',
        manualTagTitle: 'Moved by hand; snaps back to the real state after 30 minutes (or use ↺)',
        openToHandle: 'Open session to respond',
        runTimeTitle: 'Accumulated execution time (tracked by the plugin)',
        commandTitle: 'Command view',
        commandHide: 'Collapse command view',
        commandShow: 'Expand command view',
        commandRefresh: 'Refresh teams and subagents',
        commandSummary: '{teams} teams · {agents} subagents · {workspaces} workspaces',
        commandCurrentSession: 'Current session',
        commandActiveWorkspace: 'Active now',
        commandWorkspaceTeams: '{n} teams',
        commandWorkspaceAgents: '{n} subagents',
        commandWorkspaceSessions: '{n} sessions',
        commandWorkspaceEmpty: 'No visible unarchived sessions yet',
        commandUnknownWorkspace: 'Other workspace',
        commandScopeLabel: 'Monitored workspaces',
        commandScopeAll: 'All {n}',
        commandScopeCount: '{selected} / {total}',
        commandScopeTitle: 'Choose which workspaces appear in the command view',
        commandScopeSelectAll: 'Select all',
        commandScopeClear: 'Clear',
        commandScopeNone: 'No workspaces selected. Open Monitored workspaces and tick the ones to include in the command view.',
        commandScopeActiveHidden: 'Active workspace excluded',
        commandTeamsError: 'Could not read team status',
        commandLineageError: 'Could not read subagent lineage',
        teamFallback: 'Untitled team',
        teamCaptain: 'Captain',
        teamTaskDone: 'Done',
        teamTaskFailed: 'Failed',
        teamTaskCancelled: 'Cancelled',
        teamTaskRunning: 'Running',
        teamTaskPending: 'Pending',
        teamBlocked: 'Blocked',
        teamWaitingOn: 'Waiting on: {deps}',
        teamWaitingDependency: 'Waiting on dependency',
        teamWaitingUserApproval: 'Awaiting approval',
        teamWaitingUserPlan: 'Plan review needed',
        teamWaitingUserQuestion: 'Awaiting answer',
        teamActivityWorking: 'Working',
        teamActivityIdle: 'Idle',
        teamActivityUnknown: 'Unknown',
        teamDependencyMissing: '#{id} (task not found)',
        teamUnassigned: 'Unassigned',
        teamStatusHalted: 'Team is halted; resume it to continue.',
        teamStatusPlan: 'Plan awaiting review: {task}',
        teamStatusBlocked: 'Blocked on {task}; waiting for {deps}',
        teamStatusStalled: '{task} is marked running, but {who} is not active',
        teamStatusFailed: 'Task {task} failed and needs attention',
        teamStatusProgress: 'In progress: {task}',
        teamStatusPending: 'Next pending: {task}',
        teamStatusEmpty: 'No tasks in this team yet',
        teamStatusDone: 'All tasks are finished',
        teamUnread: '{n} unread',
        teamMembers: 'Members',
        teamNoMembers: 'No members yet',
        teamTasks: 'Tasks',
        teamNoTasks: 'No tasks yet',
        teamPhaseStaged: 'Staged',
        teamPhaseRunning: 'Active',
        teamHalted: 'Halted',
        teamCurrentTask: 'Now: ',
        teamOpenMember: 'Open member session',
        askTitle: 'Ask all sessions',
        askSummary: 'Ask across sessions in natural language; the default model answers with sources',
        askToggle: 'Collapse cross-session questions',
        askToggleShow: 'Expand cross-session questions',
        askPlaceholder: 'e.g. How did we decide on the cache strategy?',
        askSubmit: 'Ask',
        askAsking: 'Searching & summarizing…',
        askCancel: 'Cancel',
        askHint: 'Your question and matched session excerpts are sent to the default model in DSH for summarization; nothing is written to any session.',
        askShortcut: 'Enter to ask, Shift+Enter for a new line.',
        askNoSources: 'No matching session excerpts. Try different wording or add a project, function, or feature name.',
        askErrTooLong: 'That question is too long; keep it under 1,200 characters.',
        askErrModelUnavailable: 'No default chat model is configured in DSH, so an answer cannot be generated; the retrieved sources are shown below.',
        askErrModelTimeout: 'The default model timed out; the retrieved sources are shown below.',
        askErrModelFailed: 'The default model could not produce an answer; try again later. The retrieved sources are below.',
        askErrUnavailable: 'Cross-session retrieval is unavailable (sessionQuery is not ready).',
        askErrFailed: 'The question failed; try again later.',
        askEmptyQuestion: 'Enter a question.',
        askResultMeta: 'Based on excerpts from {n} sessions',
        askSourcesTitle: 'Sources · {n} sessions',
        askTurn: 'Turn {n}',
        askOpenSource: 'Open session {id}',
      },
    }

    /* ---------------------------------------------------------------- */
    /* Helpers                                                          */
    /* ---------------------------------------------------------------- */

    function shortPath(cwd) {
      if (typeof cwd !== 'string' || cwd === '') return ''
      const parts = cwd.split('/').filter(Boolean)
      return parts.length === 0 ? '' : parts[parts.length - 1]
    }

    function formatTokens(value) {
  if (typeof value !== 'number' || value <= 0) return '0'
  if (value < 1000) return String(Math.round(value))
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`
  return `${(value / 1_000_000).toFixed(1)}m`
}

    function formatUsd(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return ''
      if (value === 0) return '$0'
      if (value < 0.01) return `$${value.toFixed(4)}`
      if (value < 1) return `$${value.toFixed(3)}`
      return `$${value.toFixed(2)}`
    }

    /** Token burn counts total tokens and only makes sense for a run that is allowed to sit. */
    const BURN_STALL_MS = 10 * 60_000
    function burnTokensOf(prefs) {
      if (prefs === null || typeof prefs !== 'object') return 50_000
      const raw = prefs.burnTokens
      return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 50_000
    }
    function burnStalled(row, burnTokens, now) {
      const threshold = typeof burnTokens === 'number' && Number.isFinite(burnTokens) ? burnTokens : 50_000
      if (threshold <= 0 || row === null || typeof row !== 'object' || row.running !== true) return false
      const usage = row.extras !== undefined ? row.extras.usage : undefined
      const total = usage !== undefined && typeof usage.total === 'number' ? usage.total : 0
      if (total < threshold) return false
      if (typeof row.updatedAt !== 'number' || typeof now !== 'number') return false
      return now - row.updatedAt >= BURN_STALL_MS
    }

function formatRunTime(ms) {
      const total = Math.max(0, Math.round((ms || 0) / 1000))
      const hours = Math.floor(total / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      const seconds = total % 60
      if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`
      if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`
      return `${seconds}s`
    }

    function compactAge(ms) {
      if (typeof ms !== 'number' || ms <= 0) return ''
      const delta = Date.now() - ms
      if (delta < 60_000) return 'now'
      const minutes = Math.floor(delta / 60_000)
      if (minutes < 60) return `${minutes}m`
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return `${hours}h`
      const days = Math.floor(hours / 24)
      return `${days}d`
    }

    const SHOW_DONE_KEY = 'dsh-radar:done-visible'
    const LEGACY_SHOW_DONE_KEY = 'dsh-radar:show-done'
    function loadShowDone() {
      try {
        const current = window.localStorage.getItem(SHOW_DONE_KEY)
        if (current === '0') return false
        if (current === '1') return true
        // Older builds persisted hidden Done under another key. Ignore that
        // stale preference so upgrading never leaves completed Sessions hidden.
        try {
          if (typeof window.localStorage.removeItem === 'function') window.localStorage.removeItem(LEGACY_SHOW_DONE_KEY)
        } catch { /* storage may be unavailable */ }
        return true
      } catch { return true }
    }
    function storeShowDone(value) {
      try { window.localStorage.setItem(SHOW_DONE_KEY, value ? '1' : '0') } catch { /* storage may be unavailable */ }
    }

    const STALL_KEY = 'dsh-radar:stall-minutes'
    const STALL_CHOICES = [10, 15, 30]
    function stallMinutes() {
      try {
        const value = Number(window.localStorage.getItem(STALL_KEY))
        if (STALL_CHOICES.includes(value)) return value
      } catch { /* storage may be unavailable */ }
      return 15
    }
    function stallMs() { return stallMinutes() * 60_000 }
    function storeStallMinutes(value) {
      try {
        window.localStorage.setItem(STALL_KEY, String(value))
      } catch { /* storage may be unavailable */ }
    }

    function pendingKind(status) {
      if (status === undefined || status.pendingInteraction === undefined) return undefined
      const kind = status.pendingInteraction.kind
      if (typeof kind !== 'string' || kind === '') return 'question'
      return kind
    }

    function priorityOf(status) {
      const kind = pendingKind(status)
      if (kind === 'approval') return 0
      if (kind === 'plan' || kind === 'plan-review') return 1
      if (kind !== undefined) return 2
      if (status !== undefined && status.completionUnread === true) return 3
      if (status !== undefined && status.running === true) return 4
      return 5
    }

    function statusLabel(t, status, finished) {
      const kind = pendingKind(status)
      if (kind === 'approval') return { text: t('statusApproval'), tone: 'danger', title: t('statusApprovalTitle') }
      if (kind === 'plan' || kind === 'plan-review') return { text: t('statusPlan'), tone: 'plan', title: t('statusPlanTitle') }
      if (kind !== undefined) return { text: t('statusQuestion'), tone: 'warn', title: t('statusQuestionTitle') }
      if (status !== undefined && status.running === true) {
        return { text: t('statusRunning'), tone: 'info', title: t('statusRunningTitle') }
      }
      if ((status !== undefined && status.completionUnread === true) || finished === true) {
        return { text: t('statusUnread'), tone: 'ok', title: t('statusUnreadTitle') }
      }
      return { text: t('statusIdle'), tone: 'muted', title: t('statusIdleTitle') }
    }

    // A row belongs to the Done column when it was finished while the board
    // was watching (local marker) OR when DSH still reports it as finished
    // but unviewed (completionUnread). Already-finished background Sessions
    // never pass through a local running -> stopped transition, so relying on
    // the marker alone made them vanish from every column.
    function rowIsDone(row) {
      if (row === undefined || row === null) return false
      const status = row.status
      // Live activity always wins over a stale local marker.
      if (row.running === true || (status !== undefined && status !== null && status.running === true)) return false
      if (status !== undefined && status !== null && status.pendingInteraction !== undefined) return false
      if (row.finished === true || row.unread === true) return true
      return status !== undefined && status !== null && status.completionUnread === true
    }

    const TONE = {
      danger: 'var(--dsw-alias-state-error-primary)',
      warn: 'var(--dsw-alias-state-warning-primary)',
      plan: 'var(--dsw-alias-state-warning-primary)',
      info: 'var(--dsw-alias-state-business-primary)',
      ok: 'var(--dsw-alias-state-success-primary)',
      muted: 'var(--dsw-alias-label-tertiary)',
    }

    // One colour per task state. Distinct hues so a column of states reads
    // at a glance: running green, waiting-for-approval red, waiting-for-answer
    // orange, waiting-for-plan amber, finished blue, idle grey.
    const STATUS_STYLE = {
      danger: { background: '#FDECEC', color: '#B73535', borderColor: '#F1B7B4' },
      plan: { background: '#FBF6E3', color: '#8A6A00', borderColor: '#E7D190' },
      warn: { background: '#FDF0E6', color: '#A9540E', borderColor: '#F2C79B' },
      info: { background: '#EAEDFB', color: '#4150B8', borderColor: '#C6CCF1' },
      ok: { background: '#E7F6EC', color: '#1D7A3C', borderColor: '#A9D9BB' },
      muted: { background: '#F0F1F4', color: '#6B6E7A', borderColor: '#DADDDF' },
    }


    const FINISHED_KEY = 'dsh-radar:finished'
    const SNOOZE_KEY = 'dsh-radar:snooze'
    const WORKSPACE_KEY = 'dsh-radar:workspace'
    const SNOOZE_MS = 30 * 60_000
    const FINISHED_TTL_MS = 7 * 24 * 60 * 60 * 1000

    /**
     * Sessions that finished while the board was watching them. A finished row
     * stays in the queue (as 已完成) until the user opens that session, views it
     * in the workspace, or it starts running again.
     */
    function loadFinished() {
      try {
        const raw = window.localStorage.getItem(FINISHED_KEY)
        if (typeof raw !== 'string' || raw === '') return {}
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object') return {}
        const fresh = {}
        const now = Date.now()
        for (const key of Object.keys(parsed)) {
          if (typeof parsed[key] === 'number' && now - parsed[key] < FINISHED_TTL_MS) fresh[key] = parsed[key]
        }
        return fresh
      } catch {
        return {}
      }
    }

    function storeFinished(next) {
      try {
        window.localStorage.setItem(FINISHED_KEY, JSON.stringify(next))
      } catch {
        /* storage can be unavailable; markers then only last for this mount */
      }
    }

    /** id -> epoch ms until which the card stays hidden. */
    function loadSnooze() {
      try {
        const raw = window.localStorage.getItem(SNOOZE_KEY)
        if (typeof raw !== 'string' || raw === '') return {}
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object') return {}
        const now = Date.now()
        const fresh = {}
        for (const key of Object.keys(parsed)) {
          if (typeof parsed[key] === 'number' && parsed[key] > now) fresh[key] = parsed[key]
        }
        return fresh
      } catch {
        return {}
      }
    }

    function storeSnooze(next) {
      try {
        window.localStorage.setItem(SNOOZE_KEY, JSON.stringify(next))
      } catch {
        /* optional */
      }
    }

    /** '' = all workspaces; otherwise a path leaf like "dsh-radar". */
    function loadWorkspace() {
      try {
        const raw = window.localStorage.getItem(WORKSPACE_KEY)
        return typeof raw === 'string' ? raw : ''
      } catch {
        return ''
      }
    }

    function storeWorkspace(next) {
      try {
        window.localStorage.setItem(WORKSPACE_KEY, next)
      } catch {
        /* optional */
      }
    }

    /** Leaf of a cwd, so ~/a/b and /x/b group together. */
    function cwdGroup(cwd) {
      if (typeof cwd !== 'string' || cwd === '') return ''
      const parts = cwd.split('/').filter(Boolean)
      return parts.length === 0 ? '' : parts[parts.length - 1]
    }

    /* ---------------------------------------------------------------- */
    /* Persisted summaries                                              */
    /* ---------------------------------------------------------------- */

    function usePersisted(sessions, running) {
      const idsKey = sessions !== undefined && sessions.phase === 'ready'
        ? (sessions.ids || []).join('|')
        : ''
      // Push signal, not a clock: durable activity bumps updatedAt and a run
      // transition flips running, so this digest moves exactly when a summary
      // may have changed. The board refetches once after such a burst.
      const listStamp = sessions !== undefined && sessions.phase === 'ready'
        ? (sessions.ids || []).map(id => {
            const row = sessions.byId !== undefined ? sessions.byId[id] : undefined
            const updatedAt = row !== undefined && typeof row.updatedAt === 'number' ? row.updatedAt : 0
            return id + ':' + updatedAt + ':' + (row !== undefined && row.running === true ? 1 : 0)
          }).join('|')
        : ''
      const [state, setState] = useState({ phase: 'idle', byId: {}, error: undefined })
      const knownRef = useRef({})
      const runningRef = useRef(running === true)
      runningRef.current = running === true
      const initializedRef = useRef(false)
      const inflightRef = useRef(false)
      const pendingRef = useRef(false)

      useEffect(() => {
        if (idsKey === '') {
          setState({ phase: 'ready', byId: {}, error: undefined })
          return undefined
        }
        let cancelled = false
        let timer
        // Remember the last known updatedAt per session so the host can skip
        // re-folding logs whose mtime did not move (the common steady state).
        const known = knownRef.current
        const later = delay => {
          if (timer !== undefined) clearTimeout(timer)
          timer = setTimeout(() => {
            timer = undefined
            void load()
          }, delay)
        }
        const load = async () => {
          if (inflightRef.current) {
            // A burst arrived mid-flight: fetch once more when it settles.
            pendingRef.current = true
            return
          }
          if (typeof document !== 'undefined' && document.hidden === true) {
            // Hidden tab: skip the network; visibilitychange catches up.
            pendingRef.current = true
            return
          }
          inflightRef.current = true
          try {
            const response = await fetch(ROUTE, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ids: idsKey.split('|'), known }),
            })
            if (!response.ok) {
              if (!cancelled) {
                setState(previous => ({
                  ...previous,
                  phase: previous.phase === 'ready' ? 'ready' : 'error',
                  error: `HTTP ${response.status}`,
                }))
              }
            } else {
              const data = await response.json()
              const byId = {}
              const list = data !== null && Array.isArray(data.sessions) ? data.sessions : []
              for (const entry of list) {
                if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string') continue
                byId[entry.id] = entry
                if (typeof entry.updatedAt === 'number') known[entry.id] = entry.updatedAt
              }
              if (!cancelled) {
                setState({
                  phase: data !== null && data.unavailable === 'sessionQuery' ? 'unavailable' : 'ready',
                  byId,
                  error: undefined,
                })
              }
            }
          } catch (error) {
            if (!cancelled) {
              setState(previous => ({
                ...previous,
                phase: previous.phase === 'ready' ? 'ready' : 'error',
                error: error instanceof Error ? error.message : String(error),
              }))
            }
          } finally {
            inflightRef.current = false
            if (!cancelled) {
              if (pendingRef.current) {
                pendingRef.current = false
                later(ACTIVITY_PENDING_RETRY_MS)
              } else {
                later(runningRef.current ? SAFETY_POLL_ACTIVE_MS : SAFETY_POLL_MS)
              }
            }
          }
        }
        if (!initializedRef.current) {
          initializedRef.current = true
          void load()
        } else {
          // Every activity burst re-runs this effect; the trailing timer is
          // reset each time, so a busy session produces about one fetch per
          // quiet window instead of one per poll tick.
          later(ACTIVITY_DEBOUNCE_MS)
        }
        const onVisible = () => {
          if (typeof document !== 'undefined' && document.hidden !== true) void load()
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          cancelled = true
          if (timer !== undefined) clearTimeout(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [idsKey, listStamp])

      return state
    }

    /**
     * Today's spend per workspace. The host folds usage lives from active and
     * recently created sessions; polling every minute is enough for a budget
     * warning. Hidden tabs skip the network and catch up when visible again.
     */
    function useSpend(idsKey) {
      const [state, setState] = useState(null)
      useEffect(() => {
        let cancelled = false
        let inflight = false
        const ids = typeof idsKey === 'string' && idsKey !== '' ? idsKey.split('|') : []
        const load = async () => {
          if (inflight) return
          if (typeof document !== 'undefined' && document.hidden === true) return
          inflight = true
          try {
            const response = await fetch(SPEND_ROUTE, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ids }),
            })
            if (!response.ok) return
            const data = await response.json()
            if (!cancelled && data !== null && typeof data === 'object') {
              setState({
                day: typeof data.day === 'string' ? data.day : '',
                workspaces: data.workspaces !== null && typeof data.workspaces === 'object' ? data.workspaces : {},
                generatedAt: typeof data.generatedAt === 'number' ? data.generatedAt : Date.now(),
              })
            }
          } catch {
            /* keep the previous snapshot; the next poll retries */
          } finally {
            inflight = false
          }
        }
        void load()
        const timer = setInterval(() => { void load() }, 60_000)
        const onVisible = () => {
          if (typeof document !== 'undefined' && document.hidden !== true) void load()
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
        return () => {
          cancelled = true
          clearInterval(timer)
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
        }
      }, [idsKey])
      return state
    }

    /* ---------------------------------------------------------------- */
    /* Rows                                                             */
    /* ---------------------------------------------------------------- */

    function shortSessionId(id) {
      if (typeof id !== 'string') return ''
      const trimmed = id.startsWith('session-') ? id.slice(8) : id
      return trimmed.slice(0, 6)
    }

    /** Append a short id when two visible rows share a title, so they never look identical. */
    function disambiguateTitles(rows) {
      const counts = new Map()
      for (const row of rows) counts.set(row.title, (counts.get(row.title) || 0) + 1)
      return rows.map(row => {
        if ((counts.get(row.title) || 0) < 2) return row
        return { ...row, title: `${row.title} · ${shortSessionId(row.id)}` }
      })
    }

    function buildRows(sessions, statuses, persisted) {
      if (sessions === undefined || sessions.phase !== 'ready') return []
      const rows = []
      // The Host list can repeat an id (live + retained views); the sidebar dedupes
      // defensively, so the board does the same: first occurrence wins.
      const accounted = new Set()
      for (const id of sessions.ids || []) {
        if (accounted.has(id)) continue
        accounted.add(id)
        const summary = sessions.byId[id] || {}
        const status = statuses !== undefined && typeof statuses.get === 'function'
          ? statuses.get(id)
          : undefined
        const extras = persisted.byId[id]
        rows.push({
          id,
          title: summary.displayTitle || summary.title || id,
          cwd: summary.cwd,
          updatedAt: typeof summary.updatedAt === 'number' ? summary.updatedAt : undefined,
          blank: summary.blank === true,
          origin: summary.origin,
          parentSession: typeof summary.parentSession === 'string' && summary.parentSession !== '' ? summary.parentSession : undefined,
          delegationDepth: typeof summary.delegationDepth === 'number' && Number.isFinite(summary.delegationDepth) && summary.delegationDepth > 0 ? summary.delegationDepth : undefined,
          retained: summary.retainedBy !== undefined && summary.retainedBy.mainView > 0,
          status,
          priority: priorityOf(status),
          running: status !== undefined ? status.running === true : false,
          waiting: status !== undefined && status.pendingInteraction !== undefined,
          unread: status !== undefined && status.completionUnread === true,
          extras: extras !== undefined && extras !== null && extras.error === undefined ? extras : undefined,
          extrasError: extras !== undefined && extras !== null && extras.error !== undefined ? extras.error : undefined,
        })
      }
      return rows
    }

    /** Splits text into plain parts and <mark> nodes for the search tokens. */
    function highlightNodes(text, terms) {
      const list = Array.isArray(terms) ? terms.filter(term => typeof term === 'string' && term !== '') : []
      if (list.length === 0 || typeof text !== 'string') return text
      const escaped = list.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      let parts
      try {
        parts = text.split(new RegExp('(' + escaped.join('|') + ')', 'gi'))
      } catch {
        return text
      }
      if (parts.length <= 1) return text
      return parts.map((part, index) => (index % 2 === 1
        ? h('mark', { key: 'mark' + index, style: S.mark }, part)
        : part))
    }

    /**
     * Parses the search box into free text plus filters:
     *   @name          workspace (cwd basename) contains name
     *   status:<kind>  running | approval | question | plan | done | stalled | waiting
     *   p:<1-5>        exact priority
     */
    function parseQuery(query) {
      const parsed = { terms: [], cwd: '', status: '', priority: 0 }
      const words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
      for (const word of words) {
        if (word.startsWith('@') && word.length > 1) parsed.cwd = word.slice(1)
        else if (word.startsWith('status:') && word.length > 7) parsed.status = word.slice(7)
        else if (word.startsWith('p:') && word.length > 2) {
          const priority = Number(word.slice(2))
          if (priority >= 1 && priority <= 5) parsed.priority = priority
        } else parsed.terms.push(word)
      }
      return parsed
    }

    function statusMatches(row, wanted) {
      const kind = pendingKind(row.status)
      switch (wanted) {
        case 'waiting': return kind !== undefined
        case 'running': return row.running === true
        case 'approval': return kind === 'approval'
        case 'question': return kind === 'question'
        case 'plan': return kind === 'plan-review'
        case 'done': return rowIsDone(row)
        case 'stalled': return stallMs() > 0 && row.running === true && typeof row.updatedAt === 'number' && Date.now() - row.updatedAt > stallMs()
        default: return true
      }
    }

    function matches(row, query) {
      if (typeof query !== 'string' || query.trim() === '') return true
      const parsed = parseQuery(query)
      if (parsed.cwd !== '' && shortPath(row.cwd).toLowerCase().indexOf(parsed.cwd) === -1) return false
      if (parsed.priority !== 0 && row.priority !== parsed.priority) return false
      if (parsed.status !== '' && !statusMatches(row, parsed.status)) return false
      if (parsed.terms.length === 0) return true
      const extras = row.extras
      const haystack = [
        row.title,
        row.id,
        row.cwd || '',
        extras !== undefined && extras.summary ? extras.summary : '',
        // The list reply is lean: outlines arrive on demand, so search only
        // sees loaded outlines; title/summary always participate.
        extras !== undefined && Array.isArray(extras.outline)
          ? extras.outline.map(entry => `${entry.prompt} ${entry.response || ''}`).join(' ')
          : '',
      ].join('\n').toLowerCase()
      return parsed.terms.every(term => haystack.includes(term))
    }

    /* ---------------------------------------------------------------- */
    /* CFS-inspired ordering                                            */
    /* ---------------------------------------------------------------- */

    const SCHED_KEY = 'dsh-radar:sched'
    const ZOOM_KEY = 'dsh-radar:zoom'
    const ZOOM_MIN = 0.75
    const ZOOM_MAX = 1.4
    /** 5 % per click: fine grained enough to fit narrow sidebars. */
    const ZOOM_STEP = 0.05

    function clampZoom(value) {
      if (typeof value !== 'number' || Number.isNaN(value)) return 1
      return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100))
    }

    function loadZoom() {
      if (typeof window === 'undefined' || window.localStorage === undefined) return 1
      try {
        const raw = window.localStorage.getItem(ZOOM_KEY)
        const parsed = raw === null ? NaN : Number.parseFloat(raw)
        return Number.isNaN(parsed) ? 1 : clampZoom(parsed)
      } catch {
        return 1
      }
    }

    function saveZoom(zoom) {
      if (typeof window === 'undefined' || window.localStorage === undefined) return
      try {
        window.localStorage.setItem(ZOOM_KEY, String(zoom))
      } catch {}
    }

    const ALERTS_MENU_GAP = 8
    const ALERTS_MENU_OFFSET = 6
    const ALERTS_MENU_MAX_WIDTH = 320
    const ALERTS_MENU_MAX_HEIGHT = 680

    /**
     * Place the alerts menu in viewport coordinates. The right Sidebar can be
     * narrower than a desktop window, so a 100vw-based width still lets a fixed
     * 320px panel hang off the pane and get clipped. Clamp to the radar pane
     * horizontally and to whichever side of the bell has more room vertically.
     */
    function alertsMenuLayout(anchor, pane, viewportWidth, viewportHeight) {
      const vw = typeof viewportWidth === 'number' && Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280
      const vh = typeof viewportHeight === 'number' && Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 720
      const numberOf = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
      const rect = anchor !== null && typeof anchor === 'object' ? anchor : {}
      const box = pane !== null && typeof pane === 'object' ? pane : {}
      const hasPane = typeof box.left === 'number' && Number.isFinite(box.left) &&
        typeof box.right === 'number' && Number.isFinite(box.right) && box.right > box.left
      let paneLeft = 0
      let paneRight = vw
      if (hasPane) {
        const left = Math.max(0, Math.min(vw, box.left))
        const right = Math.max(0, Math.min(vw, box.right))
        if (right > left) {
          paneLeft = left
          paneRight = right
        }
      }
      const innerLeft = paneLeft + ALERTS_MENU_GAP
      const innerRight = paneRight - ALERTS_MENU_GAP
      const width = Math.max(0, Math.min(ALERTS_MENU_MAX_WIDTH, innerRight - innerLeft))
      const anchorRight = numberOf(rect.right, vw - ALERTS_MENU_GAP)
      const anchorEdge = Math.min(innerRight, Math.max(innerLeft, anchorRight))
      const left = Math.max(innerLeft, Math.min(anchorEdge - width, innerRight - width))
      const anchorTop = numberOf(rect.top, ALERTS_MENU_GAP)
      const anchorBottom = numberOf(rect.bottom, anchorTop)
      const belowTop = anchorBottom + ALERTS_MENU_OFFSET
      const aboveBottom = anchorTop - ALERTS_MENU_OFFSET
      const belowSpace = Math.max(0, vh - ALERTS_MENU_GAP - belowTop)
      const aboveSpace = Math.max(0, aboveBottom - ALERTS_MENU_GAP)
      const placeAbove = belowSpace < 220 && aboveSpace > belowSpace
      const maxHeight = Math.min(ALERTS_MENU_MAX_HEIGHT, placeAbove ? aboveSpace : belowSpace)
      return placeAbove
        ? { left, width, top: null, bottom: Math.max(ALERTS_MENU_GAP, vh - aboveBottom), maxHeight }
        : { left, width, top: belowTop, bottom: null, maxHeight }
    }

    /* ---------------------------------------------------------------- */
    /* Kanban view (borrowed from Vibe Kanban's session board)          */
    /* ---------------------------------------------------------------- */

    const KANBAN_KEY = 'dsh-radar:kanban'
    const COLLAPSE_KEY = 'dsh-radar:collapsed'
    // A dragged column is a personal override, not a truth claim: after half an
    // hour the session snaps back to its real state so the board cannot lie.
    const KANBAN_OVERRIDE_TTL_MS = 30 * 60 * 1000
    // Idle sessions are not part of the queue: nothing to start, nothing to
    // approve, nothing to read. Only actionable states get a column.
    const KANBAN_COLUMNS = [
      { id: 'doing', labelKey: 'kanbanDoing' },
      { id: 'review', labelKey: 'kanbanReview' },
      { id: 'done', labelKey: 'kanbanDone' },
    ]
    const KANBAN_IDS = KANBAN_COLUMNS.map(column => column.id)

    function loadKanban() {
      if (typeof window === 'undefined' || window.localStorage === undefined) return {}
      try {
        const parsed = JSON.parse(window.localStorage.getItem(KANBAN_KEY) || '{}')
        if (parsed === null || typeof parsed !== 'object') return {}
        const next = {}
        for (const id of Object.keys(parsed)) {
          const raw = parsed[id]
          // Older builds stored the bare column id; migrate to { column, at }.
          const entry = typeof raw === 'string' ? { column: raw, at: 0 } : raw
          if (entry !== null && typeof entry === 'object' && KANBAN_IDS.indexOf(entry.column) !== -1) {
            next[id] = { column: entry.column, at: typeof entry.at === 'number' ? entry.at : 0 }
          }
        }
        return next
      } catch {
        return {}
      }
    }

    function saveKanban(columns) {
      if (typeof window === 'undefined' || window.localStorage === undefined) return
      try {
        window.localStorage.setItem(KANBAN_KEY, JSON.stringify(columns))
      } catch {}
    }

    function loadCollapsed() {
      if (typeof window === 'undefined' || window.localStorage === undefined) return {}
      try {
        const parsed = JSON.parse(window.localStorage.getItem(COLLAPSE_KEY) || '{}')
        if (parsed === null || typeof parsed !== 'object') return {}
        const next = {}
        for (const id of Object.keys(parsed)) {
          if (parsed[id] === true && KANBAN_IDS.indexOf(id) !== -1) next[id] = true
        }
        return next
      } catch {
        return {}
      }
    }

    function saveCollapsed(collapsed) {
      if (typeof window === 'undefined' || window.localStorage === undefined) return
      try {
        window.localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsed))
      } catch {}
    }

    const NICE_0_LOAD = 1024
    // CFS maps a nice step to roughly 1.25x weight; the five levels span a ~87x
    // spread of virtual-time growth rates.
    // Colour ladder follows the Jira / kanban convention for five tiers:
    // red = will block progress, orange = blocks progress, yellow = may affect,
    // blue = minor, grey = trivial. Fixed hues so they stay distinguishable in
    // both light and dark themes; left -> right is highest -> lowest.
    const PRIORITY_LEVELS = [
      { nice: -10, key: 'prioHighest', color: '#E5484D' },
      { nice: -5, key: 'prioHigh', color: '#F76B15' },
      { nice: 0, key: 'prioMid', color: '#E2B203' },
      { nice: 5, key: 'prioLow', color: '#3E63DD' },
      { nice: 10, key: 'prioLowest', color: '#8B8D98' },
    ]

    function weightOf(nice) {
      return Math.round(NICE_0_LOAD * Math.pow(1.25, -nice))
    }

    function levelOf(nice) {
      let best = PRIORITY_LEVELS[2]
      for (const level of PRIORITY_LEVELS) {
        if (Math.abs(level.nice - nice) < Math.abs(best.nice - nice)) best = level
      }
      return best
    }

    function loadSched() {
      const fallback = { byId: {} }
      try {
        const raw = window.localStorage.getItem(SCHED_KEY)
        if (typeof raw !== 'string' || raw === '') return fallback
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object') return fallback
        if (parsed.byId === null || typeof parsed.byId !== 'object') return fallback
        const byId = {}
        for (const [id, entry] of Object.entries(parsed.byId)) {
          if (entry === null || typeof entry !== 'object') continue
          byId[id] = {
            nice: typeof entry.nice === 'number' && Number.isFinite(entry.nice) ? entry.nice : 0,
            vruntime: typeof entry.vruntime === 'number' && Number.isFinite(entry.vruntime) && entry.vruntime >= 0
              ? entry.vruntime
              : undefined,
            lastTick: typeof entry.lastTick === 'number' && Number.isFinite(entry.lastTick) ? entry.lastTick : 0,
            runMs: typeof entry.runMs === 'number' && Number.isFinite(entry.runMs) && entry.runMs >= 0
              ? entry.runMs
              : 0,
          }
        }
        return { byId }
      } catch {
        return fallback
      }
    }

    function saveSched(state) {
      try {
        window.localStorage.setItem(SCHED_KEY, JSON.stringify({ byId: state.byId }))
      } catch {
        /* storage can be unavailable; ordering then only lasts for this mount */
      }
    }

    /**
     * Advance virtual run times. A Session that is running consumes virtual time
     * at `NICE_0_LOAD / weight` per second — the heavier the weight (the higher
     * the priority), the slower its virtual time grows and the earlier it keeps
     * sorting. A waiting Session accrues nothing, and a Session first seen starts
     * at the smallest virtual time, so new background work is served first.
     */
    function tickSched(state, rows, now) {
      let min = Infinity
      for (const row of rows) {
        const entry = state.byId[row.id]
        if (entry !== undefined && entry.vruntime !== undefined && entry.vruntime < min) min = entry.vruntime
      }
      if (min === Infinity) min = 0
      let changed = false
      const byId = { ...state.byId }
      for (const row of rows) {
        const entry = byId[row.id]
        if (row.running) {
          const base = entry !== undefined && entry.vruntime !== undefined ? entry.vruntime : min
          const previous = entry !== undefined ? entry.lastTick : 0
          const last = previous > 0 && now - previous < 5000 ? previous : now
          const elapsed = Math.max(0, now - last)
          const weight = weightOf(entry !== undefined ? entry.nice : 0)
          byId[row.id] = {
            nice: entry !== undefined ? entry.nice : 0,
            vruntime: base + elapsed / 1000 * (NICE_0_LOAD / weight),
            lastTick: now,
            runMs: (entry !== undefined && entry.runMs !== undefined ? entry.runMs : 0) + elapsed,
          }
          changed = true
        } else if (entry === undefined || entry.vruntime === undefined) {
          byId[row.id] = {
            nice: entry !== undefined ? entry.nice : 0,
            vruntime: min,
            lastTick: now,
            runMs: entry !== undefined && entry.runMs !== undefined ? entry.runMs : 0,
          }
          changed = true
        }
      }
      return changed ? { byId } : state
    }

    /** A weight change rescales virtual time, as CFS does, so priority acts at once. */
    function rescaleNice(entry, nice) {
      const current = entry !== undefined && entry.nice !== undefined ? entry.nice : 0
      const vruntime = entry !== undefined && entry.vruntime !== undefined ? entry.vruntime : 0
      return {
        nice,
        vruntime: vruntime * (weightOf(current) / weightOf(nice)),
        lastTick: Date.now(),
        runMs: entry !== undefined && entry.runMs !== undefined ? entry.runMs : 0,
      }
    }

    const chipNodes = new Map()
    const chipTexts = new Map()

    /** Runtime chips are painted directly so a clock tick never re-renders the board. */
    function registerRunClock(id, node) {
      if (node === null || node === undefined) {
        chipNodes.delete(id)
        chipTexts.delete(id)
        return
      }
      chipNodes.set(id, node)
    }

    function paintRunClocks(byId) {
      for (const [id, node] of chipNodes) {
        const entry = byId[id]
        const text = `⏱ ${formatRunTime(entry !== undefined && entry.runMs !== undefined ? entry.runMs : 0)}`
        if (chipTexts.get(id) === text) continue
        chipTexts.set(id, text)
        if (node.isConnected !== false) node.textContent = text
      }
    }

    /** Scheduler order signature: a tick only re-renders when the order really moves. */
    function schedOrder(rows, byId) {
      return sortSched(rows, byId).map(row => row.id).join('|')
    }

    function useSched(rows) {
      const [state, setState] = useState(loadSched)
      const rowsRef = useRef(rows)
      const stateRef = useRef(state)
      const orderRef = useRef(schedOrder(rows, state.byId))
      const savedAtRef = useRef(0)
      rowsRef.current = rows
      useEffect(() => {
        const tick = () => {
          if (typeof document !== 'undefined' && document.hidden === true) return
          const next = tickSched(stateRef.current, rowsRef.current, Date.now())
          const order = schedOrder(rowsRef.current, next.byId)
          paintRunClocks(next.byId)
          stateRef.current = next
          if (order === orderRef.current) return
          orderRef.current = order
          setState(next)
          const now = Date.now()
          if (now - savedAtRef.current >= 5000) {
            savedAtRef.current = now
            saveSched(next)
          }
        }
        tick()
        const timer = setInterval(tick, 1000)
        return () => clearInterval(timer)
      }, [])
      const niceOf = id => {
        const entry = state.byId[id]
        return entry !== undefined ? entry.nice : 0
      }
      const runMsOf = id => {
        const entry = state.byId[id]
        return entry !== undefined && entry.runMs !== undefined ? entry.runMs : 0
      }
      const set = (id, nice) => {
        setState(previous => {
          const next = { byId: { ...previous.byId, [id]: rescaleNice(previous.byId[id], nice) } }
          stateRef.current = next
          orderRef.current = schedOrder(rowsRef.current, next.byId)
          saveSched(next)
          return next
        })
      }
      return { byId: state.byId, niceOf, runMsOf, set }
    }

    /** Smallest virtual run time first; ties go to the higher weight, then urgency. */
    function compareSched(left, right, byId) {
      const a = byId[left.id]
      const b = byId[right.id]
      const av = a !== undefined && a.vruntime !== undefined ? a.vruntime : 0
      const bv = b !== undefined && b.vruntime !== undefined ? b.vruntime : 0
      if (av !== bv) return av - bv
      const an = a !== undefined ? a.nice : 0
      const bn = b !== undefined ? b.nice : 0
      if (an !== bn) return an - bn
      if (left.priority !== right.priority) return left.priority - right.priority
      return (left.updatedAt !== undefined ? left.updatedAt : 0) - (right.updatedAt !== undefined ? right.updatedAt : 0)
    }

    function sortSched(rows, byId) {
      return rows.slice().sort((left, right) => compareSched(left, right, byId))
    }

    // ---- Task queue: prompts auto-run one after another by priority ----
    const QUEUE_ROUTE = '/plugins/dsh-radar/queue'
    const QUEUE_KEY = 'dsh-radar:queue'
    const QUEUE_ACTIVE_KEY = 'dsh-radar:queue-active'
    const MAX_QUEUE_ITEMS = 40
    const MAX_QUEUE_FOLLOW_UPS = 50
    const QUEUE_STATUSES = ['queued', 'running', 'waiting', 'done', 'failed']
    function parseChainSteps(text) {
      if (typeof text !== 'string') return []
      return text.split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line !== '')
        .slice(0, MAX_QUEUE_FOLLOW_UPS)
    }
    function queueChainOf(item) {
      const followUps = Array.isArray(item.followUps) ? item.followUps : []
      const step = typeof item.step === 'number' && Number.isFinite(item.step) && item.step >= 0 ? Math.floor(item.step) : 0
      return { step: step + 1, total: step + 1 + followUps.length }
    }
    function readQueue() {
      try {
        const raw = window.localStorage.getItem(QUEUE_KEY)
        if (typeof raw !== 'string') return []
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        const items = []
        for (const item of parsed) {
          if (item === null || typeof item !== 'object') continue
          if (typeof item.id !== 'string' || typeof item.prompt !== 'string') continue
          if (QUEUE_STATUSES.indexOf(item.status) < 0) continue
          items.push({
            id: item.id,
            prompt: item.prompt,
            sessionId: typeof item.sessionId === 'string' ? item.sessionId : '',
            cwd: typeof item.cwd === 'string' ? item.cwd : '',
            priority: typeof item.priority === 'number' && item.priority >= 1 && item.priority <= 5 ? item.priority : 3,
            status: item.status,
            createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
            startedAt: typeof item.startedAt === 'number' ? item.startedAt : 0,
            endedAt: typeof item.endedAt === 'number' ? item.endedAt : 0,
            seenRunning: item.seenRunning === true,
            error: typeof item.error === 'string' ? item.error : '',
            followUps: Array.isArray(item.followUps)
              ? item.followUps
                .filter(step => typeof step === 'string' && step.trim() !== '')
                .map(step => step.trim())
                .slice(0, MAX_QUEUE_FOLLOW_UPS)
              : [],
            step: typeof item.step === 'number' && Number.isInteger(item.step) && item.step >= 0 ? item.step : 0,
          })
        }
        return items.slice(0, MAX_QUEUE_ITEMS)
      } catch {
        return []
      }
    }
    function writeQueue(items) {
      try {
        window.localStorage.setItem(QUEUE_KEY, JSON.stringify(items.slice(0, MAX_QUEUE_ITEMS)))
      } catch {
        /* ignore */
      }
    }
    function loadQueueActive() {
      try {
        return window.localStorage.getItem(QUEUE_ACTIVE_KEY) === '1'
      } catch {
        return false
      }
    }
    function storeQueueActive(on) {
      try {
        window.localStorage.setItem(QUEUE_ACTIVE_KEY, on ? '1' : '0')
      } catch {
        /* ignore */
      }
    }
    function sortQueueItems(items) {
      return items.slice().sort((a, b) => (a.priority - b.priority) || (a.createdAt - b.createdAt))
    }
    function nextQueueItem(items) {
      let best
      for (const item of items) {
        if (item.status !== 'queued') continue
        if (best === undefined || item.priority < best.priority || (item.priority === best.priority && item.createdAt < best.createdAt)) best = item
      }
      return best
    }
    function makeQueueItem(prompt, sessionId, cwd, followUps) {
      const chain = Array.isArray(followUps)
        ? followUps
          .filter(step => typeof step === 'string' && step.trim() !== '')
          .map(step => step.trim())
          .slice(0, MAX_QUEUE_FOLLOW_UPS)
        : []
      return {
        id: `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        prompt,
        sessionId: typeof sessionId === 'string' ? sessionId : '',
        cwd: typeof cwd === 'string' ? cwd : '',
        priority: 3,
        status: 'queued',
        createdAt: Date.now(),
        startedAt: 0,
        endedAt: 0,
        seenRunning: false,
        error: '',
        followUps: chain,
        step: 0,
      }
    }

    /* ---------------------------------------------------------------- */
    /* Styles                                                           */
    /* ---------------------------------------------------------------- */

    const S = {
      page: {
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        padding: '20px 22px 48px',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        boxSizing: 'border-box',
      },
      head: {
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        flexWrap: 'wrap',
      },
      title: { fontSize: '17px', fontWeight: 600, margin: 0 },
      spacer: { flex: 1 },
      zoomGroup: {
        display: 'flex',
        alignItems: 'center',
        gap: '2px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '8px',
        padding: '2px',
        background: 'var(--dsw-alias-bg-layer-1)',
        flex: '0 0 auto',
      },
      zoomButton: {
        fontFamily: 'inherit',
        fontSize: '12px',
        lineHeight: '18px',
        width: '24px',
        height: '24px',
        padding: 0,
        border: 'none',
        borderRadius: '6px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer',
      },
      searchResults: {
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        marginBottom: '14px',
      },
      searchHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        fontSize: '12px',
        color: 'var(--dsw-alias-label-secondary)',
        fontWeight: 600,
      },
      hit: {
        padding: '10px 12px',
        borderRadius: '10px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      },
      hitHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
      },
      hitTitle: {
        fontWeight: 600,
        fontSize: '13px',
        color: 'var(--dsw-alias-label-primary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        flex: '1 1 auto',
      },
      hitMeta: {
        fontSize: '11px',
        color: 'var(--dsw-alias-label-tertiary)',
        flex: '0 0 auto',
      },
      hitSnippet: {
        fontSize: '12px',
        lineHeight: 1.55,
        color: 'var(--dsw-alias-label-secondary)',
        overflowWrap: 'anywhere',
      },
      hitRole: {
        display: 'inline-block',
        marginRight: '6px',
        padding: '0 5px',
        borderRadius: '4px',
        fontSize: '11px',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      mark: {
        background: 'rgba(255, 212, 59, 0.45)',
        color: 'inherit',
        borderRadius: '2px',
        padding: '0 1px',
      },
      input: {
        minWidth: '120px',
        flex: 1,
        padding: '7px 10px',
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        outline: 'none',
      },
      button: {
        padding: '6px 12px',
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        cursor: 'pointer',
      },
      buttonPrimary: {
        padding: '6px 12px',
        borderRadius: '8px',
        border: '1px solid transparent',
        background: 'var(--dsw-alias-state-business-primary)',
        color: 'var(--dsw-alias-bg-base)',
        fontSize: '13px',
        fontWeight: 600,
        cursor: 'pointer',
      },
      scroll: {
        flex: '1 1 auto',
        minHeight: 0,
        overflowY: 'auto',
        overflowX: 'hidden',
        // A stable gutter stops the scrollbar from appearing/disappearing as
        // rows reflow, which otherwise feeds a resize -> wrap -> resize loop
        // that reads as flicker when the panel is narrow.
        scrollbarGutter: 'stable',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      },
      footer: {
        flex: '0 0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        paddingTop: '8px',
        borderTop: '1px solid var(--dsw-alias-border-l1)',
      },
      footerMeta: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      feedbackLink: {
        color: 'var(--dsw-alias-label-secondary)',
        textDecoration: 'underline',
        cursor: 'pointer',
      },
      feedbackCta: {
        color: 'var(--dsw-alias-label-secondary)',
        fontFamily: 'inherit',
        fontSize: '11px',
        textDecoration: 'underline',
        textUnderlineOffset: '2px',
        cursor: 'pointer',
      },
      feedbackNote: {
        fontSize: '11px',
        lineHeight: 1.5,
        color: 'var(--dsw-alias-label-secondary)',
      },
      feedbackFallback: {
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        padding: '8px 10px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-2)',
        fontSize: '11px',
        lineHeight: 1.5,
        color: 'var(--dsw-alias-label-secondary)',
      },
      feedbackFallbackActions: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px',
      },
      feedbackFallbackBtn: {
        fontFamily: 'inherit',
        fontSize: '11px',
        fontWeight: 600,
        padding: '5px 10px',
        borderRadius: '7px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-state-business-primary)',
        cursor: 'pointer',
      },
      feedbackFallbackEmail: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
        userSelect: 'text',
      },
      count: {
        fontSize: '11px',
        fontWeight: 500,
        padding: '1px 7px',
        borderRadius: '999px',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      card: {
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        borderRadius: '10px',
        padding: '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        transition: 'background 120ms ease, border-color 120ms ease, box-shadow 120ms ease, transform 120ms ease',
      },
      cardHover: {
        boxShadow: '0 2px 10px rgba(0, 0, 0, 0.08)',
        transform: 'translateY(-1px)',
      },
      // Priority sits last on the title line. It has a fixed width, so anchoring
      // it to the right edge keeps the five slots at the same x in every row.
      rowHead: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
      check: {
        width: '16px',
        height: '16px',
        padding: 0,
        borderRadius: '4px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: '#fff',
        fontSize: '11px',
        lineHeight: 1,
        cursor: 'pointer',
        flex: '0 0 auto',
      },
      pill: {
        fontSize: '11px',
        fontWeight: 600,
        padding: '2px 8px',
        borderRadius: '999px',
        border: '1px solid currentColor',
        whiteSpace: 'nowrap',
      },
      // Fixed width so the rank and title that follow start at the same x in
      // every row, whatever the label length is.
      statusPill: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flex: '0 0 66px',
        width: '66px',
        boxSizing: 'border-box',
        height: '20px',
        padding: '0 4px',
        fontSize: '11px',
        fontWeight: 600,
        lineHeight: '18px',
        borderRadius: '5px',
        border: '1px solid transparent',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        textAlign: 'center',
      },
      rowTitle: {
        minWidth: 0,
        fontSize: '13.5px',
        fontWeight: 600,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        minWidth: 0,
        flex: 1,
      },
      usage: {
        flex: '0 0 auto',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-tertiary)',
        fontVariantNumeric: 'tabular-nums',
      },
      costChip: {
        flex: '0 0 auto',
        fontSize: '10.5px',
        fontWeight: 600,
        padding: '0 6px',
        lineHeight: '18px',
        borderRadius: '999px',
        border: '1px solid rgba(29,122,60,0.35)',
        color: '#1D7A3C',
        background: '#E7F6EC',
        whiteSpace: 'nowrap',
        fontVariantNumeric: 'tabular-nums',
      },
      burnTag: {
        flex: '0 0 auto',
        fontSize: '10.5px',
        fontWeight: 600,
        padding: '0 6px',
        lineHeight: '18px',
        borderRadius: '999px',
        border: '1px solid rgba(180,35,24,0.4)',
        color: '#B42318',
        background: '#FDECEC',
        whiteSpace: 'nowrap',
      },
      budgetTag: {
        flex: '0 0 auto',
        fontSize: '10.5px',
        fontWeight: 600,
        padding: '0 6px',
        lineHeight: '18px',
        borderRadius: '999px',
        border: '1px solid rgba(180,35,24,0.4)',
        color: '#B42318',
        background: '#FDECEC',
        whiteSpace: 'nowrap',
      },
      guardBar: {
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '6px',
        margin: '6px 2px 0',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      guardTitle: { color: 'var(--dsw-alias-label-tertiary)' },
      guardTotal: { fontWeight: 700, color: 'var(--dsw-alias-label-primary)', fontVariantNumeric: 'tabular-nums' },
      guardChip: {
        padding: '1px 7px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
      },
      guardChipOver: { borderColor: 'rgba(180,35,24,0.45)', color: '#B42318', background: '#FDECEC', fontWeight: 600 },
      guardHint: { color: 'var(--dsw-alias-label-tertiary)' },
      timeline: {
        marginTop: '8px',
        paddingTop: '8px',
        borderTop: '1px dashed var(--dsw-alias-border-secondary)',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        maxHeight: '220px',
        overflowY: 'auto',
      },
      timelineTitle: { fontSize: '11px', fontWeight: 600, color: 'var(--dsw-alias-label-tertiary)' },
      timelineRow: { display: 'flex', gap: '6px', alignItems: 'baseline', fontSize: '12px', lineHeight: 1.45 },
      timelineIcon: { flex: '0 0 auto', fontSize: '11px' },
      timelineTime: { flex: '0 0 40px', fontSize: '10px', color: 'var(--dsw-alias-label-quaternary, var(--dsw-alias-label-tertiary))', fontVariantNumeric: 'tabular-nums' },
      timelineText: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--dsw-alias-label-secondary)' },
      stallTag: {
        flex: '0 0 auto',
        fontSize: '10.5px',
        fontWeight: 600,
        padding: '0 6px',
        lineHeight: '18px',
        borderRadius: '999px',
        border: '1px solid rgba(169,84,14,0.4)',
        color: '#A9540E',
        background: '#FDF0E6',
        whiteSpace: 'nowrap',
      },
      runTime: {
        flex: '0 0 52px',
        width: '52px',
        textAlign: 'right',
        fontSize: '10.5px',
        fontVariantNumeric: 'tabular-nums',
        color: 'var(--dsw-alias-label-tertiary)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      meta: {
        flex: '0 1 auto',
        minWidth: 0,
        fontSize: '11.5px',
        color: 'var(--dsw-alias-label-tertiary)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        textAlign: 'right',
      },
      replyBox: {
        marginTop: '8px',
        padding: '8px',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-secondary)',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      },
      replyInput: {
        width: '100%',
        boxSizing: 'border-box',
        resize: 'vertical',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: '12px',
        lineHeight: 1.5,
        padding: '6px 8px',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '6px',
      },
      replyActions: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
      replyHint: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)' },
      summary: {
        fontSize: '12.5px',
        color: 'var(--dsw-alias-label-secondary)',
        lineHeight: 1.5,
        display: '-webkit-box',
        WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
      },
      bar: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        flexWrap: 'wrap',
        margin: '2px 0 6px',
        flex: '0 0 auto',
      },
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        padding: '2px 8px',
        fontSize: '12px',
        lineHeight: '20px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-default, rgba(0,0,0,.12))',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #5a5e68)',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        maxWidth: '180px',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      chipActive: {
        background: 'var(--dsw-alias-bg-layer-2, #f4f5f7)',
        borderColor: 'var(--dsw-alias-border-accent, #4150B8)',
        color: 'var(--dsw-alias-label-primary, #1b1d21)',
        fontWeight: 600,
      },
      viewButton: {
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11.5px',
        padding: '2px 8px',
        borderRadius: '6px',
        cursor: 'pointer',
        lineHeight: 1.4,
      },
      alertsWrap: { position: 'relative', flex: '0 0 auto' },
      alertsMenu: {
        position: 'fixed',
        zIndex: 1000,
        boxSizing: 'border-box',
        overscrollBehavior: 'contain',
        overflowY: 'auto',
        overflowX: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        padding: '8px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '10px',
        background: 'var(--dsw-alias-bg-layer-2)',
        boxShadow: '0 8px 24px rgba(0,0,0,.14)',
      },
      alertsTitle: { fontSize: '11px', fontWeight: 600, color: 'var(--dsw-alias-label-tertiary)', padding: '0 4px 4px' },
      alertsRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '4px',
        border: 'none',
        borderRadius: '6px',
        background: 'transparent',
        fontFamily: 'inherit',
        fontSize: '12px',
        color: 'var(--dsw-alias-label-primary)',
        textAlign: 'left',
        cursor: 'pointer',
      },
      alertsRowOff: { color: 'var(--dsw-alias-label-tertiary)' },
      alertsMark: { width: '14px', textAlign: 'center', color: '#1D7A3C', fontWeight: 700 },
      alertsDivider: { height: '1px', background: 'var(--dsw-alias-border-l1)', margin: '4px 2px' },
      alertsChoices: { display: 'flex', gap: '4px', padding: '0 4px 2px' },
      alertsChoice: {
        flex: 1,
        padding: '3px 0',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '6px',
        background: 'var(--dsw-alias-bg-layer-1)',
        fontFamily: 'inherit',
        fontSize: '11.5px',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer',
      },
      alertsChoiceOn: {
        borderColor: '#4150B8',
        color: '#4150B8',
        fontWeight: 600,
        background: '#EAEDFB',
      },
      alertsInline: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        padding: '0 4px 2px',
      },
      alertsLabel: {
        fontSize: '12px',
        color: 'var(--dsw-alias-label-primary)',
      },
      alertsButton: {
        padding: '3px 10px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '6px',
        background: 'var(--dsw-alias-bg-layer-1)',
        fontFamily: 'inherit',
        fontSize: '11.5px',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer',
      },
      alertsButtonPrimary: {
        borderColor: '#4150B8',
        color: '#4150B8',
        background: '#EAEDFB',
        fontWeight: 600,
      },
      alertsInput: {
        boxSizing: 'border-box',
        width: 'calc(100% - 8px)',
        margin: '2px 4px',
        padding: '4px 7px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '6px',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'inherit',
        fontSize: '11.5px',
      },
      alertsActions: {
        display: 'flex',
        gap: '4px',
        padding: '2px 4px',
      },
      alertsHint: {
        fontSize: '11px',
        lineHeight: 1.4,
        color: 'var(--dsw-alias-label-tertiary)',
        padding: '0 4px 2px',
        wordBreak: 'break-word',
      },
      budgetRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '2px 4px',
      },
      budgetWorkspace: {
        flex: '1 1 auto',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontSize: '12px',
        color: 'var(--dsw-alias-label-primary)',
      },
      budgetUsed: {
        flex: '0 0 auto',
        fontSize: '10.5px',
        color: 'var(--dsw-alias-label-tertiary)',
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
      },
      budgetInput: {
        flex: '0 0 78px',
        width: '78px',
        boxSizing: 'border-box',
        padding: '3px 6px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '6px',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'inherit',
        fontSize: '11.5px',
      },
      burnInput: {
        flex: '0 0 96px',
        width: '96px',
        boxSizing: 'border-box',
        padding: '3px 6px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '6px',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'inherit',
        fontSize: '11.5px',
      },
      alertsSpendRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '0 4px 2px',
      },
      alertsStatusOk: {
        fontSize: '11px',
        lineHeight: 1.4,
        color: '#1D7A3C',
        padding: '0 4px 2px',
        wordBreak: 'break-word',
      },
      alertsStatusFail: {
        fontSize: '11px',
        lineHeight: 1.4,
        color: '#B42318',
        padding: '0 4px 2px',
        wordBreak: 'break-word',
      },
      groups: {
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      },
      group: {
        display: 'flex',
        flexDirection: 'column',
        borderRadius: '10px',
        border: '1px solid transparent',
        transition: 'border-color 120ms ease',
      },
      groupReveal: {
        borderStyle: 'dashed',
        borderColor: 'var(--dsw-alias-border-l2, #D8DBE6)',
        background: 'var(--dsw-alias-bg-layer-1, #F7F8FA)',
      },
      groupOver: {
        borderColor: 'var(--dsw-alias-brand-primary, #4150B8)',
        borderStyle: 'solid',
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      groupHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '4px 6px',
        borderRadius: '8px',
        cursor: 'pointer',
        userSelect: 'none',
        color: 'var(--dsw-alias-label-secondary)',
      },
      groupChevron: {
        width: '10px',
        fontSize: '10px',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      groupTitle: {
        fontSize: '12px',
        fontWeight: 600,
        letterSpacing: '0.02em',
        flex: '1 1 auto',
      },
      groupBody: {
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        padding: '2px 4px 4px',
      },
      manualTag: {
        fontSize: '10px',
        lineHeight: 1.4,
        padding: '0 5px',
        borderRadius: '999px',
        border: '1px dashed var(--dsw-alias-border-l1)',
        color: 'var(--dsw-alias-label-tertiary)',
        flex: '0 0 auto',
      },
      groupAlert: {
        fontSize: '10.5px',
        fontWeight: 600,
        padding: '0 6px',
        borderRadius: '999px',
        background: 'var(--dsw-alias-bg-warning-weak, #FDF0E6)',
        color: '#A9540E',
        flex: '0 0 auto',
      },
      pendingHint: {
        alignSelf: 'flex-start',
        marginLeft: '4px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11.5px',
        padding: '2px 8px',
        borderRadius: '6px',
        cursor: 'pointer',
      },
      groupEmpty: {
        fontSize: '11.5px',
        color: 'var(--dsw-alias-label-tertiary)',
        padding: '2px 6px 4px',
      },
      outlineBox: {
        borderTop: '1px solid var(--dsw-alias-border-l1)',
        paddingTop: '8px',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      },
      outlineItem: {
        fontSize: '12px',
        color: 'var(--dsw-alias-label-secondary)',
        display: 'flex',
        gap: '8px',
        cursor: 'pointer',
        padding: '2px 4px',
        borderRadius: '6px',
      },
      outlineSeq: { color: 'var(--dsw-alias-label-tertiary)', minWidth: '22px', fontSize: '11px' },
      empty: { fontSize: '12.5px', color: 'var(--dsw-alias-label-tertiary)', padding: '6px 2px' },
      error: { fontSize: '12.5px', color: 'var(--dsw-alias-state-error-primary)' },
      rank: {
        flex: '0 0 auto',
        fontSize: '11px',
        fontWeight: 700,
        color: 'var(--dsw-alias-label-tertiary)',
        minWidth: '18px',
      },
      subtleButton: {
        padding: '3px 10px',
        borderRadius: '7px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        cursor: 'pointer',
      },
      headerChip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '2px',
        height: '22px',
        padding: '0 4px',
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        borderRadius: '6px',
        cursor: 'pointer',
      },
      prioGroup: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '2px',
        whiteSpace: 'nowrap',
        flex: '0 0 auto',
      },
      // Fixed label width and one fixed-width slot per level: the five dots
      // sit at identical x positions in every row, whatever the selection is.
      prioLabel: {
        width: '40px',
        flex: '0 0 40px',
        fontSize: '10.5px',
        color: 'var(--dsw-alias-label-tertiary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      prioSlot: {
        width: '16px',
        height: '16px',
        flex: '0 0 16px',
        padding: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'transparent',
        border: 'none',
        cursor: 'pointer',
        position: 'relative',
      },
      prioDot: {
        width: '10px',
        height: '10px',
        borderRadius: '50%',
        display: 'block',
        transition: 'transform 100ms ease, box-shadow 100ms ease, opacity 100ms ease',
      },
      prioLevel: {
        width: '36px',
        flex: '0 0 36px',
        textAlign: 'center',
        fontSize: '10.5px',
        fontWeight: 600,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      schedHint: {
        fontSize: '11px',
        lineHeight: '1.5',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      headerBadge: {
        fontSize: '10.5px',
        fontWeight: 700,
        minWidth: '15px',
        textAlign: 'center',
        padding: '0 4px',
        borderRadius: '999px',
        background: 'var(--dsw-alias-state-error-primary)',
        color: 'var(--dsw-alias-bg-base)',
      },
      approvalEntry: {
        margin: '-2px 0 2px 26px',
        border: '1px solid var(--dsw-alias-state-error-primary)',
        borderLeftWidth: '3px',
        background: 'var(--dsw-alias-bg-base)',
        borderRadius: '10px',
        padding: '8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        cursor: 'pointer',
        transition: 'background 120ms ease, box-shadow 120ms ease',
      },
      questionEntry: {
        margin: '-2px 0 2px 26px',
        border: '1px solid var(--dsw-alias-state-business-primary)',
        borderLeftWidth: '3px',
        background: 'var(--dsw-alias-bg-base)',
        borderRadius: '10px',
        padding: '8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        transition: 'background 120ms ease, box-shadow 120ms ease',
      },
      questionTop: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
      questionCount: {
        fontSize: '11px',
        color: 'var(--dsw-alias-label-tertiary)',
        flex: '0 0 auto',
      },
      questionOpen: {
        marginLeft: 'auto',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        lineHeight: '17px',
        padding: '1px 8px',
        borderRadius: '6px',
        cursor: 'pointer',
        flex: '0 0 auto',
      },
      questionBlock: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      questionHeader: {
        fontSize: '10.5px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-tertiary)',
        textTransform: 'uppercase',
        letterSpacing: '0.02em',
      },
      questionText: {
        fontSize: '12.5px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)',
        lineHeight: 1.45,
      },
      questionDetail: {
        fontSize: '11.5px',
        color: 'var(--dsw-alias-label-secondary)',
        lineHeight: 1.4,
        whiteSpace: 'pre-wrap',
        maxHeight: '4.2em',
        overflow: 'hidden',
      },
      questionOptions: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
      questionOption: {
        fontFamily: 'inherit',
        fontSize: '11.5px',
        lineHeight: '18px',
        padding: '1px 9px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer',
        maxWidth: '100%',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      questionOptionOn: {
        borderColor: 'var(--dsw-alias-state-business-primary)',
        background: 'var(--dsw-alias-bg-business-weak, #EEF1FD)',
        color: 'var(--dsw-alias-state-business-primary)',
        fontWeight: 600,
      },
      questionInput: {
        fontFamily: 'inherit',
        fontSize: '11.5px',
        padding: '2px 8px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        width: '100%',
        boxSizing: 'border-box',
      },
      questionActions: { display: 'flex', justifyContent: 'flex-end', gap: '6px' },
      questionSubmit: {
        fontFamily: 'inherit',
        fontSize: '11px',
        lineHeight: '17px',
        padding: '2px 10px',
        borderRadius: '6px',
        border: '1px solid rgba(65,80,184,0.45)',
        background: '#EEF1FD',
        color: '#4150B8',
        cursor: 'pointer',
        fontWeight: 600,
      },
      questionSubmitOff: { opacity: '0.45', cursor: 'not-allowed' },
      approvalHover: {
        background: 'var(--dsw-alias-bg-layer-2)',
        boxShadow: '0 2px 10px rgba(0, 0, 0, 0.08)',
      },
      approvalTop: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
      approvalTool: {
        fontSize: '12px',
        fontWeight: 600,
        fontFamily: 'var(--dsw-font-mono, ui-monospace, monospace)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      approvalActions: {
        marginLeft: 'auto',
        display: 'flex',
        gap: '6px',
        flex: '0 0 auto',
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
      },
      approvalAction: {
        fontFamily: 'inherit',
        fontSize: '11px',
        lineHeight: '17px',
        padding: '1px 8px',
        borderRadius: '6px',
        border: '1px solid',
        background: 'transparent',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      approvalRejectButton: {
        color: '#B73535',
        borderColor: 'rgba(183,53,53,0.4)',
        background: '#FFF5F5',
      },
      approvalAllowButton: {
        color: '#1D7A3C',
        borderColor: 'rgba(29,122,60,0.45)',
        background: '#F1FAF4',
      },
      approvalFailure: {
        fontSize: '11px',
        color: 'var(--dsw-alias-state-error-primary)',
        lineHeight: 1.4,
      },
      approvalRequest: {
        fontSize: '12px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)',
        lineHeight: 1.45,
        display: '-webkit-box',
        WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
      },
      approvalNote: {
        fontSize: '11.5px',
        color: 'var(--dsw-alias-label-tertiary)',
        lineHeight: 1.4,
        display: '-webkit-box',
        WebkitLineClamp: 1,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
      },
      approvalReason: {
        fontSize: '12px',
        color: 'var(--dsw-alias-label-secondary)',
        lineHeight: 1.45,
        display: '-webkit-box',
        WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
      },
      menu: {
        position: 'fixed',
        zIndex: 60,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        borderRadius: '12px',
        boxShadow: '0 12px 32px rgba(0,0,0,0.24)',
        padding: '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        boxSizing: 'border-box',
      },
      menuHead: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
      menuTool: {
        fontSize: '12.5px',
        fontWeight: 600,
        fontFamily: 'var(--dsw-font-mono, ui-monospace, monospace)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      menuBody: { display: 'flex', flexDirection: 'column', gap: '6px' },
      menuSession: { fontSize: '11.5px', color: 'var(--dsw-alias-label-tertiary)' },
      menuReason: { fontSize: '12.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-primary)' },
      menuMuted: { fontSize: '11.5px', color: 'var(--dsw-alias-label-tertiary)' },
      menuSummary: {
        fontSize: '12.5px',
        fontWeight: 600,
        lineHeight: 1.45,
        color: 'var(--dsw-alias-label-primary)',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
      menuPermission: {
        fontSize: '12px',
        color: 'var(--dsw-alias-label-tertiary)',
        lineHeight: 1.45,
      },
      menuFields: {
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      },
      menuField: {
        display: 'flex',
        gap: '8px',
        fontSize: '12px',
        lineHeight: 1.45,
      },
      menuFieldLabel: {
        flex: '0 0 auto',
        minWidth: '36px',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      menuFieldValue: {
        flex: '1 1 auto',
        minWidth: 0,
        color: 'var(--dsw-alias-label-secondary)',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
      menuFieldMono: {
        fontFamily: 'var(--dsw-font-mono, ui-monospace, monospace)',
        fontSize: '11.5px',
      },
      menuArgs: {
        margin: 0,
        padding: '8px 10px',
        maxHeight: '160px',
        overflow: 'auto',
        background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '8px',
        fontSize: '11.5px',
        lineHeight: 1.45,
        fontFamily: 'var(--dsw-font-mono, ui-monospace, monospace)',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
      menuFailure: { fontSize: '11.5px', color: 'var(--dsw-alias-state-error-primary)' },
      menuActions: { display: 'flex', gap: '6px', justifyContent: 'flex-end' },
      queueSection: {
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '10px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '6px 10px',
        marginBottom: '8px',
      },
      queueHead: { display: 'flex', alignItems: 'center', gap: '6px' },
      queueToggle: {
        border: 'none',
        background: 'transparent',
        padding: '2px 0',
        fontSize: '12.5px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
      },
      queueButton: {
        padding: '3px 8px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-secondary)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '11.5px',
        cursor: 'pointer',
        flex: '0 0 auto',
      },
      queueButtonPrimary: { borderColor: '#4150B8', color: '#4150B8', fontWeight: 600 },
      queueHintText: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', lineHeight: 1.5, margin: '3px 0' },
      queueText: {
        width: '100%',
        boxSizing: 'border-box',
        resize: 'vertical',
        fontFamily: 'inherit',
        fontSize: '12px',
        lineHeight: 1.5,
        padding: '5px 8px',
        margin: '4px 0',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '6px',
      },
      queueThenToggle: {
        border: 'none',
        background: 'transparent',
        padding: '2px 0',
        marginTop: '2px',
        fontSize: '11.5px',
        fontWeight: 600,
        color: '#4150B8',
        cursor: 'pointer',
      },
      queueThenBox: { marginTop: '2px' },
      queueThenText: {
        width: '100%',
        boxSizing: 'border-box',
        resize: 'vertical',
        fontFamily: 'inherit',
        fontSize: '12px',
        lineHeight: 1.5,
        padding: '5px 8px',
        margin: '4px 0',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '6px',
      },
      queueFormRow: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '4px' },
      queueSelect: {
        flex: '0 1 150px',
        minWidth: 0,
        fontSize: '11.5px',
        padding: '3px 4px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-secondary)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
      },
      queueInput: {
        flex: '1 1 120px',
        minWidth: 0,
        fontSize: '11.5px',
        padding: '3px 6px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-secondary)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
      },
      queueRow: { display: 'flex', alignItems: 'center', gap: '5px', padding: '4px 0', borderTop: '1px solid var(--dsw-alias-border-secondary)' },
      queueStatusChip: {
        flex: '0 0 auto',
        fontSize: '11px',
        fontWeight: 600,
        padding: '1px 6px',
        borderRadius: '999px',
        whiteSpace: 'nowrap',
      },
      queueChainChip: {
        flex: '0 0 auto',
        fontSize: '10.5px',
        fontWeight: 600,
        padding: '1px 6px',
        borderRadius: '999px',
        whiteSpace: 'nowrap',
        color: '#4150B8',
        background: 'rgba(65, 80, 184, 0.10)',
        border: '1px solid rgba(65, 80, 184, 0.25)',
      },
      queuePrompt: {
        flex: 1,
        minWidth: 0,
        fontSize: '12px',
        color: 'var(--dsw-alias-label-primary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      queueError: { flex: '0 1 auto', fontSize: '11px', color: 'var(--dsw-alias-state-error-primary)', maxWidth: '100px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      queuePrioritySelect: {
        flex: '0 0 auto',
        fontSize: '11px',
        padding: '2px 2px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-secondary)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
      },
      /* 指挥视图：AgentTeams 团队 + 子代理谱系 */
      commandWrap: {
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '10px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '6px 10px',
        marginBottom: '8px',
      },
      commandHead: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 },
      commandHeadMain: {
        flex: '1 1 auto',
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        minWidth: 0,
        padding: '2px 0',
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12.5px',
        fontFamily: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
      },
      commandChevron: { flex: '0 0 auto', fontSize: '10.5px', color: 'var(--dsw-alias-label-tertiary)' },
      commandTitle: { flex: '0 0 auto', fontSize: '12.5px', fontWeight: 600 },
      commandSummary: {
        flex: '1 1 auto',
        minWidth: 0,
        fontSize: '11px',
        fontWeight: 400,
        color: 'var(--dsw-alias-label-tertiary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      commandUpdated: { flex: '0 0 auto', fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)' },
      commandRefresh: {
        flex: '0 0 auto',
        width: '24px',
        height: '22px',
        padding: 0,
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-secondary)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        lineHeight: '18px',
        cursor: 'pointer',
      },
      commandBody: { display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '6px' },
      commandScopeBar: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' },
      commandScopeToggle: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        padding: '3px 8px',
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '7px',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'inherit',
        fontSize: '11.5px',
        cursor: 'pointer',
      },
      commandScopeLabel: { color: 'var(--dsw-alias-label-secondary)' },
      commandScopeValue: { fontWeight: 600, color: 'var(--dsw-alias-brand-primary, #4150B8)' },
      commandScopePanel: {
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        padding: '7px 8px',
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '9px',
        background: 'var(--dsw-alias-bg-base)',
      },
      commandScopeTop: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' },
      commandScopeHeading: { flex: '1 1 auto', minWidth: 0, fontSize: '11.5px', fontWeight: 600 },
      commandScopeActions: { display: 'inline-flex', alignItems: 'center', gap: '5px', flex: '0 0 auto' },
      commandScopeAction: {
        padding: '2px 7px',
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '6px',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
        fontFamily: 'inherit',
        fontSize: '11px',
        cursor: 'pointer',
      },
      commandScopeList: { display: 'flex', flexDirection: 'column', gap: '3px', maxHeight: '220px', overflowY: 'auto' },
      commandScopeItem: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        minWidth: 0,
        padding: '4px 6px',
        borderRadius: '6px',
        fontSize: '11.5px',
        cursor: 'pointer',
      },
      commandScopeItemName: {
        flex: '1 1 auto',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      commandScopeItemMeta: { flex: '0 0 auto', fontSize: '10.5px', color: 'var(--dsw-alias-label-tertiary)' },
      commandWorkspace: {
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '10px',
        background: 'var(--dsw-alias-bg-base)',
        overflow: 'hidden',
      },
      commandWorkspaceActive: { borderColor: 'var(--dsw-alias-brand-primary, #4150B8)' },
      commandWorkspaceHead: {
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '6px',
        padding: '7px 9px',
        border: 'none',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
        boxSizing: 'border-box',
      },
      commandWorkspaceTitle: {
        flex: '0 1 auto',
        minWidth: 0,
        fontSize: '12px',
        fontWeight: 600,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      commandWorkspaceMeta: {
        flex: '0 1 auto',
        minWidth: 0,
        marginLeft: 'auto',
        fontSize: '10.5px',
        color: 'var(--dsw-alias-label-tertiary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      commandWorkspaceBody: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '7px' },
      commandCurrentChip: {
        flex: '0 0 auto',
        fontSize: '10.5px',
        fontWeight: 600,
        padding: '1px 6px',
        borderRadius: '999px',
        color: '#4150B8',
        background: 'rgba(65, 80, 184, 0.10)',
        border: '1px solid rgba(65, 80, 184, 0.25)',
        whiteSpace: 'nowrap',
      },
      commandError: {
        fontSize: '11px',
        color: 'var(--dsw-alias-state-error-primary)',
        lineHeight: 1.45,
        wordBreak: 'break-word',
      },
      commandRoot: {
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '9px',
        background: 'var(--dsw-alias-bg-base)',
        overflow: 'hidden',
      },
      commandRootCurrent: {
        border: '1px solid var(--dsw-alias-brand-primary, #4150B8)',
        borderRadius: '9px',
        background: 'var(--dsw-alias-bg-base)',
        overflow: 'hidden',
      },
      commandRootHead: {
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '5px',
        padding: '7px 9px',
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
      },
      commandNestedHead: {
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '5px',
        padding: '4px 2px',
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
      },
      commandNodeIcon: { flex: '0 0 auto', fontSize: '10.5px', color: 'var(--dsw-alias-label-tertiary)' },
      commandNodeTitle: {
        flex: '0 1 auto',
        minWidth: 0,
        maxWidth: '100%',
        fontSize: '12px',
        fontWeight: 600,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      commandCaptainChip: {
        flex: '0 0 auto',
        fontSize: '10.5px',
        fontWeight: 600,
        padding: '1px 6px',
        borderRadius: '999px',
        color: '#4150B8',
        background: 'rgba(65, 80, 184, 0.10)',
        border: '1px solid rgba(65, 80, 184, 0.25)',
        whiteSpace: 'nowrap',
      },
      commandMiniChip: {
        flex: '0 0 auto',
        fontSize: '10.5px',
        padding: '1px 6px',
        borderRadius: '999px',
        color: 'var(--dsw-alias-label-tertiary)',
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-secondary)',
        whiteSpace: 'nowrap',
      },
      commandNodeMeta: {
        flex: '0 1 auto',
        minWidth: 0,
        fontSize: '11px',
        color: 'var(--dsw-alias-label-tertiary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      commandNodeId: {
        flex: '0 0 auto',
        marginLeft: 'auto',
        fontFamily: 'var(--dsw-font-mono, ui-monospace, monospace)',
        fontSize: '10.5px',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      commandRootBody: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '0 8px 8px' },
      commandBranch: {
        marginTop: '4px',
        paddingLeft: '9px',
        borderLeft: '2px solid var(--dsw-alias-border-secondary)',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      },
      commandBranchBody: { display: 'flex', flexDirection: 'column', gap: '4px' },
      commandChildren: { display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '2px' },
      commandTeam: {
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '8px 9px',
        display: 'flex',
        flexDirection: 'column',
        gap: '5px',
        minWidth: 0,
      },
      commandTeamHead: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', minWidth: 0 },
      commandTeamName: {
        flex: '0 1 auto',
        minWidth: 0,
        fontSize: '12.5px',
        fontWeight: 600,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      commandTeamWorkspace: {
        flex: '0 1 auto',
        minWidth: 0,
        marginLeft: 'auto',
        fontSize: '10.5px',
        color: 'var(--dsw-alias-label-tertiary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      commandBottleneck: {
        fontSize: '12px',
        fontWeight: 600,
        lineHeight: 1.5,
        color: 'var(--dsw-alias-label-primary)',
        wordBreak: 'break-word',
      },
      commandTeamStats: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.45 },
      commandSectionLabel: {
        marginTop: '2px',
        fontSize: '10.5px',
        fontWeight: 600,
        letterSpacing: '0.02em',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      commandEmptyLine: { fontSize: '11.5px', color: 'var(--dsw-alias-label-tertiary)', padding: '2px 0' },
      commandMember: {
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '7px',
        background: 'var(--dsw-alias-bg-base)',
        padding: '5px 8px',
        display: 'flex',
        flexDirection: 'column',
        gap: '3px',
        minWidth: 0,
      },
      commandMemberMain: {
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '5px',
        padding: 0,
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
        minWidth: 0,
      },
      commandMemberName: { fontSize: '12px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' },
      commandMemberRole: {
        fontSize: '10.5px',
        color: 'var(--dsw-alias-label-tertiary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      commandMemberMeta: { marginLeft: 'auto', flex: '0 0 auto', fontSize: '10.5px', color: 'var(--dsw-alias-label-tertiary)' },
      commandMemberCurrent: {
        fontSize: '11.5px',
        lineHeight: 1.45,
        color: 'var(--dsw-alias-label-secondary)',
        wordBreak: 'break-word',
      },
      commandTask: {
        padding: '4px 2px',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        minWidth: 0,
      },
      commandTaskHead: {
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '5px',
        minWidth: 0,
        fontSize: '11.5px',
        lineHeight: 1.5,
      },
      commandTaskSymbol: { flex: '0 0 auto', width: '12px', textAlign: 'center', fontSize: '11px', fontWeight: 700 },
      commandTaskId: {
        flex: '0 0 auto',
        fontFamily: 'var(--dsw-font-mono, ui-monospace, monospace)',
        fontSize: '10.5px',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      commandTaskSubject: {
        flex: '0 1 auto',
        minWidth: 0,
        maxWidth: '100%',
        fontSize: '12px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      commandAssignee: { flex: '0 0 auto', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' },
      commandAssigneeMuted: { flex: '0 0 auto', fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', fontStyle: 'italic' },
      commandTaskSpacer: { flex: '1 1 8px' },
      commandTaskKind: { flex: '0 0 auto', fontSize: '10.5px', color: 'var(--dsw-alias-label-tertiary)' },
      commandWaitLine: {
        paddingLeft: '17px',
        fontSize: '11px',
        lineHeight: 1.45,
        color: 'var(--dsw-alias-label-secondary)',
        wordBreak: 'break-word',
      },
      commandChip: {
        flex: '0 0 auto',
        display: 'inline-flex',
        alignItems: 'center',
        fontSize: '10.5px',
        fontWeight: 600,
        lineHeight: 1.5,
        padding: '1px 6px',
        borderRadius: '999px',
        border: '1px solid transparent',
        whiteSpace: 'nowrap',
      },
      askSection: {
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '10px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '6px 10px',
        marginBottom: '8px',
      },
      askHead: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', minWidth: 0 },
      askToggle: {
        border: 'none',
        background: 'transparent',
        padding: '2px 0',
        fontFamily: 'inherit',
        fontSize: '12.5px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
      },
      askSummary: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', lineHeight: 1.5 },
      askBody: { marginTop: '5px', display: 'flex', flexDirection: 'column', gap: '6px' },
      askRow: { display: 'flex', alignItems: 'flex-start', flexWrap: 'wrap', gap: '6px' },
      askInput: {
        flex: '1 1 220px',
        minWidth: 0,
        minHeight: '42px',
        resize: 'vertical',
        boxSizing: 'border-box',
        fontFamily: 'inherit',
        fontSize: '12px',
        lineHeight: 1.5,
        padding: '6px 8px',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '6px',
      },
      askSubmit: {
        flex: '0 0 auto',
        padding: '5px 10px',
        borderRadius: '6px',
        border: '1px solid #4150B8',
        background: '#4150B8',
        color: '#fff',
        fontSize: '11.5px',
        fontWeight: 600,
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
      askSubmitDisabled: { opacity: 0.55, cursor: 'default' },
      askCancel: {
        flex: '0 0 auto',
        padding: '5px 10px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-secondary)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '11.5px',
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
      askHint: { fontSize: '10.5px', color: 'var(--dsw-alias-label-tertiary)', lineHeight: 1.45 },
      askStatus: { fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 },
      askError: { fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' },
      askEmpty: { fontSize: '11.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', padding: '3px 0' },
      askResult: {
        border: '1px solid var(--dsw-alias-border-secondary)',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-base)',
        padding: '7px 9px',
        display: 'flex',
        flexDirection: 'column',
        gap: '5px',
        minWidth: 0,
      },
      askResultMeta: {
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '5px',
        fontSize: '10.5px',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      askAnswer: {
        fontSize: '12.5px',
        lineHeight: 1.65,
        color: 'var(--dsw-alias-label-primary)',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
      askCite: {
        display: 'inline',
        padding: '0 2px',
        margin: '0 1px',
        border: 'none',
        borderRadius: '4px',
        background: 'rgba(65, 80, 184, 0.10)',
        color: '#4150B8',
        fontFamily: 'inherit',
        fontSize: '10.5px',
        fontWeight: 600,
        lineHeight: 1.35,
        cursor: 'pointer',
        verticalAlign: 'baseline',
      },
      askSources: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      askSourcesTitle: { fontSize: '11px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' },
      askSource: {
        borderTop: '1px solid var(--dsw-alias-border-secondary)',
        paddingTop: '5px',
        display: 'flex',
        flexDirection: 'column',
        gap: '3px',
        minWidth: 0,
      },
      askSourceHead: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '5px', minWidth: 0 },
      askSourceIndex: {
        fontFamily: 'var(--dsw-font-mono, ui-monospace, monospace)',
        fontSize: '10.5px',
        fontWeight: 600,
        color: '#4150B8',
      },
      askSourceTitle: {
        fontSize: '11.5px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        minWidth: 0,
        maxWidth: '100%',
      },
      askSourceMeta: {
        fontSize: '10.5px',
        color: 'var(--dsw-alias-label-tertiary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        minWidth: 0,
        maxWidth: '100%',
      },
      askSourceOpen: {
        marginLeft: 'auto',
        flex: '0 0 auto',
        border: 'none',
        background: 'transparent',
        padding: 0,
        fontSize: '10.5px',
        color: '#4150B8',
        fontWeight: 600,
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
      askExcerpt: {
        fontSize: '11.5px',
        lineHeight: 1.5,
        color: 'var(--dsw-alias-label-secondary)',
        wordBreak: 'break-word',
      },
      askExcerptMeta: {
        fontSize: '10px',
        color: 'var(--dsw-alias-label-tertiary)',
        marginRight: '5px',
      },
    }

    /* ---------------------------------------------------------------- */
    /* Components                                                       */
    /* ---------------------------------------------------------------- */

    function StatusPill(props) {
      const { label } = props
      const palette = STATUS_STYLE[label.tone] || STATUS_STYLE.muted
      return h('span', {
        style: { ...S.statusPill, ...palette },
        title: label.title !== undefined ? label.title : label.text,
        'data-tone': label.tone,
      }, label.text)
    }

    function PriorityPicker(props) {
      const { row, sched, t } = props
      const current = levelOf(sched.niceOf(row.id))
      return h('span', { style: S.prioGroup, title: t('prioHint'), 'aria-label': t('prioOrder') },
        h('span', { style: S.prioLabel, title: t('priority') }, t('priority')),
        PRIORITY_LEVELS.map(level => {
          const active = level.nice === current.nice
          return h('button', {
            key: level.key,
            style: S.prioSlot,
            title: `${t(level.key)}（${level.nice > 0 ? '+' : ''}${level.nice}）`,
            'aria-pressed': active,
            'data-prio': level.key,
            'data-active': active ? 'true' : 'false',
            onClick: event => {
              event.stopPropagation()
              sched.set(row.id, level.nice)
            },
          },
            h('span', {
              style: {
                ...S.prioDot,
                background: level.color,
                opacity: active ? 1 : 0.35,
                transform: active ? 'scale(1.25)' : 'none',
                // Selected: white gap + coloured halo, so the choice is
                // unmistakable without moving any of the five slots.
                boxShadow: active
                  ? `0 0 0 2px var(--dsw-alias-bg-layer-1), 0 0 0 3.5px ${level.color}`
                  : 'none',
              },
            }),
          )
        }),
        h('span', { style: { ...S.prioLevel, color: current.color }, title: t(current.key) }, t(current.key)),
      )
    }

    function SessionRow(props) {
      const { row, rank, current, expanded, onToggle, onOpen, sched, t, query, narrow, draggable, onDragStart, onDragEnd, manual, column, onMove, now, selected, checkable, checked, onCheck, burnTokens, overBudget } = props
      const [hovered, setHovered] = useState(false)
      const [focused, setFocused] = useState(false)
      const [replyOpen, setReplyOpen] = useState(false)
      const [replyText, setReplyText] = useState('')
      const [replyState, setReplyState] = useState('idle')
      const moveByKey = event => {
        if (event.altKey !== true) return
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        if (typeof onMove !== 'function') return
        const index = KANBAN_IDS.indexOf(column)
        if (index === -1) return
        const next = KANBAN_IDS[index + (event.key === 'ArrowRight' ? 1 : -1)]
        if (next === undefined) return
        event.preventDefault()
        event.stopPropagation()
        onMove(row.id, next)
      }
      const label = statusLabel(t, row.status, row.finished === true)
      const extras = row.extras
      // The list reply is lean: it only says how many outline turns exist, and
      // the full outline is fetched the first time this card is expanded.
      const [outline, setOutline] = useState(() => (extras !== undefined && Array.isArray(extras.outline) ? extras.outline : null))
      const [outlineError, setOutlineError] = useState(undefined)
      const [timeline, setTimeline] = useState(null)
      const outlineCount = outline !== null
        ? outline.length
        : (extras !== undefined && typeof extras.outlineCount === 'number' ? extras.outlineCount : 0)
      const loadedOutline = outline !== null ? outline : []
      const displayed = query !== ''
        ? loadedOutline.filter(entry => `${entry.prompt} ${entry.response || ''}`.toLowerCase().includes(query.toLowerCase()))
        : loadedOutline
      useEffect(() => {
        if (expanded !== true || outline !== null) return undefined
        let cancelled = false
        const load = async () => {
          try {
            const response = await fetch(`${OUTLINE_ROUTE}?session=${encodeURIComponent(row.id)}`, { credentials: 'same-origin' })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            const data = await response.json()
            if (!cancelled) {
              setOutline(data !== null && Array.isArray(data.outline) ? data.outline : [])
              setTimeline(data !== null && Array.isArray(data.messages) ? data.messages : [])
            }
          } catch (error) {
            if (!cancelled) setOutlineError(error instanceof Error ? error.message : String(error))
          }
        }
        void load()
        return () => { cancelled = true }
      }, [expanded, outline])
      const stalled = row.running === true && typeof row.updatedAt === 'number' && typeof now === 'number' && now - row.updatedAt > stallMs()
      const burning = burnStalled(row, burnTokens, now)
      const costUsd = extras !== undefined && extras.usage !== undefined && typeof extras.usage.costUsd === 'number'
        ? extras.usage.costUsd
        : undefined
      const usagePriced = extras !== undefined && extras.usage !== undefined && typeof extras.usage.priced === 'number'
        ? extras.usage.priced
        : 0
      const usageUnpriced = extras !== undefined && extras.usage !== undefined && typeof extras.usage.unpriced === 'number'
        ? extras.usage.unpriced
        : 0
      const summary = extras !== undefined && extras.summary !== '' ? extras.summary : t('emptySummary')
      const sendReply = async () => {
        const text = replyText.trim()
        if (text === '' || replyState === 'busy') return
        setReplyState('busy')
        try {
          const response = await fetch(REPLY_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ session: row.id, text }),
          })
          if (!response.ok) {
            setReplyState('error')
            return
          }
          setReplyText('')
          setReplyState('sent')
        } catch {
          setReplyState('error')
        }
      }

      const metaParts = []
      if (row.cwd) metaParts.push(shortPath(row.cwd))
      if (extras !== undefined && extras.messageCount > 0) metaParts.push(`${extras.messageCount} ${t('turnsPrefix')}`)
      if (row.updatedAt !== undefined) metaParts.push(`${t('updatedPrefix')} ${compactAge(row.updatedAt)}`)
      if (row.origin === 'subagent') metaParts.push(t('subagent'))
      return h('div', {
        style: {
          ...S.card,
          ...(hovered ? S.cardHover : null),
          background: current || hovered ? 'var(--dsw-alias-bg-layer-2)' : S.card.background,
          borderColor: row.priority <= 1 ? TONE[row.priority === 0 ? 'danger' : 'warn'] : undefined,
          cursor: draggable === true ? 'grab' : undefined,
          outline: focused || selected ? '2px solid var(--dsw-alias-border-accent, #4150B8)' : 'none',
          outlineOffset: focused || selected ? '2px' : undefined,
        },
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
        tabIndex: 0,
        onKeyDown: moveByKey,
        'data-column': column,
        'aria-label': `${label.text} · ${row.title}`,
        draggable: draggable === true,
        onDragStart: draggable === true ? event => onDragStart(event, row.id) : undefined,
        onDragEnd: draggable === true ? event => onDragEnd(event, row.id) : undefined,
      },
      h('div', { style: narrow === true ? { ...S.rowHead, flexWrap: 'wrap', rowGap: '6px' } : S.rowHead },
        checkable === true
          ? h('button', {
            style: { ...S.check, ...(checked === true ? { background: TONE.info, borderColor: TONE.info, color: '#fff' } : null) },
            title: t('selectHint'),
            onClick: event => { event.stopPropagation(); if (typeof onCheck === 'function') onCheck() },
          }, checked === true ? '✓' : '')
          : null,
        h(StatusPill, { label, tone: label.tone }),
        narrow === true ? null : h('span', { style: S.rank }, `#${rank}`),
        h('span', { style: S.rowTitle, title: row.title }, row.title),
        manual !== undefined ? h('span', { style: S.manualTag, title: t('manualTagTitle') }, t('manualTag')) : null,
        narrow === true ? null : h('span', { style: S.meta, title: metaParts.join(' · ') }, metaParts.join(' · ')),
        narrow === true ? null : h('span', {
          style: S.runTime,
          title: t('runTimeTitle'),
          'data-runtime': formatRunTime(sched.runMsOf(row.id)),
          ref: node => registerRunClock(row.id, node),
        }, `⏱ ${formatRunTime(sched.runMsOf(row.id))}`),
        extras !== undefined && extras.usage !== undefined
          ? h('span', {
            style: S.usage,
            title: `${t('usageTitle')} · ${formatTokens(extras.usage.input)} in · ${formatTokens(extras.usage.output)} out · ${formatTokens(extras.usage.total)} total`,
          }, `${formatTokens(extras.usage.total)} tok`)
          : null,
        costUsd !== undefined
          ? h('span', {
            style: S.costChip,
            title: usagePriced > 0
              ? `${t('costTitle')} · ${formatUsd(costUsd)}${usageUnpriced > 0 ? ` · ${t('costPartial').replace('{n}', String(usageUnpriced))}` : ''}`
              : t('costUnpricedTitle'),
          }, usagePriced > 0 ? formatUsd(costUsd) : t('costUnpriced'))
          : null,
        stalled ? h('span', { style: S.stallTag, title: t('stallTitle') }, t('stallTag')) : null,
        burning ? h('span', { style: S.burnTag, title: t('burnTitle') }, t('burnTag')) : null,
        overBudget === true ? h('span', { style: S.budgetTag, title: t('budgetTagTitle') }, t('budgetTag')) : null,
        h(PriorityPicker, { row, sched, t }),
      ),
      h('div', {
        style: {
          display: 'flex',
          alignItems: 'flex-end',
          gap: '10px',
          flexWrap: narrow === true ? 'wrap' : 'nowrap',
          minWidth: 0,
        },
      },
        // Actions anchor to the card's left edge so the button column is the
        // same x in every card; the summary fills whatever width is left.
        h('div', {
          style: {
            display: 'flex',
            gap: '6px',
            alignItems: 'center',
            flex: '0 0 auto',
            order: narrow === true ? 2 : 0,
          },
        },
          h('button', {
            style: { ...S.buttonPrimary, padding: '3px 9px', fontSize: '12px' },
            onClick: () => onOpen(row.id),
          }, t('open')),
          replyOpen || row.running === true || row.status !== undefined && pendingKind(row.status) !== undefined
            ? h('button', {
              style: { ...S.subtleButton, padding: '3px 9px', fontSize: '12px' },
              title: t('replyTitle'),
              onClick: () => setReplyOpen(open => !open),
            }, '↩')
            : null,
          typeof onSnooze === 'function'
            ? h('button', {
              style: { ...S.subtleButton, padding: '3px 7px', fontSize: '12px' },
              title: t('snoozeTitle'),
              onClick: () => onSnooze(row.id),
            }, '⏸')
            : null,
          outlineCount > 0
            ? h('button', {
              style: { ...S.subtleButton, padding: '3px 9px', fontSize: '12px' },
              onClick: () => onToggle(row.id),
            }, `${t('outline')} · ${outlineCount}${expanded ? ' ▾' : ' ▸'}`)
            : h('span', {
              style: { display: 'inline-block', width: '78px' },
              'aria-hidden': true,
            }),
        ),
        h('div', {
          style: { ...S.summary, flex: '1 1 auto', minWidth: 0, order: narrow === true ? 1 : 0 },
          title: summary,
        }, summary),
      ),
      replyOpen
        ? h('div', { style: S.replyBox },
          h('textarea', {
            style: S.replyInput,
            value: replyText,
            rows: 2,
            placeholder: t('replyPlaceholder'),
            onChange: event => { setReplyText(event.target.value); setReplyState('idle') },
            onKeyDown: event => {
              if (event.key === 'Enter' && (event.metaKey === true || event.ctrlKey === true)) {
                event.preventDefault()
                void sendReply()
              }
            },
          }),
          h('div', { style: S.replyActions },
            h('span', { style: S.replyHint }, replyState === 'error'
              ? t('replyFailed')
              : replyState === 'sent'
                ? t('replySent')
                : replyState === 'busy'
                  ? t('replySending')
                  : t('replyHint')),
            h('button', {
              style: { ...S.buttonPrimary, padding: '3px 9px', fontSize: '12px' },
              disabled: replyState === 'busy' || replyText.trim() === '',
              onClick: () => void sendReply(),
            }, t('replySend')),
          ))
        : null,
      row.extrasError !== undefined
        ? h('div', { style: S.error }, `read error: ${row.extrasError}`)
        : null,
      expanded
        ? h('div', null,
          h('div', { style: S.outlineBox },
            outlineError !== undefined
              ? h('div', { style: S.error }, `${t('outlineFailed')}: ${outlineError}`)
              : outline === null
                ? h('div', { style: S.outlineItem }, t('outlineLoading'))
                : displayed.map(entry => h('div', {
                  key: String(entry.seq !== undefined ? entry.seq : entry.turn),
                  style: S.outlineItem,
                  onClick: () => onOpen(row.id),
                },
                h('span', { style: S.outlineSeq }, `#${entry.turn}`),
                h('span', null, entry.prompt),
                ))),
          timeline !== null && timeline.length > 0
            ? h('div', { style: S.timeline },
              h('div', { style: S.timelineTitle }, t('timelineTitle')),
              timeline.map((message, index) => h('div', {
                key: `${index}:${message.time || 0}`,
                style: S.timelineRow,
              },
              h('span', { style: S.timelineIcon }, message.role === 'user' ? '👤' : '🤖'),
              typeof message.time === 'number' ? h('span', { style: S.timelineTime }, compactAge(message.time)) : null,
              h('span', { style: S.timelineText }, message.text),
              )))
            : null,
        )
        : null,
      )
    }

    /* ---------------------------------------------------------------- */
    /* Pending approvals                                                */
    /* ---------------------------------------------------------------- */

    function clipText(text, limit) {
      return text.length > limit ? `${text.slice(0, Math.max(0, limit - 1))}…` : text
    }

    /** Resolve the approval's localized presentation copy, falling back to the audit reason. */
    function approvalReason(t, approval) {
      const display = approval.displayReason
      if (display !== null && typeof display === 'object') {
        const language = typeof navigator !== 'undefined' && typeof navigator.language === 'string'
          && navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
        if (typeof display[language] === 'string' && display[language] !== '') return display[language]
        if (typeof display.en === 'string' && display.en !== '') return display.en
      }
      if (typeof approval.reason === 'string' && approval.reason !== '') return approval.reason
      return ''
    }

    /** Pretty-print a Tool call's JSON arguments, falling back to raw text. */
    function formatToolArguments(raw) {
      if (typeof raw !== 'string' || raw === '') return ''
      try {
        return JSON.stringify(JSON.parse(raw), null, 2)
      } catch {
        return raw
      }
    }

    function parseToolArguments(raw) {
      if (typeof raw !== 'string' || raw === '') return {}
      try {
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
        return parsed
      } catch {
        return {}
      }
    }

    function firstLineOf(text, max) {
      const lines = String(text).split('\n')
      for (const line of lines) {
        if (line.trim() !== '') return clipText(line.trim(), max)
      }
      return ''
    }

    function countLines(text) {
      if (typeof text !== 'string' || text === '') return 0
      return text.split('\n').length
    }

    const FIELD_KEY_NAMES = {
      action: 'approvalFieldAction',
      target: 'approvalFieldTarget',
      name: 'approvalFieldName',
      id: 'approvalFieldId',
      tool_name: 'approvalFieldTool',
      enabled: 'approvalFieldEnabled',
      session: 'approvalFieldSession',
      limit: 'approvalFieldLimit',
      offset: 'approvalFieldOffset',
      message: 'approvalFieldMessage',
      file_path: 'approvalFieldFile',
      path: 'approvalFieldPath',
      command: 'approvalFieldCommand',
      description: 'approvalFieldDescription',
      content: 'approvalFieldContent',
      url: 'approvalFieldUrl',
      queries: 'approvalFieldQueries',
      pattern: 'approvalFieldPattern',
      prompt: 'approvalFieldPrompt',
      sandbox_permissions: 'approvalFieldSandbox',
      justification: 'approvalFieldJustification',
    }

    function fieldKeyLabel(t, key) {
      const dictKey = FIELD_KEY_NAMES[key]
      return dictKey !== undefined ? t(dictKey) : key
    }

    const SANDBOX_PATTERN = /sandbox|escalat|danger-full-access|workspace-write/i
    const ESCALATION_MODE = /escalate(?:d)? sandbox (?:to|from)\s+([a-z][a-z-]*)/i

    function escalationMode(reason) {
      if (typeof reason !== 'string') return ''
      const match = ESCALATION_MODE.exec(reason)
      return match !== null ? match[1] : ''
    }

    const SANDBOX_MODE_KEYS = {
      'workspace-write': 'sandboxModeWorkspaceWrite',
      'danger-full-access': 'sandboxModeFullAccess',
    }

    function escalationModeLabel(t, mode) {
      const key = SANDBOX_MODE_KEYS[mode]
      return key !== undefined ? t(key) : mode
    }

    function escalationTarget(reason) {
      if (typeof reason !== 'string') return ''
      const match = /((?:~\/|\/)[^\s,;，；)）]+)/.exec(reason)
      return match !== null ? clipText(match[1], 120) : ''
    }

    function permissionOf(t, tool, reason) {
      const lower = typeof tool === 'string' ? tool.toLowerCase() : ''
      if (typeof reason === 'string' && SANDBOX_PATTERN.test(reason)) return t('permSandbox')
      if (lower === '' ) return ''
      if (lower === 'plugin_manager' || lower.includes('plugin')) return t('permPlugin')
      if (lower === 'bash' || lower.includes('shell') || lower.includes('terminal')) return t('permCommand')
      if (lower === 'edit' || lower === 'write' || lower.includes('patch')) return t('permFileWrite')
      if (lower === 'read') return t('permFileRead')
      if (lower.includes('web') || lower.includes('fetch') || lower.includes('search')) return t('permNetwork')
      if (lower.includes('agent') || lower.includes('task')) return t('permAgent')
      return t('permOther')
    }

    /**
     * Tools whose worst case is reading: safe to approve in bulk. Anything that
     * can write, execute, or reach the network is deliberately excluded.
     */
    function isReadOnlyTool(tool) {
      const lower = typeof tool === 'string' ? tool.toLowerCase() : ''
      if (lower === '') return false
      if (lower === 'read' || lower === 'glob' || lower === 'grep' || lower === 'ls') return true
      if (lower.includes('read') || lower.includes('list') || lower.includes('search')) return true
      return false
    }

    const CAPABILITY_PATTERNS = [
      [/camera|webcam|摄像/i, 'capCamera'],
      [/microphone|mic\b|录音|麦克风/i, 'capMicrophone'],
      [/screen|screenshot|截屏|屏幕录制/i, 'capScreen'],
      [/clipboard|剪切板|剪贴板/i, 'capClipboard'],
      [/location|geolocation|定位/i, 'capLocation'],
      [/contacts|通讯录/i, 'capContacts'],
      [/calendar|日历/i, 'capCalendar'],
      [/notification|通知/i, 'capNotification'],
      [/keychain|credential|secret|token|密钥|凭据/i, 'capCredentials'],
      [/bluetooth|usb|设备/i, 'capDevice'],
    ]

    function capabilityOf(t, tool, args) {
      let haystack = typeof tool === 'string' ? tool : ''
      for (const key of Object.keys(args)) {
        haystack += ` ${key}`
        const value = args[key]
        if (typeof value === 'string') {
          if (value.length <= 120) haystack += ` ${value}`
        } else if (value !== null && typeof value === 'object') {
          haystack += ` ${JSON.stringify(value).slice(0, 120)}`
        }
      }
      for (const [pattern, dictKey] of CAPABILITY_PATTERNS) {
        if (pattern.test(haystack)) return t(dictKey)
      }
      return ''
    }

    const RESOURCE_KEYS = ['file_path', 'path', 'target', 'dir', 'directory', 'cwd', 'workdir', 'url', 'bundle', 'files', 'paths']

    function resourcesOf(args) {
      const found = []
      const push = value => {
        if (typeof value !== 'string' || value.trim() === '') return
        if (found.indexOf(value) !== -1) return
        found.push(value)
      }
      for (const key of RESOURCE_KEYS) {
        const value = args[key]
        if (Array.isArray(value)) value.forEach(push)
        else push(value)
      }
      for (const value of Object.values(args)) {
        if (typeof value === 'string' && /^(\/|~\.\/|~\/)/.test(value)) push(value)
      }
      return found.slice(0, 6)
    }

    const ACTION_DICT = {
      install_bundle: 'actInstallBundle',
      remove_bundle: 'actRemoveBundle',
      set_plugin: 'actSetPlugin',
      list_plugins: 'actListPlugins',
      list_bundles: 'actListBundles',
      set_version_exemption: 'actSetExemption',
    }

    function actionSummary(t, tool, args) {
      const action = typeof args.action === 'string' ? ACTION_DICT[args.action] : undefined
      if (action !== undefined) {
        const target = args.target !== undefined ? clipText(String(args.target), 90) : ''
        return target !== '' ? `${t(action)}${t('labelSeparator')}${target}` : t(action)
      }
      const scalars = []
      for (const key of ['action', 'target', 'name', 'id', 'path', 'tool_name', 'message', 'prompt', 'url', 'enabled']) {
        if (args[key] === undefined || args[key] === null || typeof args[key] === 'object') continue
        scalars.push(`${fieldKeyLabel(t, key)}=${clipText(String(args[key]), 60)}`)
        if (scalars.length >= 2) break
      }
      if (scalars.length === 0) {
        for (const key of Object.keys(args)) {
          const value = args[key]
          if (value === null || value === undefined || typeof value === 'object') continue
          scalars.push(`${fieldKeyLabel(t, key)}=${clipText(String(value), 40)}`)
          if (scalars.length >= 2) break
        }
      }
      if (scalars.length === 0) return ''
      return `${tool} ${scalars.join(' ')}`
    }

    /**
     * Translate a tool call into something a person can read without parsing
     * JSON: a one-line summary plus labelled fields. The raw arguments stay
     * available behind a toggle in the approval menu.
     */
    function describeToolCall(t, name, raw) {
      const args = parseToolArguments(raw)
      const fields = []
      const add = (label, value, mono) => {
        if (value === undefined || value === null || value === '') return
        fields.push({ label: String(label), value: clipText(String(value), 600), mono: mono === true })
      }
      const tool = typeof name === 'string' ? name : ''
      const path = args.file_path !== undefined ? args.file_path : args.path
      const reasonText = typeof args.reason === 'string'
        ? args.reason
        : typeof args.sandbox_permissions === 'string'
          ? args.sandbox_permissions
          : typeof args.justification === 'string' ? args.justification : ''
      if (args.command !== undefined) {
        add(t('approvalFieldCommand'), args.command, true)
        add(t('approvalFieldDescription'), args.description)
      } else if (args.old_string !== undefined || args.new_string !== undefined) {
        add(t('approvalFieldFile'), path, true)
        add(t('approvalFieldEdit'), `${t('approvalFieldRemoved')} ${countLines(args.old_string)} ${t('approvalFieldLines')} ${t('approvalFieldAdded')} ${countLines(args.new_string)} ${t('approvalFieldLines')}`)
      } else if (args.content !== undefined) {
        add(t('approvalFieldFile'), path, true)
        add(t('approvalFieldContent'), `${firstLineOf(args.content, 120)} (${countLines(args.content)} ${t('approvalFieldLines')})`)
      } else if (args.url !== undefined) {
        add(t('approvalFieldUrl'), args.url, true)
      } else if (args.queries !== undefined) {
        add(t('approvalFieldQueries'), [].concat(args.queries).join(' / '))
      } else if (args.pattern !== undefined) {
        add(t('approvalFieldPattern'), args.pattern, true)
        add(t('approvalFieldPath'), args.path)
      } else if (args.prompt !== undefined) {
        add(t('approvalFieldPrompt'), args.prompt)
      }
      const seen = ['command', 'description', 'old_string', 'new_string', 'content', 'url', 'queries', 'pattern', 'path', 'prompt', 'file_path']
      for (const key of Object.keys(args)) {
        if (seen.indexOf(key) !== -1) continue
        const value = args[key]
        const shown = key === 'action' && typeof value === 'string' && ACTION_DICT[value] !== undefined
          ? t(ACTION_DICT[value])
          : (typeof value === 'string' ? value : JSON.stringify(value))
        add(fieldKeyLabel(t, key), shown, typeof value === 'object')
      }
      let summary = tool
      if (args.command !== undefined) summary = `${t('approvalDoCommand')}${firstLineOf(args.command, 90)}`
      else if (args.url !== undefined) summary = `${t('approvalDoOpen')}${clipText(String(args.url), 90)}`
      else if (args.queries !== undefined) summary = `${t('approvalDoSearch')}${clipText([].concat(args.queries).join(' / '), 90)}`
      else if (args.pattern !== undefined) summary = `${t('approvalDoSearch')}${clipText(String(args.pattern), 90)}`
      else if (path !== undefined) summary = `${t('approvalDoFile')}${clipText(String(path), 110)}`
      else summary = actionSummary(t, tool, args)
      const capability = capabilityOf(t, tool, args)
      const sandboxArg = typeof args.sandbox_permissions === 'string' ? args.sandbox_permissions : ''
      const escalation = escalationMode(reasonText) !== ''
        ? escalationMode(reasonText)
        : (/^[a-z][a-z-]*$/.test(sandboxArg) ? sandboxArg : '')
      return {
        summary,
        fields,
        permission: permissionOf(t, tool, reasonText),
        capability,
        resources: resourcesOf(args),
        escalation,
      }
    }

    /** Fetch the Tool call an approval is waiting on (the host reads the persisted log). */
    async function requestToolCall(sessionId, callId) {
      const url = `${TOOLCALL_ROUTE}?session=${encodeURIComponent(sessionId)}&call=${encodeURIComponent(callId)}`
      const response = await fetch(url, { credentials: 'same-origin' })
      // An older Host that predates this route simply has no detail to show;
      // the request itself is still answerable from here.
      if (response.status === 404 || response.status === 503) return null
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** Tool-call details are immutable once recorded, so the inline approval
     *  box and the detail menu can share one cached lookup. */
    const toolCallCache = new Map()
    async function cachedToolCall(sessionId, callId) {
      const cacheKey = `${sessionId}:${callId}`
      if (toolCallCache.has(cacheKey)) return toolCallCache.get(cacheKey)
      let detail = null
      try {
        detail = await requestToolCall(sessionId, callId)
      } catch (error) {
        detail = null
      }
      toolCallCache.set(cacheKey, detail)
      return detail
    }

    function openApprovalMenu(approval, row, target) {
      const rect = target !== null && target !== undefined && typeof target.getBoundingClientRect === 'function'
        ? target.getBoundingClientRect()
        : { left: 0, top: 0, right: 0, bottom: 0, width: 0 }
      window.dispatchEvent(new CustomEvent(MENU_EVENT, {
        detail: {
          approval,
          sessionId: row.id,
          sessionTitle: row.title,
          anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
          anchorElement: target,
        },
      }))
    }

    /**
     * One pending approval as a queue entry. It renders right after its
     * Session, so the blocking request sits where that Session sits in the
     * schedule; clicking it opens the detail menu.
     */
    function ApprovalEntry(props) {
      const { t, row, approval } = props
      const [busy, setBusy] = useState('')
      const [failure, setFailure] = useState('')
      const [hovered, setHovered] = useState(false)
      const [described, setDescribed] = useState(null)
      const reason = approvalReason(t, approval)
      const rawReason = typeof approval.reason === 'string' ? approval.reason : ''
      const escalation = escalationMode(rawReason) !== '' ? escalationMode(rawReason) : (described !== null ? described.escalation : '')
      const toolName = approval.toolName || ''
      const sessionId = approval.sessionId !== undefined ? approval.sessionId : row.id
      useEffect(() => {
        const callId = approval.callId
        if (typeof callId !== 'string' || callId === '') return undefined
        let alive = true
        setDescribed(null)
        void cachedToolCall(String(sessionId), callId).then(detail => {
          if (!alive || detail === null) return
          setDescribed(describeToolCall(t, toolName, detail.arguments))
        })
        return () => { alive = false }
      }, [approval.callId, sessionId, toolName])
      const open = event => openApprovalMenu(approval, row, event.currentTarget)
      const answer = async (outcome, event) => {
        if (event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
        if (busy !== '') return
        setBusy(outcome)
        setFailure('')
        try {
          await approval.answer(outcome)
        } catch (error) {
          setFailure(error instanceof Error ? error.message : String(error))
          setBusy('')
        }
      }
      const noteField = described !== null
        ? described.fields.find(field => field.label === t('approvalFieldDescription'))
        : undefined
      const leftoverResources = described !== null
        ? described.resources.filter(value => !described.summary.includes(value))
        : []
      const resourcesLine = described !== null && leftoverResources.length > 0
        ? h('div', { style: S.approvalNote, title: leftoverResources.join('\n') }, `${t('approvalResourceLabel')}${t('labelSeparator')}${clipText(leftoverResources.join('、'), 120)}`)
        : null
      const permissionWithMode = escalation !== ''
        ? `${t('permSandbox')} → ${escalationModeLabel(t, escalation)}`
        : (described !== null && (described.capability !== '' || described.permission !== '') ? (described.capability !== '' ? described.capability : described.permission) : '')
      const escalationPath = escalation !== '' ? escalationTarget(rawReason) : ''
      const permissionLine = permissionWithMode !== '' ? permissionWithMode : t('permOther')
      const action = (outcome, label, style) => h('button', {
        style: { ...S.approvalAction, ...style },
        disabled: busy !== '',
        title: label,
        onClick: event => { void answer(outcome, event) },
        onKeyDown: event => event.stopPropagation(),
      }, busy === outcome ? t('approvalBusy') : label)
      return h('div', {
        style: { ...S.approvalEntry, ...(hovered ? S.approvalHover : null) },
        title: t('approvalOpenHint'),
        onClick: open,
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
      },
      h('div', { style: S.approvalTop },
        h('span', { style: { ...S.statusPill, ...STATUS_STYLE.danger }, title: t('statusApprovalTitle') }, t('statusApproval')),
        h('span', { style: S.approvalTool, title: approval.toolName || t('approvalFallbackTool') }, approval.toolName || t('approvalFallbackTool')),
        h('div', { style: S.approvalActions },
          action('rejected', t('approvalReject'), S.approvalRejectButton),
          action('allowed-once', t('approvalAllow'), S.approvalAllowButton),
        ),
      ),
      described !== null && described.summary !== ''
        ? h('div', { style: S.approvalRequest, title: described.summary }, described.summary)
        : (reason !== '' ? h('div', { style: S.approvalReason }, reason) : null),
      described !== null || escalation !== ''
        ? h('div', { style: S.approvalNote }, `${t('approvalFieldPermission')}${t('labelSeparator')}${permissionLine}`)
        : null,
      resourcesLine,
      escalationPath !== ''
        ? h('div', { style: S.approvalNote, title: escalationPath }, `${t('escalationTarget')}${t('labelSeparator')}${escalationPath}`)
        : null,
      escalation !== ''
        ? h('div', { style: S.approvalNote }, t('escalationExplain'))
        : null,
      described !== null && described.summary !== '' && reason !== '' && reason !== toolName && !described.summary.includes(reason)
        ? h('div', { style: S.approvalReason, title: reason }, `${t('approvalReasonLabel')}${t('labelSeparator')}${reason}`)
        : null,
      noteField !== undefined ? h('div', { style: S.approvalNote }, noteField.value) : null,
      failure !== '' ? h('div', { style: S.approvalFailure }, `${t('approvalFailed')} ${failure}`) : null,
      )
    }

    /**
     * Floating approval menu: details plus the single decision this request
     * accepts. Root-scoped overlay so the narrow right Sidebar cannot clip it.
     */
    function ApprovalMenuOverlay(props) {
      const { t } = props
      const [menu, setMenu] = useState(null)
      const [detail, setDetail] = useState({ phase: 'idle' })
      const [busy, setBusy] = useState(false)
      const [failure, setFailure] = useState('')
      const [showRaw, setShowRaw] = useState(false)
      const panelRef = useRef(null)
      const menuRef = useRef(null)

      useEffect(() => {
        const show = event => {
          if (event === null || typeof event !== 'object' || event.detail === undefined) return
          const next = event.detail
          // Re-clicking the same entry keeps the open menu (and its detail).
          if (menuRef.current !== null && menuRef.current.approval === next.approval) return
          menuRef.current = next
          setFailure('')
          setBusy(false)
          setShowRaw(false)
          setDetail({ phase: 'idle' })
          setMenu(next)
        }
        const close = () => {
          menuRef.current = null
          setMenu(null)
        }
        window.addEventListener(MENU_EVENT, show)
        window.addEventListener(MENU_CLOSE_EVENT, close)
        return () => {
          window.removeEventListener(MENU_EVENT, show)
          window.removeEventListener(MENU_CLOSE_EVENT, close)
        }
      }, [])

      useEffect(() => {
        if (menu === null) return undefined
        const callId = menu.approval.callId
        if (typeof callId !== 'string' || callId === '') {
          setDetail({ phase: 'none' })
          return undefined
        }
        let cancelled = false
        setDetail({ phase: 'loading' })
        requestToolCall(menu.sessionId, callId)
          .then(value => {
            if (cancelled) return
            setDetail(value === null ? { phase: 'none' } : { phase: 'ready', value })
          })
          .catch(error => {
            if (!cancelled) {
              setDetail({ phase: 'error', error: error instanceof Error ? error.message : String(error) })
            }
          })
        return () => { cancelled = true }
      }, [menu])

      // Answering elsewhere settles the request; drop the menu with it.
      useEffect(() => {
        if (menu === null) return undefined
        const timer = setInterval(() => {
          if (menu.approval.answerable !== true) {
            menuRef.current = null
            setMenu(null)
          }
        }, 1_000)
        return () => clearInterval(timer)
      }, [menu])

      useEffect(() => {
        if (menu === null) return undefined
        const outside = event => {
          const panel = panelRef.current
          if (panel !== null && event.target instanceof Node && panel.contains(event.target)) return
          const anchorElement = menu.anchorElement
          if (anchorElement instanceof Node && anchorElement.contains(event.target)) return
          menuRef.current = null
          setMenu(null)
        }
        const escape = event => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          menuRef.current = null
          setMenu(null)
        }
        // Keep Tab inside the dialog: the menu floats over the whole shell, so
        // focus escaping behind it would be a keyboard dead end.
        const trapTab = event => {
          if (event.key !== 'Tab') return
          const panel = panelRef.current
          if (panel === null || typeof panel.querySelectorAll !== 'function') return
          const nodes = Array.from(panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
            .filter(node => node.disabled !== true && node.tabIndex !== -1)
          if (nodes.length === 0) { event.preventDefault(); return }
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          const active = typeof document !== 'undefined' ? document.activeElement : null
          if (event.shiftKey && (active === first || active === panel)) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus() }
        }
        document.addEventListener('pointerdown', outside, true)
        document.addEventListener('keydown', escape, true)
        document.addEventListener('keydown', trapTab, true)
        return () => {
          document.removeEventListener('pointerdown', outside, true)
          document.removeEventListener('keydown', escape, true)
          document.removeEventListener('keydown', trapTab, true)
        }
      }, [menu])

      // Move focus into the dialog once it is on screen.
      useEffect(() => {
        if (menu === null) return
        const panel = panelRef.current
        if (panel !== null && typeof panel.focus === 'function') {
          try { panel.focus() } catch { /* detached */ }
        }
      }, [menu])

      if (menu === null) return null

      const answer = async outcome => {
        if (busy) return
        setBusy(true)
        setFailure('')
        try {
          await menu.approval.answer(outcome)
          menuRef.current = null
          setMenu(null)
        } catch (error) {
          setFailure(error instanceof Error ? error.message : String(error))
          if (menu.approval.answerable !== true) {
            menuRef.current = null
            setMenu(null)
          }
        } finally {
          setBusy(false)
        }
      }

      const anchor = menu.anchor
      const width = Math.min(320, Math.max(220, window.innerWidth - 24))
      const estimate = 300
      const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))
      const top = anchor.bottom + estimate < window.innerHeight
        ? anchor.bottom + 8
        : Math.max(8, anchor.top - estimate - 8)
      const toolName = menu.approval.toolName || (detail.phase === 'ready' ? detail.value.name : '')
      const described = detail.phase === 'ready'
        ? describeToolCall(t, toolName, detail.value.arguments)
        : { summary: '', fields: [], permission: '', capability: '', resources: [], escalation: '' }
      const menuReasonRaw = menu !== null && typeof menu.approval.reason === 'string' ? menu.approval.reason : ''
      const menuEscalation = escalationMode(menuReasonRaw) !== '' ? escalationMode(menuReasonRaw) : described.escalation
      const menuEscalationPath = menuEscalation !== '' ? escalationTarget(menuReasonRaw) : ''
      const rawText = detail.phase === 'ready' ? clipText(formatToolArguments(detail.value.arguments), 1_600) : ''
      const reason = approvalReason(t, menu.approval)

      return h('div', {
        ref: panelRef,
        tabIndex: -1,
        style: { ...S.menu, left: `${left}px`, top: `${top}px`, width: `${width}px` },
        role: 'dialog',
        'aria-label': t('approvalTitle'),
      },
      h('div', { style: S.menuHead },
        h('span', { style: { ...S.statusPill, ...STATUS_STYLE.danger }, title: t('statusApprovalTitle') }, t('statusApproval')),
        h('span', { style: S.menuTool }, menu.approval.toolName || t('approvalFallbackTool')),
      ),
      h('div', { style: S.menuBody },
        h('div', { style: S.menuSession }, `${t('approvalSession')} · ${menu.sessionTitle}`),
        reason !== '' ? h('div', { style: S.menuReason }, reason) : null,
        detail.phase === 'loading'
          ? h('div', { style: S.menuMuted }, t('approvalLoading'))
          : detail.phase === 'none'
            ? h('div', { style: S.menuMuted }, t('approvalNoArgs'))
            : detail.phase === 'error'
              ? h('div', { style: S.menuMuted }, `${t('approvalArgsError')} ${detail.error}`)
              : h(React.Fragment, null,
                described.summary !== '' ? h('div', { style: S.menuSummary }, described.summary) : null,
                described.permission !== '' || described.capability !== '' || menuEscalation !== ''
                  ? h('div', { style: S.menuPermission }, `${t('approvalFieldPermission')}${t('labelSeparator')}${menuEscalation !== '' ? `${t('permSandbox')} → ${escalationModeLabel(t, menuEscalation)}` : (described.capability !== '' ? described.capability : described.permission)}`)
                  : null,
                menuEscalationPath !== ''
                  ? h('div', { style: S.menuMuted }, `${t('escalationTarget')}${t('labelSeparator')}${menuEscalationPath}`)
                  : null,
                menuEscalation !== ''
                  ? h('div', { style: S.menuMuted }, t('escalationExplain'))
                  : null,
                described.resources.length > 0
                  ? h('div', { style: S.menuFields }, described.resources.map((value, index) => h('div', {
                    key: `resource:${index}`,
                    style: S.menuField,
                  },
                  h('span', { style: S.menuFieldLabel }, t('approvalResourceLabel')),
                  h('span', { style: { ...S.menuFieldValue, ...S.menuFieldMono } }, value),
                  )))
                  : null,
                described.fields.length > 0
                  ? h('div', { style: S.menuFields }, described.fields.map((field, index) => h('div', {
                    key: `${index}:${field.label}`,
                    style: S.menuField,
                  },
                  h('span', { style: S.menuFieldLabel }, field.label),
                  h('span', { style: field.mono ? { ...S.menuFieldValue, ...S.menuFieldMono } : S.menuFieldValue }, field.value),
                  )))
                  : detail.phase === 'ready' && rawText !== ''
                    ? h('pre', { style: S.menuArgs }, clipText(rawText, 600))
                    : h('div', { style: S.menuMuted }, t('approvalNoArgs')),
                detail.phase === 'ready' && rawText !== '' && showRaw === true
                  ? h('pre', { style: S.menuArgs }, rawText)
                  : null,
                ),
      ),
      failure !== '' ? h('div', { style: S.menuFailure }, `${t('approvalFailed')} ${failure}`) : null,
      h('div', { style: S.menuActions },
        detail.phase === 'ready' && rawText !== ''
          ? h('button', { style: S.subtleButton, disabled: busy, onClick: () => setShowRaw(value => !value) }, showRaw ? t('approvalRawHide') : t('approvalRawToggle'))
          : null,
        h('button', { style: S.subtleButton, disabled: busy, onClick: () => {
          menuRef.current = null
          setMenu(null)
        } }, t('approvalLater')),
        h('button', { style: S.subtleButton, disabled: busy, onClick: () => { void answer('rejected') } }, t('approvalReject')),
        h('button', { style: S.buttonPrimary, disabled: busy, onClick: () => { void answer('allowed-once') } }, busy ? t('approvalBusy') : t('approvalAllow')),
      ),
      )
    }

    /**
     * One pending `ask_user_question` batch as a queue entry. The options are
     * the asker's own labels, so answering here sends exactly what the
     * composer would send: one structured batch covering every question.
     */
    function QuestionEntry(props) {
      const { t, row, pending, onOpen } = props
      const questions = Array.isArray(pending.questions) ? pending.questions : []
      const [answers, setAnswers] = useState({})
      const [drafts, setDrafts] = useState({})
      const [busy, setBusy] = useState(false)
      const [failure, setFailure] = useState('')
      const [hovered, setHovered] = useState(false)
      if (questions.length === 0) return null
      const selectedOf = id => (Array.isArray(answers[id]) ? answers[id] : [])
      const customOf = id => (typeof drafts[id] === 'string' ? drafts[id] : '')
      const ready = questions.every(question => selectedOf(question.id).length > 0 || customOf(question.id).trim() !== '')
      const toggle = (question, label) => setAnswers(current => {
        const picked = Array.isArray(current[question.id]) ? current[question.id] : []
        const next = question.multiSelect === true
          ? (picked.includes(label) ? picked.filter(item => item !== label) : [...picked, label])
          : [label]
        return { ...current, [question.id]: next }
      })
      const submit = () => {
        if (busy === true || ready !== true) return
        const payload = { answers: questions.map(question => {
          const entry = { id: question.id, selected: selectedOf(question.id) }
          const custom = customOf(question.id).trim()
          if (custom !== '') entry.custom = custom
          return entry
        }) }
        setBusy(true)
        setFailure('')
        Promise.resolve(pending.answer(payload)).catch(error => {
          setBusy(false)
          setFailure(error instanceof Error ? error.message : String(error))
        })
      }
      return h('div', {
        style: { ...S.questionEntry, ...(hovered ? S.approvalHover : null) },
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
      },
      h('div', { style: S.questionTop },
        h('span', { style: { ...S.statusPill, ...STATUS_STYLE.warn }, title: t('statusQuestionTitle') }, t('statusQuestion')),
        h('span', { style: S.questionCount }, String(questions.length)),
        onOpen !== undefined
          ? h('button', {
            style: S.questionOpen,
            onClick: event => { event.stopPropagation(); onOpen() },
            title: t('statusQuestionTitle'),
          }, t('questionOpen'))
          : null,
      ),
      questions.map((question, index) => h('div', { key: question.id, style: S.questionBlock },
        question.header !== undefined && question.header !== ''
          ? h('div', { style: S.questionHeader }, question.header)
          : null,
        h('div', { style: S.questionText, title: question.question }, question.question),
        question.detail !== undefined && question.detail !== ''
          ? h('div', { style: S.questionDetail, title: question.detail }, question.detail)
          : null,
        Array.isArray(question.options) && question.options.length > 0
          ? h('div', { style: S.questionOptions },
            question.options.map(option => {
              const on = selectedOf(question.id).includes(option.label)
              return h('button', {
                key: option.label,
                type: 'button',
                style: { ...S.questionOption, ...(on ? S.questionOptionOn : null) },
                title: option.description !== undefined ? option.description : option.label,
                onClick: event => { event.stopPropagation(); toggle(question, option.label) },
              }, option.label)
            }),
          )
          : null,
        h('input', {
          type: 'text',
          style: S.questionInput,
          placeholder: t('questionCustomPlaceholder'),
          value: customOf(question.id),
          onChange: event => setDrafts(current => ({ ...current, [question.id]: event.target.value })),
          onKeyDown: event => { if (event.key === 'Enter') submit() },
          onClick: event => event.stopPropagation(),
          'aria-label': `${t('questionCustomPlaceholder')} ${index + 1}`,
        }),
      )),
      failure !== '' ? h('div', { style: S.approvalFailure }, `${t('questionFailed')} ${failure}`) : null,
      h('div', { style: S.questionActions },
        h('button', {
          type: 'button',
          style: { ...S.questionSubmit, ...(ready === false || busy === true ? S.questionSubmitOff : null) },
          disabled: ready === false || busy === true,
          onClick: event => { event.stopPropagation(); submit() },
        }, busy === true ? t('questionSubmitting') : t('questionSubmit')),
      ),
      )
    }

    const pendingIn = rows => rows.filter(row => row.status !== undefined && pendingKind(row.status) !== undefined).length

    function queueFailureMessage(error, t) {
      const raw = error instanceof Error ? error.message : String(error ?? '')
      if (/^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?)$/i.test(raw)) return t('queueNetworkError')
      return raw === '' ? t('queueFailed') : raw
    }

    function AlertsLayer(props) {
      const node = h('div', {
        ref: props.menuRef,
        role: 'dialog',
        'aria-label': props.label,
        style: props.style,
      }, props.children)
      if (createPortal !== null && typeof document !== 'undefined' && document.body !== null && document.body !== undefined) {
        return createPortal(node, document.body)
      }
      return node
    }

    function BoardPage(props) {
      const { t, useSessions, useSessionStatus, useWorkspaces, openSession, sessionId } = props
      if (typeof useSessions !== 'function' || typeof useSessionStatus !== 'function') {
        return h('div', { style: S.page }, h('div', { style: S.empty }, t('unsupported')))
      }
      const sessions = useSessions(state => state)
      const statuses = useSessionStatus(state => state)
      const workspaceSnapshot = typeof useWorkspaces === 'function' ? useWorkspaces(state => state) : undefined
      const archivedSessionIds = Array.isArray(workspaceSnapshot)
        ? workspaceSnapshot
        : workspaceSnapshot !== null && workspaceSnapshot !== undefined && Array.isArray(workspaceSnapshot.archivedSessionIds)
          ? workspaceSnapshot.archivedSessionIds
          : undefined
      const workspaceItems = workspaceSnapshot !== null && workspaceSnapshot !== undefined && Array.isArray(workspaceSnapshot.items)
        ? workspaceSnapshot.items
        : []
      const activeWorkspacePath = useMemo(() => {
        if (!Array.isArray(workspaceItems) || typeof sessionId !== 'string' || sessionId === '') return ''
        const own = workspaceItems.find(item => Array.isArray(item.sessionIds) && item.sessionIds.includes(sessionId))
        if (own !== undefined && typeof own.path === 'string') return own.path
        const cwd = sessions !== undefined && sessions.byId !== undefined && sessions.byId[sessionId] !== undefined
          ? sessions.byId[sessionId].cwd
          : undefined
        if (typeof cwd !== 'string' || cwd === '') return ''
        const matched = workspaceItems.find(item => item.path === cwd)
        return matched !== undefined && typeof matched.path === 'string' ? matched.path : ''
      }, [workspaceItems, sessions, sessionId])
      // The left Sidebar already lists every Session, so this board is the work
      // queue instead: Sessions that are running, queued, waiting for the user,
      // or finished and unchecked. The Session whose right Sidebar hosts the
      // tab stays in the queue too, marked as the current one.
      const live = useMemo(
        () => buildRows(sessions, statuses, { byId: {} })
          .filter(row => row.blank !== true && row.priority < 5),
        [sessions, statuses],
      )
      const liveIdsKey = useMemo(() => live.map(row => row.id).join('|'), [live])
      const spend = useSpend(liveIdsKey)
      // Only background work needs a summary, so the host reads just these logs.
      const seed = useMemo(() => ({
        phase: sessions !== undefined ? sessions.phase : undefined,
        ids: live.map(row => row.id),
      }), [sessions, live])
      const persisted = usePersisted(seed, live.some(row => row.running === true))
      const [query, setQuery] = useState('')
      const [expanded, setExpanded] = useState({})
      const [workspace, setWorkspace] = useState(loadWorkspace)
      const [snooze, setSnooze] = useState(loadSnooze)
      const [now, setNow] = useState(Date.now())
      const [armed, setArmed] = useState(false)
      const [selectedId, setSelectedId] = useState('')
      const [alertPrefs, setAlertPrefs] = useState(readAlertPrefs)
      const [budgetDrafts, setBudgetDrafts] = useState(() => {
        const drafts = {}
        const budgets = readAlertPrefs().budgets || {}
        for (const name of Object.keys(budgets)) drafts[name] = String(budgets[name])
        return drafts
      })
      const [notifyPermission, setNotifyPermission] = useState(notificationPermissionOf)
      const [webhookDraft, setWebhookDraft] = useState(() => readAlertPrefs().webhookUrl)
      const [webhookTesting, setWebhookTesting] = useState(false)
      const [webhookResult, setWebhookResult] = useState(null)
      const [queue, setQueue] = useState(readQueue)
      const [queueActive, setQueueActive] = useState(loadQueueActive)
      const [queueOpen, setQueueOpen] = useState(() => readQueue().length > 0)
      const [queueText, setQueueText] = useState('')
      const [queueTarget, setQueueTarget] = useState('')
      const [queueCwd, setQueueCwd] = useState('')
      const [queueThenText, setQueueThenText] = useState('')
      const [queueThenOpen, setQueueThenOpen] = useState(false)
      const [queueTick, setQueueTick] = useState(0)
      const [feedbackState, setFeedbackState] = useState('idle')
      const [feedbackCopied, setFeedbackCopied] = useState('')
      const command = useCommandData()
      const [commandOpen, setCommandOpen] = useState(loadCommandOpen)
      const queueRef = useRef(queue)
      queueRef.current = queue
      const queueDefaultCwdRef = useRef(activeWorkspacePath)
      queueDefaultCwdRef.current = activeWorkspacePath
      const queueBusyRef = useRef(false)
      const feedbackBusyRef = useRef(false)
      const searchRef = useRef(null)
      const selectedRef = useRef('')
      const visibleRef = useRef([])
      // Locally remembered "finished, not opened yet" markers. completionUnread
      // covers background Sessions; this also keeps a Session that finishes in
      // the main view (or whose unread flag never flips) until it is opened.
      const finishedRef = useRef(loadFinished())
      const [finished, setFinished] = useState(finishedRef.current)
      const [showDone, setShowDone] = useState(loadShowDone)
      const runningRef = useRef(new Map())
      const unreadRef = useRef(new Map())
      useEffect(() => {
        if (sessions === undefined || sessions.phase !== 'ready') return
        const next = { ...finishedRef.current }
        let changed = false
        const completed = []
        const running = new Map()
        const unread = new Map()
        for (const id of sessions.ids) {
          const status = statuses !== undefined && typeof statuses.get === 'function' ? statuses.get(id) : undefined
          const isRunning = status !== undefined && status.running === true
          const isUnread = status !== undefined && status.completionUnread === true
          const wasRunning = runningRef.current.get(id) === true
          const wasUnread = unreadRef.current.get(id) === true
          running.set(id, isRunning)
          unread.set(id, isUnread)
          if (isRunning) {
            if (next[id] !== undefined) { delete next[id]; changed = true }
          } else if (wasUnread && !isUnread) {
            // The unread flag was just cleared by viewing it elsewhere.
            if (next[id] !== undefined) { delete next[id]; changed = true }
          } else if (wasRunning && next[id] === undefined) {
            next[id] = Date.now()
            changed = true
            completed.push(id)
          }
        }
        for (const id of Object.keys(next)) {
          if (sessions.ids.indexOf(id) !== -1) continue
          delete next[id]
          changed = true
        }
        runningRef.current = running
        unreadRef.current = unread
        if (!changed) return
        finishedRef.current = next
        setFinished(next)
        storeFinished(next)
        if (completed.length > 0) recordDailyDone(completed.length)
      }, [sessions, statuses])

      // Expire snoozes on a slow clock; a hidden card must come back on its own.
      useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 60_000)
        return () => clearInterval(timer)
      }, [])
      useEffect(() => {
        setSnooze(previous => {
          const next = {}
          for (const [id, until] of Object.entries(previous)) {
            if (typeof until === 'number' && until > now) next[id] = until
          }
          if (Object.keys(next).length === Object.keys(previous).length) return previous
          storeSnooze(next)
          return next
        })
      }, [now])

      const baseRows = useMemo(
        () => buildRows(sessions, statuses, persisted)
          .map(row => {
            if (finished[row.id] === undefined) return row
            // A finished but unopened row sorts like an unread one.
            return { ...row, finished: true, priority: Math.min(row.priority, 3) }
          })
          .filter(row => row.blank !== true && row.priority < 5),
        [sessions, statuses, persisted, finished],
      )
      const rows = useMemo(
        () => baseRows.filter(row =>
          (snooze[row.id] === undefined || snooze[row.id] <= now) &&
          (workspace === '' || cwdGroup(row.cwd) === workspace)),
        [baseRows, snooze, workspace, now],
      )
      const alertWorkspaces = useMemo(() => {
        const names = []
        for (const row of rows) {
          const group = cwdGroup(row.cwd)
          if (group !== '' && names.indexOf(group) < 0) names.push(group)
        }
        return names
      }, [rows])
      const spendByGroup = useMemo(() => {
        const byGroup = {}
        const workspaces = spend !== null && spend.workspaces !== undefined ? spend.workspaces : {}
        for (const cwd of Object.keys(workspaces)) {
          const group = cwdGroup(cwd)
          if (group === '') continue
          const entry = workspaces[cwd]
          const bucket = byGroup[group] ?? { usd: 0, total: 0, sessions: 0, unpriced: 0 }
          bucket.usd += Number(entry.usd) || 0
          bucket.total += Number(entry.total) || 0
          bucket.sessions += Number(entry.sessions) || 0
          bucket.unpriced += Number(entry.unpriced) || 0
          byGroup[group] = bucket
        }
        return byGroup
      }, [spend])
      const spendTotal = Object.keys(spendByGroup).reduce((sum, name) => sum + spendByGroup[name].usd, 0)
      const spendUnpriced = Object.keys(spendByGroup).reduce((sum, name) => sum + spendByGroup[name].unpriced, 0)
      const guardBudgetNames = useMemo(() => {
        const names = []
        for (const name of alertWorkspaces.concat(Object.keys(alertPrefs.budgets || {}))) {
          if (name !== '' && names.indexOf(name) < 0) names.push(name)
        }
        return names
      }, [alertWorkspaces, alertPrefs.budgets])
      const budgetFor = name => {
        const raw = alertPrefs.budgets !== undefined ? alertPrefs.budgets[name] : undefined
        return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0
      }
      const overBudgetGroup = group => {
        const amount = budgetFor(group)
        return amount > 0 && (spendByGroup[group] !== undefined ? spendByGroup[group].usd : 0) >= amount
      }
      const saveAlertPrefs = next => {
        setAlertPrefs(next)
        writeAlertPrefs(next)
      }
      const saveBudgetDraft = name => {
        const raw = budgetDrafts[name]
        const trimmed = typeof raw === 'string' ? raw.trim() : ''
        const value = trimmed === '' ? 0 : Number(trimmed)
        const budgets = { ...(alertPrefs.budgets || {}) }
        if (!Number.isFinite(value) || value <= 0) delete budgets[name]
        else budgets[name] = Math.round(value * 100) / 100
        saveAlertPrefs({ ...alertPrefs, budgets })
      }
      const setBurnTokens = value => {
        const number = Number(value)
        const next = Number.isFinite(number) && number >= 0 ? Math.floor(number) : 0
        saveAlertPrefs({ ...alertPrefs, burnTokens: next })
      }
      const saveWebhookDraft = () => {
        const url = webhookDraft.trim()
        if (url !== '' && webhookProviderOf(url) === '') {
          setWebhookResult({ kind: 'fail', detail: t('alertsWebhookUnrecognized'), auto: false })
          return
        }
        setWebhookDraft(url)
        saveAlertPrefs({
          ...alertPrefs,
          webhookUrl: url,
          webhookEnabled: url === '' ? false : alertPrefs.webhookEnabled === true,
        })
        setWebhookResult({ kind: 'saved', detail: '', auto: false })
      }
      const toggleWebhookEnabled = () => {
        if (alertPrefs.webhookEnabled === true) {
          saveAlertPrefs({ ...alertPrefs, webhookEnabled: false })
          return
        }
        const url = (webhookDraft.trim() || alertPrefs.webhookUrl).trim()
        if (url === '') {
          setWebhookResult({ kind: 'fail', detail: t('alertsWebhookEmpty'), auto: false })
          return
        }
        if (webhookProviderOf(url) === '') {
          setWebhookResult({ kind: 'fail', detail: t('alertsWebhookUnrecognized'), auto: false })
          return
        }
        setWebhookDraft(url)
        saveAlertPrefs({ ...alertPrefs, webhookUrl: url, webhookEnabled: true })
        setWebhookResult(null)
      }
      const testWebhook = async () => {
        const url = webhookDraft.trim() || alertPrefs.webhookUrl
        if (url === '') {
          setWebhookResult({ kind: 'fail', detail: t('alertsWebhookEmpty'), auto: false })
          return
        }
        if (webhookProviderOf(url) === '') {
          setWebhookResult({ kind: 'fail', detail: t('alertsWebhookUnrecognized'), auto: false })
          return
        }
        setWebhookTesting(true)
        setWebhookResult(null)
        const result = await postAlertWebhook(url, t('webhookTestText'))
        setWebhookTesting(false)
        if (result.ok) setWebhookResult({ kind: 'ok', detail: '', auto: false })
        else setWebhookResult({ kind: 'fail', detail: result.error, auto: false })
      }
      const enableNotifications = async () => {
        const permission = await requestNotificationPermission()
        setNotifyPermission(permission)
      }
      const visibleRows = disambiguateTitles(rows)
      const sched = useSched(rows)
      const ordered = useMemo(() => sortSched(visibleRows, sched.byId), [visibleRows, sched.byId])
      const finishedCount = ordered.filter(row => rowIsDone(row)).length
      const matching = useMemo(() => {
        // An explicit status:done search must always find completed Sessions,
        // even when the Done column is temporarily hidden.
        const wantsDone = parseQuery(query).status === 'done'
        return ordered.filter(row => matches(row, query) && (showDone || wantsDone || !rowIsDone(row)))
      }, [ordered, query, showDone])
      // Cross-session content search: free-text tokens are also matched against
      // prompts and answers on the host (debounced; host caches per-fold corpus).
      const searchText = useMemo(() => parseQuery(query).terms.join(' ').trim(), [query])
      const contentSeqRef = useRef(0)
      const [contentHits, setContentHits] = useState(null)
      const [contentSearching, setContentSearching] = useState(false)
      useEffect(() => {
        const seq = ++contentSeqRef.current
        if (searchText.length < 2) {
          setContentHits(null)
          setContentSearching(false)
          return undefined
        }
        if (sessions === undefined || sessions.phase !== 'ready' || typeof fetch !== 'function') return undefined
        setContentSearching(true)
        const ids = live.map(row => row.id)
        const known = {}
        const knownById = persisted !== undefined && persisted.byId !== null && typeof persisted.byId === 'object' ? persisted.byId : {}
        for (const id of ids) {
          const entry = knownById[id]
          if (entry !== undefined && typeof entry.updatedAt === 'number') known[id] = entry.updatedAt
        }
        const timer = setTimeout(() => {
          void (async () => {
            try {
              const response = await fetch(SEARCH_ROUTE, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ q: searchText, ids, known }),
              })
              if (seq !== contentSeqRef.current) return
              if (!response.ok) {
                setContentHits({ q: searchText, results: [], failed: true })
                setContentSearching(false)
                return
              }
              const data = await response.json()
              if (seq !== contentSeqRef.current) return
              setContentHits({ q: searchText, results: data !== null && Array.isArray(data.results) ? data.results : [] })
              setContentSearching(false)
            } catch {
              if (seq !== contentSeqRef.current) return
              setContentHits({ q: searchText, results: [], failed: true })
              setContentSearching(false)
            }
          })()
        }, 300)
        return () => clearTimeout(timer)
      }, [searchText, sessions])


      // Cross-window reminder: raise desktop notifications and/or one combined
      // Webhook push when a Session starts waiting for you or just finished.
      // State tracking always runs; delivery depends on permission/preferences.
      const notifyPrevRef = useRef({})
      const notifyFirstPassRef = useRef(true)
      const digestAttemptRef = useRef('')
      const burnPrevRef = useRef({})
      const budgetPrevRef = useRef({})
      useEffect(() => {
        const prev = notifyPrevRef.current
        const prevBurn = burnPrevRef.current
        const prevBudget = budgetPrevRef.current
        const next = {}
        const firstPass = notifyFirstPassRef.current
        notifyFirstPassRef.current = false
        const prefs = alertPrefs
        const notes = []
        for (const row of rows) {
          const kind = row.status !== undefined ? pendingKind(row.status) : undefined
          const state = rowIsDone(row) ? 'done' : kind === 'approval' ? 'approval' : kind === 'question' ? 'question' : kind === 'plan-review' ? 'plan-review' : ''
          next[row.id] = state
          if (firstPass || state === '' || prev[row.id] === state) continue
          if (prefs.dnd === true) continue
          const group = cwdGroup(row.cwd)
          if (group !== '' && prefs.muted[group] === true) continue
          if (row.priority > prefs.maxPriority) continue
          const key = state === 'done' ? 'notifyDone' : state === 'approval' ? 'notifyApproval' : state === 'question' ? 'notifyQuestion' : 'notifyPlan'
          notes.push({ key, title: t(key), body: row.title, id: row.id })
        }
        notifyPrevRef.current = next
        const burnNext = {}
        const burnTokens = burnTokensOf(prefs)
        for (const row of rows) {
          if (!burnStalled(row, burnTokens, now)) continue
          const stamp = row.updatedAt
          burnNext[row.id] = stamp
          if (firstPass || prevBurn[row.id] === stamp) continue
          if (prefs.dnd === true) continue
          const group = cwdGroup(row.cwd)
          if (group !== '' && prefs.muted[group] === true) continue
          if (row.priority > prefs.maxPriority) continue
          notes.push({
            key: 'notifyBurn',
            title: t('notifyBurn'),
            body: t('notifyBurnBody')
              .replace('{title}', row.title)
              .replace('{tokens}', formatTokens(row.extras.usage.total)),
            id: row.id,
          })
        }
        burnPrevRef.current = burnNext
        const budgetNext = {}
        const today = spend !== null && spend.day !== undefined ? spend.day : ''
        for (const name of Object.keys(prefs.budgets || {})) {
          const amount = prefs.budgets[name]
          const used = spendByGroup[name] !== undefined ? spendByGroup[name].usd : 0
          const signature = today !== '' && typeof amount === 'number' && amount > 0 && used >= amount
            ? `${today}|${amount}`
            : ''
          budgetNext[name] = signature
          if (firstPass || signature === '' || prevBudget[name] === signature) continue
          if (prefs.dnd === true || prefs.muted[name] === true) continue
          const row = rows.find(item => cwdGroup(item.cwd) === name)
          notes.push({
            key: 'notifyBudget',
            title: t('notifyBudget'),
            body: t('notifyBudgetBody')
              .replace('{workspace}', name)
              .replace('{spent}', formatUsd(used))
              .replace('{budget}', formatUsd(amount)),
            id: row !== undefined ? row.id : '',
          })
        }
        budgetPrevRef.current = budgetNext
        if (notes.length === 0) return undefined
        const canDesktop = notificationPermissionOf() === 'granted' &&
          (prefs.focusNotify === true || alertWindowHidden())
        if (canDesktop) {
          try {
            if (notes.length === 1) {
              const only = notes[0]
              const note = new Notification(only.title, {
                body: only.body,
                tag: only.id !== '' ? `dsh-radar:${only.id}` : `dsh-radar:${only.key}`,
              })
              if (only.id !== '') note.onclick = () => openRow(only.id)
            } else {
              const merged = new Notification(t('notifyMergedTitle').replace('{n}', String(notes.length)), {
                body: notes.map(item => `${item.title}: ${item.body}`).join('\n'),
                tag: 'dsh-radar:batch',
              })
              const first = notes.find(item => item.id !== '')
              if (first !== undefined) merged.onclick = () => openRow(first.id)
            }
          } catch { /* notifications can be unavailable */ }
        }
        const webhookUrl = typeof prefs.webhookUrl === 'string' ? prefs.webhookUrl.trim() : ''
        if (prefs.webhookEnabled === true && webhookUrl !== '' && webhookProviderOf(webhookUrl) !== '') {
          const text = `dsh-radar\n${notes.map(item => `${item.title}: ${item.body}`).join('\n')}`
          void postAlertWebhook(webhookUrl, text).then(result => {
            if (result.ok) setWebhookResult({ kind: 'ok', detail: '', auto: true })
            else setWebhookResult({ kind: 'fail', detail: result.error, auto: true })
          })
        }
        return undefined
      }, [rows, alertPrefs, now, spend, spendByGroup])

      // Daily digest: once per local day, deliver yesterday's completion ledger
      // and today's pending count through desktop notification and/or Webhook.
      useEffect(() => {
        if (alertPrefs.digest !== true || alertPrefs.dnd === true) return undefined
        const today = alertDayKey(new Date(now))
        if (digestAttemptRef.current === today || digestDeliveredOn(today)) return undefined
        const canDesktop = notificationPermissionOf() === 'granted'
        const webhookUrl = typeof alertPrefs.webhookUrl === 'string' ? alertPrefs.webhookUrl.trim() : ''
        const canWebhook = alertPrefs.webhookEnabled === true && webhookUrl !== '' && webhookProviderOf(webhookUrl) !== ''
        if (!canDesktop && !canWebhook) return undefined
        if (!claimDigestDay(today)) return undefined
        digestAttemptRef.current = today
        const done = yesterdayDoneCount(now, finishedRef.current)
        const waiting = pendingIn(baseRows)
        const title = t('digestTitle')
        const body = t('digestBody')
          .replace('{done}', String(done))
          .replace('{waiting}', String(waiting))
        let desktopDelivered = false
        if (canDesktop) {
          try {
            new Notification(title, { body, tag: 'dsh-radar:digest' })
            desktopDelivered = true
          } catch { /* notifications can be unavailable */ }
        }
        if (desktopDelivered) {
          markDigestDelivered(today)
          setNow(Date.now())
        }
        if (canWebhook) {
          void postAlertWebhook(webhookUrl, `${title}\n${body}`).then(result => {
            if (result.ok) {
              markDigestDelivered(today)
              setNow(Date.now())
            } else {
              setWebhookResult({ kind: 'fail', detail: result.error, auto: true })
            }
            releaseDigestDay(today)
          })
        } else {
          releaseDigestDay(today)
        }
        return undefined
      }, [now, alertPrefs, baseRows, finished, notifyPermission])

      // The tab title and optional app badge carry the pending count so a
      // collapsed window or Dock still shows that something needs attention.
      useEffect(() => {
        if (typeof document === 'undefined' || typeof document.title !== 'string') return undefined
        const count = pendingIn(baseRows)
        const base = document.title.replace(/^⚠\d+ · /, '')
        const nextTitle = count > 0 ? `⚠${count} · ${base}` : base
        if (document.title !== nextTitle) document.title = nextTitle
        return () => {
          if (typeof document.title === 'string') document.title = document.title.replace(/^⚠\d+ · /, '')
        }
      }, [baseRows])
      useEffect(() => {
        syncAppBadge(pendingIn(baseRows))
      }, [baseRows])
      useEffect(() => () => {
        syncAppBadge(0)
      }, [])

      const toggle = id => setExpanded(previous => ({ ...previous, [id]: previous[id] !== true }))
      const clearFinished = () => {
        finishedRef.current = {}
        setFinished({})
        storeFinished({})
        runningRef.current.clear()
        unreadRef.current.clear()
      }
      const toggleShowDone = () => setShowDone(previous => { const next = previous !== true; storeShowDone(next); return next })

      const openRow = id => {
        if (finishedRef.current[id] !== undefined) {
          const next = { ...finishedRef.current }
          delete next[id]
          finishedRef.current = next
          setFinished(next)
          storeFinished(next)
          runningRef.current.delete(id)
          unreadRef.current.delete(id)
        }
        openSession(id)
      }

      const [zoom, setZoom] = useState(loadZoom)
      const [alertsOpen, setAlertsOpen] = useState(false)
      const [selecting, setSelecting] = useState(false)
      const [picked, setPicked] = useState({})
      const [copied, setCopied] = useState(false)
      const copiedTimer = useRef(0)
      const [doneSound, setDoneSound] = useState(doneNotifyEnabled)
      const [approvalSound, setApprovalSound] = useState(approvalNotifyEnabled)
      const [stallMin, setStallMin] = useState(stallMinutes)
      const alertsRef = useRef(null)
      const alertsMenuRef = useRef(null)
      const pageRef = useRef(null)
      const [, setAlertsRelayout] = useState(0)
      useEffect(() => {
        if (alertsOpen !== true || typeof document === 'undefined') return undefined
        const close = event => {
          const node = alertsRef.current
          if (node !== null && node !== undefined && typeof node.contains === 'function' && node.contains(event.target)) return
          const menu = alertsMenuRef.current
          if (menu !== null && menu !== undefined && typeof menu.contains === 'function' && menu.contains(event.target)) return
          setAlertsOpen(false)
        }
        document.addEventListener('mousedown', close)
        return () => document.removeEventListener('mousedown', close)
      }, [alertsOpen])
      useEffect(() => {
        if (alertsOpen !== true || typeof window === 'undefined') return undefined
        const bump = () => setAlertsRelayout(value => value + 1)
        window.addEventListener('resize', bump)
        let observer = null
        if (typeof ResizeObserver === 'function') {
          observer = new ResizeObserver(bump)
          if (pageRef.current !== null && pageRef.current !== undefined) observer.observe(pageRef.current)
          if (alertsRef.current !== null && alertsRef.current !== undefined) observer.observe(alertsRef.current)
        }
        return () => {
          window.removeEventListener('resize', bump)
          if (observer !== null) observer.disconnect()
        }
      }, [alertsOpen])
      useEffect(() => {
        if (alertsOpen === true) setNotifyPermission(notificationPermissionOf())
      }, [alertsOpen])
      const [kanban, setKanban] = useState(loadKanban)
      const [collapsedMap, setCollapsedMap] = useState(loadCollapsed)
      const [dropTarget, setDropTarget] = useState(null)
      const dragRef = useRef(null)
      const [dragActive, setDragActive] = useState(false)
      const lastDropRef = useRef(0)
      const [narrow, setNarrow] = useState(false)
      const scrollRef = useRef(null)
      useEffect(() => {
        const el = scrollRef.current
        if (el === null || el === undefined) return
        let frame = 0
        const apply = () => {
          frame = 0
          const width = el.clientWidth
          if (width <= 0) return
          // Wide hysteresis: a narrow panel must grow past 440px again before
          // the compact layout is dropped, so a reflow that changes the width
          // by a few pixels cannot flip the layout back and forth.
          setNarrow(previous => (previous ? width > 440 : width < 360))
        }
        const schedule = () => {
          if (frame !== 0) return
          if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(apply)
          else apply()
        }
        apply()
        if (typeof ResizeObserver === 'function') {
          const observer = new ResizeObserver(schedule)
          observer.observe(el)
          return () => {
            if (frame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
            observer.disconnect()
          }
        }
        window.addEventListener('resize', schedule)
        return () => window.removeEventListener('resize', schedule)
      }, [])
      const applyZoom = next => {
        const clamped = clampZoom(next)
        setZoom(clamped)
        saveZoom(clamped)
      }

      const webhookProvider = webhookProviderOf(webhookDraft)
      let webhookStatusText = ''
      let webhookStatusStyle = S.alertsHint
      if (webhookResult !== null) {
        if (webhookResult.kind === 'saved') {
          webhookStatusText = t('alertsWebhookSaved')
        } else if (webhookResult.kind === 'ok') {
          webhookStatusText = t(webhookResult.auto === true ? 'alertsWebhookAutoOk' : 'alertsWebhookOk')
          webhookStatusStyle = S.alertsStatusOk
        } else {
          webhookStatusText = t('alertsWebhookFail').replace('{error}', webhookResult.detail || '')
          webhookStatusStyle = S.alertsStatusFail
        }
      }
      const notifyStatusKey = notifyPermission === 'granted'
        ? 'notifyPermGranted'
        : notifyPermission === 'denied'
          ? 'notifyPermDenied'
          : notifyPermission === 'unsupported'
            ? 'notifyPermUnsupported'
            : 'notifyPermDefault'
      const digestToday = alertDayKey(new Date(now))
      const digestDone = yesterdayDoneCount(now, finishedRef.current)
      const digestWaiting = pendingIn(baseRows)
      const digestSent = digestDeliveredOn(digestToday)
      const digestHasChannel = notifyPermission === 'granted' ||
        (alertPrefs.webhookEnabled === true && webhookProviderOf(alertPrefs.webhookUrl) !== '')
      const digestStatus = alertPrefs.digest !== true
        ? ''
        : digestSent
          ? t('alertsDigestSent')
          : digestHasChannel
            ? t('alertsDigestPending')
            : t('alertsDigestNoChannel')
      const alertsMenuStyle = (() => {
        if (alertsOpen !== true) return S.alertsMenu
        const win = typeof window !== 'undefined' ? window : null
        const anchorNode = alertsRef.current
        let anchorEl = anchorNode
        if (anchorNode !== null && anchorNode !== undefined && typeof anchorNode.querySelector === 'function') {
          const button = anchorNode.querySelector('button')
          if (button !== null && button !== undefined) anchorEl = button
        }
        const anchorRect = anchorEl !== null && anchorEl !== undefined && typeof anchorEl.getBoundingClientRect === 'function'
          ? anchorEl.getBoundingClientRect()
          : null
        const pageNode = pageRef.current
        const pageRect = pageNode !== null && pageNode !== undefined && typeof pageNode.getBoundingClientRect === 'function'
          ? pageNode.getBoundingClientRect()
          : null
        const box = alertsMenuLayout(
          anchorRect,
          pageRect,
          win !== null ? win.innerWidth : undefined,
          win !== null ? win.innerHeight : undefined,
        )
        return {
          ...S.alertsMenu,
          left: `${box.left}px`,
          width: `${box.width}px`,
          top: box.top === null ? 'auto' : `${box.top}px`,
          bottom: box.bottom === null ? 'auto' : `${box.bottom}px`,
          maxHeight: `${box.maxHeight}px`,
        }
      })()

      const header = h('div', { style: S.head },
        h('h2', { style: S.title }, t('title')),
        h('span', { style: S.spacer }),
        h('div', { style: S.alertsWrap, ref: alertsRef },
          h('button', {
            style: { ...S.viewButton, ...(alertsOpen === true ? { borderColor: '#4150B8', color: '#4150B8' } : null) },
            title: t('alerts'),
            'aria-label': t('alerts'),
            'aria-expanded': alertsOpen === true ? 'true' : 'false',
            onClick: () => setAlertsOpen(open => open !== true),
          }, '🔔'),
          alertsOpen === true ? h(AlertsLayer, { menuRef: alertsMenuRef, label: t('alerts'), style: alertsMenuStyle },
          h('div', { style: S.alertsTitle }, t('alertsTitle')),
          h('div', { style: S.alertsTitle }, t('alertsPush')),
          h('div', { style: S.alertsInline },
            h('span', { style: S.alertsLabel }, t('alertsNotifyTitle')),
            h('span', { style: notifyPermission === 'granted' ? S.alertsStatusOk : S.alertsHint }, t(notifyStatusKey)),
          ),
          notifyPermission === 'granted' || notifyPermission === 'unsupported' ? null : h('div', { style: S.alertsActions },
            h('button', {
              style: { ...S.alertsButton, ...S.alertsButtonPrimary },
              onClick: enableNotifications,
            }, t(notifyPermission === 'denied' ? 'notifyRetry' : 'notifyEnable')),
          ),
          h('button', {
            style: S.alertsRow,
            onClick: () => saveAlertPrefs({ ...alertPrefs, focusNotify: alertPrefs.focusNotify !== true }),
          },
            h('span', { style: S.alertsMark }, alertPrefs.focusNotify === true ? '✓' : '—'),
            h('span', { style: alertPrefs.focusNotify === true ? null : S.alertsRowOff }, t('alertsFocusNotify')),
          ),
          h('div', { style: S.alertsHint }, t('alertsBadgeHint')),
          h('div', { style: S.alertsDivider }),
          h('div', { style: S.alertsTitle }, t('alertsWebhookTitle')),
          h('button', {
            style: S.alertsRow,
            onClick: toggleWebhookEnabled,
          },
            h('span', { style: S.alertsMark }, alertPrefs.webhookEnabled === true ? '✓' : '—'),
            h('span', { style: alertPrefs.webhookEnabled === true ? null : S.alertsRowOff }, t('alertsWebhookEnable')),
          ),
          h('input', {
            style: S.alertsInput,
            type: 'url',
            value: webhookDraft,
            placeholder: t('alertsWebhookPlaceholder'),
            'aria-label': t('alertsWebhookTitle'),
            onChange: event => {
              setWebhookDraft(event.target.value)
              if (webhookResult !== null) setWebhookResult(null)
            },
          }),
          webhookDraft.trim() === '' ? null : h('div', { style: S.alertsHint },
            webhookProvider === ''
              ? t('alertsWebhookUnrecognized')
              : t('alertsWebhookDetected').replace('{provider}', t(webhookProviderLabelKey(webhookProvider))),
          ),
          h('div', { style: S.alertsActions },
            h('button', {
              style: S.alertsButton,
              onClick: saveWebhookDraft,
            }, t('alertsWebhookSave')),
            h('button', {
              style: { ...S.alertsButton, ...S.alertsButtonPrimary },
              disabled: webhookTesting === true,
              onClick: testWebhook,
            }, t(webhookTesting === true ? 'alertsWebhookTesting' : 'alertsWebhookTest')),
          ),
          h('div', { style: S.alertsHint }, t('alertsWebhookAutoHint')),
          webhookStatusText === '' ? null : h('div', { style: webhookStatusStyle }, webhookStatusText),
          h('div', { style: S.alertsDivider }),
          h('div', { style: S.alertsTitle }, t('alertsDigestTitle')),
          h('button', {
            style: S.alertsRow,
            onClick: () => saveAlertPrefs({ ...alertPrefs, digest: alertPrefs.digest !== true }),
          },
            h('span', { style: S.alertsMark }, alertPrefs.digest === true ? '✓' : '—'),
            h('span', { style: alertPrefs.digest === true ? null : S.alertsRowOff }, t('alertsDigestToggle')),
          ),
          h('div', { style: S.alertsHint },
            t('alertsDigestPreview')
              .replace('{done}', String(digestDone))
              .replace('{waiting}', String(digestWaiting)),
          ),
          digestStatus === '' ? null : h('div', { style: S.alertsHint }, digestStatus),
          h('div', { style: S.alertsDivider }),
          h('div', { style: S.alertsTitle }, t('alertsSpendTitle')),
          h('div', { style: S.alertsHint }, `${t('spendTodayTitle')} · ${formatUsd(spendTotal)}`),
          guardBudgetNames.length === 0 ? h('div', { style: S.alertsHint }, t('spendSetBudgetHint')) : null,
          guardBudgetNames.map(name => {
            const used = spendByGroup[name] !== undefined ? spendByGroup[name].usd : 0
            return h('div', { key: `budget:${name}`, style: S.budgetRow },
              h('span', { style: S.budgetWorkspace, title: name }, name),
              h('span', { style: S.budgetUsed }, t('spendUsed').replace('{spent}', formatUsd(used))),
              h('input', {
                style: S.budgetInput,
                type: 'number',
                min: '0',
                step: '0.01',
                placeholder: t('budgetPlaceholder'),
                'aria-label': `${name} ${t('budgetPlaceholder')}`,
                value: budgetDrafts[name] !== undefined ? budgetDrafts[name] : '',
                onChange: event => {
                  const value = event.target.value
                  setBudgetDrafts(previous => ({ ...previous, [name]: value }))
                },
                onBlur: () => saveBudgetDraft(name),
                onKeyDown: event => {
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  saveBudgetDraft(name)
                  if (event.currentTarget !== null && typeof event.currentTarget.blur === 'function') event.currentTarget.blur()
                },
              }),
            )
          }),
          h('div', { style: S.alertsHint }, t('alertsBudgetHint')),
          h('div', { style: S.alertsTitle }, t('alertsBurnTitle')),
          h('div', { style: S.alertsSpendRow },
            h('span', { style: S.alertsLabel }, t('alertsBurnLabel')),
            h('input', {
              style: S.burnInput,
              type: 'number',
              min: '0',
              step: '10000',
              'aria-label': t('alertsBurnLabel'),
              value: String(burnTokensOf(alertPrefs)),
              onChange: event => setBurnTokens(event.target.value),
            }),
          ),
          h('div', { style: S.alertsHint }, t('alertsBurnHint')),
          h('div', { style: S.alertsDivider }),
          h('button', {
            style: S.alertsRow,
            onClick: () => {
              const next = doneSound !== true
              setDoneSound(next)
              storeNotifyFlag(DONE_NOTIFY_KEY, next)
            },
          },
            h('span', { style: S.alertsMark }, doneSound === true ? '✓' : '—'),
            h('span', { style: doneSound === true ? null : S.alertsRowOff }, t('alertsDone')),
          ),
          h('button', {
            style: S.alertsRow,
            onClick: () => {
              const next = approvalSound !== true
              setApprovalSound(next)
              storeNotifyFlag(APPROVAL_NOTIFY_KEY, next)
            },
          },
            h('span', { style: S.alertsMark }, approvalSound === true ? '✓' : '—'),
            h('span', { style: approvalSound === true ? null : S.alertsRowOff }, t('alertsApproval')),
          ),
          h('div', { style: S.alertsDivider }),
          h('div', { style: S.alertsTitle }, t('alertsStall')),
          h('div', { style: S.alertsChoices },
            STALL_CHOICES.map(minutes => h('button', {
              key: `stall:${minutes}`,
              style: { ...S.alertsChoice, ...(stallMin === minutes ? S.alertsChoiceOn : null) },
              onClick: () => {
                setStallMin(minutes)
                storeStallMinutes(minutes)
              },
            }, `${minutes}${t('alertsMinutes')}`)),
          ),
          h('div', { style: S.alertsDivider }),
          h('div', { style: S.alertsTitle }, t('alertsQuiet')),
          h('button', {
            style: S.alertsRow,
            onClick: () => saveAlertPrefs({ ...alertPrefs, dnd: alertPrefs.dnd !== true }),
          },
            h('span', { style: S.alertsMark }, alertPrefs.dnd === true ? '✓' : '—'),
            h('span', { style: alertPrefs.dnd === true ? null : S.alertsRowOff }, t('alertsDnd')),
          ),
          h('div', { style: S.alertsTitle }, t('alertsMutedWorkspaces')),
          alertWorkspaces.length === 0
            ? h('div', { style: S.alertsRowOff }, t('alertsNoWorkspace'))
            : h('div', { style: S.alertsChoices },
              alertWorkspaces.map(name => h('button', {
                key: `mute:${name}`,
                style: { ...S.alertsChoice, ...(alertPrefs.muted[name] === true ? S.alertsChoiceOn : null) },
                onClick: () => {
                  const muted = { ...alertPrefs.muted }
                  if (muted[name] === true) delete muted[name]
                  else muted[name] = true
                  saveAlertPrefs({ ...alertPrefs, muted })
                },
              }, name)),
            ),
          h('div', { style: S.alertsTitle }, t('alertsPrioTitle')),
          h('div', { style: S.alertsChoices },
            ALERT_PRIORITY_CHOICES.map(choice => h('button', {
              key: `alertprio:${choice.value}`,
              style: { ...S.alertsChoice, ...(alertPrefs.maxPriority === choice.value ? S.alertsChoiceOn : null) },
              onClick: () => saveAlertPrefs({ ...alertPrefs, maxPriority: choice.value }),
            }, t(choice.labelKey))),
          ),
        ) : null,
        ),
        h('button', {
          style: S.viewButton,
          title: t('kanbanReset'),
          onClick: () => {
            setKanban({})
            saveKanban({})
            setCollapsedMap({})
            saveCollapsed({})
          },
        }, '↺'),
        h('div', { style: S.zoomGroup },
          h('button', {
            style: S.zoomButton,
            title: t('zoomOut'),
            onClick: () => applyZoom(zoom - ZOOM_STEP),
          }, '−'),
          h('button', {
            style: { ...S.zoomButton, width: 'auto', minWidth: '38px', padding: '0 4px' },
            title: t('zoomReset'),
            onClick: () => applyZoom(1),
          }, `${Math.round(zoom * 100)}%`),
          h('button', {
            style: S.zoomButton,
            title: t('zoomIn'),
            onClick: () => applyZoom(zoom + ZOOM_STEP),
          }, '+'),
        ),
        h('input', {
          style: S.input,
          value: query,
          placeholder: t('searchPlaceholder'),
          ref: searchRef,
          onChange: event => setQuery(event.target.value),
        }),
      )

      // One fused board: the CFS-scheduled queue is grouped into the kanban
      // columns (todo / doing / needs-you / done). A session's group defaults
      // to its real state; dragging writes a local override that wins until
      // the columns are reset. Rows stay fully functional (priority picker,
      // open, summary, inline approvals).
      const manualColumn = row => {
        const entry = kanban[row.id]
        if (entry === undefined) return undefined
        if (Date.now() - entry.at > KANBAN_OVERRIDE_TTL_MS) return undefined
        return entry.column
      }
      const columnOf = row => {
        const manual = manualColumn(row)
        if (manual !== undefined) return manual
        if (row.status !== undefined && pendingKind(row.status) !== undefined) return 'review'
        if (row.running === true) return 'doing'
        if (rowIsDone(row)) return 'done'
        return undefined
      }
      const startDrag = (event, id) => {
        dragRef.current = id
        setDragActive(true)
        try {
          event.dataTransfer.setData('text/plain', id)
          event.dataTransfer.effectAllowed = 'move'
        } catch {}
      }
      const moveTo = (id, columnId) => {
        setKanban(previous => {
          const next = { ...previous, [id]: { column: columnId, at: Date.now() } }
          saveKanban(next)
          return next
        })
      }
      const dropOn = (event, columnId) => {
        event.preventDefault()
        let id = dragRef.current
        if (id === null || id === undefined) {
          try { id = event.dataTransfer.getData('text/plain') } catch { id = null }
        }
        dragRef.current = null
        setDragActive(false)
        setDropTarget(current => (current === columnId ? null : current))
        if (id === null || id === undefined || id === '') return
        lastDropRef.current = Date.now()
        moveTo(id, columnId)
      }
      const endDrag = () => {
        dragRef.current = null
        setDragActive(false)
        setDropTarget(null)
      }
      const toggleCollapse = columnId => setCollapsedMap(previous => {
        const next = { ...previous, [columnId]: previous[columnId] !== true }
        saveCollapsed(next)
        return next
      })
      // Workspace chips: leaf-directory groups with their queue sizes.
      const workspaceOptions = useMemo(() => {
        const counts = new Map()
        for (const row of baseRows) {
          const group = cwdGroup(row.cwd)
          counts.set(group, (counts.get(group) || 0) + 1)
        }
        return [...counts.entries()]
          .sort((left, right) => right[1] - left[1])
          .slice(0, 10)
      }, [baseRows])
      const snoozedCount = Object.keys(snooze).length
      const approveTargets = useMemo(() => {
        const list = []
        for (const id of sessions.ids) {
          const status = statuses !== undefined && typeof statuses.get === 'function' ? statuses.get(id) : undefined
          if (status === undefined || pendingKind(status) !== 'approval') continue
          const approval = status.pendingInteraction
          if (!isReadOnlyTool(approval.toolName)) continue
          list.push(approval)
        }
        return list
      }, [sessions, statuses])
      useEffect(() => {
        if (approveTargets.length === 0 && armed !== false) setArmed(false)
      }, [approveTargets.length, armed])
      const chooseWorkspace = next => {
        setWorkspace(next)
        storeWorkspace(next)
        setArmed(false)
      }
      const snoozeRow = id => {
        setSnooze(previous => {
          const next = { ...previous, [id]: Date.now() + SNOOZE_MS }
          storeSnooze(next)
          return next
        })
      }
      const clearSnooze = () => {
        setSnooze({})
        storeSnooze({})
      }
      const batchApprove = () => {
        if (armed !== true) {
          setArmed(true)
          return
        }
        for (const approval of approveTargets) {
          try {
            approval.answer('allowed-once')
          } catch {
            /* already answered elsewhere */
          }
        }
        setArmed(false)
      }
      const copyQueue = () => {
        const lines = [`# ${t('exportTitle')} (${matching.length})`, '']
        const prioKeys = ['prioHighest', 'prioHigh', 'prioMid', 'prioLow', 'prioLowest']
        for (const row of matching) {
          const priority = Math.min(5, Math.max(1, row.priority))
          const status = statusLabel(t, row.status, row.finished).text
          const summary = row.extras !== undefined && typeof row.extras.summary === 'string' ? row.extras.summary : ''
          lines.push(`- ${status} · ${row.title} · ${shortPath(row.cwd) || ''} · ${t(prioKeys[priority - 1])} · ${compactAge(row.updatedAt)}`)
          if (summary !== '') lines.push(`  ${summary}`)
        }
        const text = lines.join('\n')
        const done = () => {
          setCopied(true)
          if (copiedTimer.current !== 0) clearTimeout(copiedTimer.current)
          copiedTimer.current = setTimeout(() => { setCopied(false); copiedTimer.current = 0 }, 1500)
        }
        const fallback = () => {
          try { window.prompt(t('exportTitle'), text) } catch { /* no prompt */ }
        }
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(text).then(done).catch(fallback)
            return
          }
        } catch { /* clipboard unavailable */ }
        fallback()
      }
      const pickedIds = Object.keys(picked).filter(id => picked[id] === true)
      const togglePick = id => setPicked(previous => ({ ...previous, [id]: previous[id] !== true }))
      const exitSelect = () => { setSelecting(false); setPicked({}) }
      const batchSnooze = () => {
        for (const id of pickedIds) snoozeRow(id)
        setPicked({})
      }
      const batchPriority = nice => {
        for (const id of pickedIds) sched.set(id, nice)
        setPicked({})
      }
      const bar = h('div', { style: S.bar },
        h('button', {
          style: { ...S.chip, ...(workspace === '' ? S.chipActive : null) },
          onClick: () => chooseWorkspace(''),
        }, `${t('workspaceAll')} ${baseRows.length}`),
        workspaceOptions.map(([group, count]) => h('button', {
          key: `ws:${group}`,
          style: { ...S.chip, ...(workspace === group ? S.chipActive : null) },
          title: group,
          onClick: () => chooseWorkspace(group),
        }, `${group === '' ? '?' : group} ${count}`)),
        snoozedCount > 0
          ? h('button', {
            style: S.chip,
            title: t('snoozeRestore'),
            onClick: clearSnooze,
          }, `⏸ ${t('snoozeRestore')} (${snoozedCount})`)
          : null,
        selecting
          ? h('span', { style: { ...S.chip, borderColor: TONE.info, color: TONE.info } }, `${t('select')} ${pickedIds.length}`)
          : null,
        selecting && pickedIds.length > 0
          ? h('button', { style: S.chip, title: t('batchSnooze'), onClick: batchSnooze }, `⏸ ${t('batchSnooze')}`)
          : null,
        selecting && pickedIds.length > 0
          ? [
            h('span', { key: 'prio', style: S.meta }, t('batchPrio')),
            [1, 3, 4].map(level => h('button', {
              key: `lvl${level}`,
              style: { ...S.chip, padding: '1px 7px' },
              onClick: () => batchPriority(level),
            }, t(level === 1 ? 'prioHighest' : level === 3 ? 'prioMid' : 'prioLow'))),
          ]
          : null,
        h('button', {
          style: S.chip,
          title: t('selectHint'),
          onClick: () => (selecting ? exitSelect() : setSelecting(true)),
        }, selecting ? `✓ ${t('batchCancel')}` : `☐ ${t('select')}`),
        finishedCount > 0
          ? h('button', {
            style: S.chip,
            title: t(showDone ? 'doneHide' : 'doneHidden'),
            'data-done-toggle': '1',
            onClick: toggleShowDone,
          }, `${showDone ? '◨' : '◻'} ${t(showDone ? 'doneHide' : 'doneHidden')} (${finishedCount})`)
          : null,
        finishedCount > 0
          ? h('button', { style: S.chip, title: t('doneClearHint'), onClick: clearFinished }, `⌫ ${t('doneClear')}`)
          : null,
        h('button', {
          style: { ...S.chip, ...(copied ? { borderColor: '#1D7A3C', color: '#1D7A3C' } : null) },
          title: t('exportQueue'),
          onClick: copyQueue,
        }, copied ? `✓ ${t('exportCopied')}` : `⤓ ${t('exportQueue')}`),
        approveTargets.length > 0
          ? h('button', {
            style: {
              ...S.chip,
              borderColor: TONE.info,
              color: TONE.info,
              fontWeight: 600,
              ...(armed === true ? { background: TONE.info, color: '#fff' } : null),
            },
            title: t('batchTitle'),
            onClick: batchApprove,
          }, armed === true ? `${t('batchConfirm')} (${approveTargets.length})` : `${t('batchReadOnly')} (${approveTargets.length})`)
          : null,
      )
      const guardBar = spend !== null
        ? h('div', { style: S.guardBar },
          h('span', { style: S.guardTitle }, t('spendTodayTitle')),
          h('span', { style: S.guardTotal, title: t('costTitle') }, formatUsd(spendTotal)),
          guardBudgetNames.map(name => {
            const amount = budgetFor(name)
            const used = spendByGroup[name] !== undefined ? spendByGroup[name].usd : 0
            if (amount <= 0 && used <= 0) return null
            const over = amount > 0 && used >= amount
            return h('span', {
              key: `guard:${name}`,
              style: { ...S.guardChip, ...(over ? S.guardChipOver : null) },
              title: `${name} · ${formatUsd(used)} / ${formatUsd(amount)}`,
            }, `${name} ${formatUsd(used)}${amount > 0 ? ` / ${formatUsd(amount)}` : ''}`)
          }),
          guardBudgetNames.every(name => budgetFor(name) <= 0)
            ? h('span', { style: S.guardHint }, t('spendSetBudgetHint'))
            : null,
          spendUnpriced > 0
            ? h('span', { style: S.guardHint, title: t('costUnpricedTitle') }, t('spendUnpricedHint').replace('{n}', String(spendUnpriced)))
            : null,
        )
        : null
      const rankById = new Map(matching.map((row, index) => [row.id, index + 1]))
      const groups = KANBAN_COLUMNS.map(column => ({
        column,
        items: matching.filter(row => columnOf(row) === column.id),
      }))
      const visibleIds = groups.reduce((all, group) => all.concat(group.items.map(row => row.id)), [])
      selectedRef.current = selectedId
      visibleRef.current = visibleIds
      useEffect(() => {
        if (selectedId !== '' && visibleIds.indexOf(selectedId) === -1) setSelectedId('')
      }, [selectedId, visibleIds.join('|')])
      useEffect(() => {
        const inField = target => {
          if (target === null || target === undefined || typeof target !== 'object') return false
          const tag = typeof target.tagName === 'string' ? target.tagName.toLowerCase() : ''
          return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable === true
        }
        const handler = event => {
          if (event.metaKey === true || event.ctrlKey === true || event.altKey === true) return
          const ids = visibleRef.current
          if (event.key === '/' && inField(event.target) !== true) {
            event.preventDefault()
            const node = searchRef.current
            if (node !== null && typeof node.focus === 'function') {
              node.focus()
              if (typeof node.select === 'function') node.select()
            }
            return
          }
          if (inField(event.target) === true) {
            if (event.key === 'Escape') setSelectedId('')
            return
          }
          if (event.key === 'j' || event.key === 'k') {
            event.preventDefault()
            if (ids.length === 0) return
            const at = ids.indexOf(selectedRef.current)
            const next = event.key === 'j'
              ? (at < 0 ? 0 : Math.min(ids.length - 1, at + 1))
              : (at < 0 ? ids.length - 1 : Math.max(0, at - 1))
            setSelectedId(ids[next])
            return
          }
          if (event.key === 'Enter') {
            const at = ids.indexOf(selectedRef.current)
            if (at < 0) return
            event.preventDefault()
            openRow(ids[at])
            return
          }
          if (event.key === 'Escape') setSelectedId('')
        }
        window.addEventListener('keydown', handler)
        return () => window.removeEventListener('keydown', handler)
      }, [])
      const patchQueue = next => {
        queueRef.current = next
        setQueue(next)
        writeQueue(next)
      }
      const patchQueueItem = (id, changes) => patchQueue(queueRef.current.map(item => (item.id === id ? { ...item, ...changes } : item)))
      const queueAdd = () => {
        const prompt = queueText.trim()
        if (prompt === '') return
        const targetCwd = queueCwd.trim() !== '' ? queueCwd.trim() : activeWorkspacePath
        patchQueue([...queueRef.current, makeQueueItem(prompt, queueTarget, queueTarget === '' ? targetCwd : '', parseChainSteps(queueThenText))].slice(0, MAX_QUEUE_ITEMS))
        setQueueText('')
        setQueueThenText('')
      }
      const queueToggleActive = () => {
        const next = queueActive !== true
        setQueueActive(next)
        storeQueueActive(next)
        if (next === true) setQueueTick(n => n + 1)
      }
      const queueRemoveItem = id => patchQueue(queueRef.current.filter(item => item.id !== id))
      const queueClearFinished = () => patchQueue(queueRef.current.filter(item => item.status !== 'done'))
      const advanceQueueAfterRun = activeItem => {
        const followUps = Array.isArray(activeItem.followUps) ? activeItem.followUps : []
        if (followUps.length === 0) {
          patchQueueItem(activeItem.id, { status: 'done', endedAt: Date.now() })
          return
        }
        if (queueBusyRef.current === true) return
        const nextPrompt = followUps[0]
        const rest = followUps.slice(1)
        const nextStep = (typeof activeItem.step === 'number' && activeItem.step >= 0 ? activeItem.step : 0) + 1
        // Move the cursor before sending, so a failed send is retried with the
        // next step rather than re-running the step that already finished.
        patchQueueItem(activeItem.id, { prompt: nextPrompt, followUps: rest, step: nextStep })
        queueBusyRef.current = true
        ;(async () => {
          try {
            const response = await fetch(QUEUE_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ prompt: nextPrompt, sessionId: activeItem.sessionId }),
            })
            const data = await response.json().catch(() => ({}))
            if (response.ok !== true) {
              throw new Error(typeof data.error === 'string' && data.error !== '' ? data.error : `HTTP ${response.status}`)
            }
            patchQueueItem(activeItem.id, { status: 'running', startedAt: Date.now(), seenRunning: false, error: '' })
          } catch (error) {
            patchQueueItem(activeItem.id, { status: 'failed', error: queueFailureMessage(error, t), endedAt: Date.now() })
          } finally {
            queueBusyRef.current = false
            setQueueTick(n => n + 1)
          }
        })()
      }

      // Tick once a second only while the queue is running, so the driver can
      // notice a prompt that finished or a session that started waiting.
      useEffect(() => {
        if (queueActive !== true) return undefined
        const timer = setInterval(() => setQueueTick(n => n + 1), 1000)
        return () => clearInterval(timer)
      }, [queueActive])

      useEffect(() => {
        if (queueActive !== true) return undefined
        const items = queueRef.current
        const activeItem = items.find(item => item.status === 'running' || item.status === 'waiting')
        if (activeItem === undefined) {
          if (queueBusyRef.current === true) return undefined
          const nextItem = nextQueueItem(items)
          if (nextItem === undefined) return undefined
          queueBusyRef.current = true
          const payload = nextItem.sessionId !== ''
            ? { prompt: nextItem.prompt, sessionId: nextItem.sessionId }
            : { prompt: nextItem.prompt, cwd: typeof nextItem.cwd === 'string' && nextItem.cwd !== '' ? nextItem.cwd : queueDefaultCwdRef.current }
          ;(async () => {
            try {
              const response = await fetch(QUEUE_ROUTE, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload),
              })
              const data = await response.json().catch(() => ({}))
              if (response.ok !== true || typeof data.sessionId !== 'string' || data.sessionId === '') {
                throw new Error(typeof data.error === 'string' && data.error !== '' ? data.error : `HTTP ${response.status}`)
              }
              patchQueueItem(nextItem.id, { status: 'running', sessionId: data.sessionId, startedAt: Date.now(), seenRunning: false, error: '' })
            } catch (error) {
              patchQueueItem(nextItem.id, { status: 'failed', error: queueFailureMessage(error, t), endedAt: Date.now() })
            } finally {
              queueBusyRef.current = false
              setQueueTick(n => n + 1)
            }
          })()
          return undefined
        }
        const sid = activeItem.sessionId
        const st = sid !== '' && statuses !== undefined && typeof statuses.get === 'function' ? statuses.get(sid) : undefined
        const pending = st !== undefined && st.pendingInteraction !== undefined
        if (activeItem.status === 'running') {
          if (st === undefined) {
            if (Date.now() - (activeItem.startedAt || 0) > 45000) patchQueueItem(activeItem.id, { status: 'failed', error: t('queueFailed'), endedAt: Date.now() })
            return undefined
          }
          if (pending === true) {
            patchQueueItem(activeItem.id, { status: 'waiting' })
            return undefined
          }
          if (st.running === true) {
            if (activeItem.seenRunning !== true) patchQueueItem(activeItem.id, { seenRunning: true })
            return undefined
          }
          if (activeItem.seenRunning === true || Date.now() - (activeItem.startedAt || 0) > 6000) advanceQueueAfterRun(activeItem)
          return undefined
        }
        if (activeItem.status === 'waiting') {
          if (pending === true) return undefined
          if (st !== undefined && st.running === true) {
            patchQueueItem(activeItem.id, { status: 'running', seenRunning: true })
            return undefined
          }
          if (st !== undefined) advanceQueueAfterRun(activeItem)
        }
        return undefined
      }, [queue, queueActive, statuses, sessions, queueTick])

      const contentTerms = searchText !== '' ? parseQuery(searchText).terms : []
      const hitRowById = new Map(baseRows.map(row => [row.id, row]))
      const contentBlock = searchText.length >= 2
        ? h('div', { style: S.searchResults },
          h('div', { style: S.searchHead },
            h('span', null, contentHits !== null ? `${t('contentHits')} ${contentHits.results.length}` : t('contentSearching')),
            contentSearching === true && contentHits !== null ? h('span', { style: S.hitMeta }, t('contentSearching')) : null,
            contentHits !== null && contentHits.failed === true ? h('span', { style: S.error }, t('contentSearchFailed')) : null,
          ),
          contentHits !== null && contentHits.results.length === 0 && contentHits.failed !== true && contentSearching !== true
            ? h('div', { style: S.empty }, t('contentSearchNone'))
            : null,
          (contentHits !== null ? contentHits.results : []).map(hit => {
            const row = hitRowById.get(hit.id)
            if (row === undefined) return null
            return h('div', {
              key: `hit:${hit.id}`,
              style: S.hit,
              role: 'button',
              tabIndex: 0,
              onClick: () => openRow(hit.id),
              onKeyDown: event => { if (event.key === 'Enter') openRow(hit.id) },
            },
              h('div', { style: S.hitHead },
                h('span', { style: S.hitTitle }, row.title),
                h('span', { style: S.hitMeta }, `${shortPath(row.cwd) || ''} · ${hit.total}`),
              ),
              hit.hits.map((entry, index) => h('div', { key: `hit:${hit.id}:${index}`, style: S.hitSnippet },
                h('span', { style: S.hitRole }, entry.role === 'user' ? t('contentSearchRoleUser') : t('contentSearchRoleAssistant')),
                highlightNodes(entry.snippet, contentTerms),
              )),
            )
          }),
        )
        : null
      const shown = groups.reduce((sum, group) => sum + group.items.length, 0)
      const listSection = shown === 0
        ? h('div', { style: S.empty }, sessions !== undefined && sessions.phase === 'ready' ? t('queueEmpty') : t('loading'))
        : h('div', { style: S.groups },
          groups.map(({ column, items }) => h('section', {
            key: column.id,
            style: { ...S.group, ...(dragActive === true ? S.groupReveal : null), ...(dragActive === true && dropTarget === column.id ? S.groupOver : null) },
            onDragOver: event => {
              event.preventDefault()
              setDropTarget(current => (current === column.id ? current : column.id))
            },
            onDragLeave: () => setDropTarget(current => (current === column.id ? null : current)),
            onDrop: event => dropOn(event, column.id),
          },
            h('div', {
              style: S.groupHead,
              onClick: () => toggleCollapse(column.id),
              title: t('groupToggleHint'),
            },
              h('span', { style: S.groupChevron }, collapsedMap[column.id] === true ? '▸' : '▾'),
              h('span', { style: S.groupTitle }, t(column.labelKey)),
              h('span', { style: S.count }, String(items.length)),
              collapsedMap[column.id] === true && pendingIn(items) > 0
                ? h('span', { style: S.groupAlert, title: t('statusQuestionTitle') }, `⚠ ${pendingIn(items)}`)
                : null,
            ),
            collapsedMap[column.id] === true ? null : h('div', { style: S.groupBody },
              items.length === 0 ? h('div', { style: S.groupEmpty }, t('columnEmpty')) : null,
              items.map(row => {
                const pending = row.status !== undefined ? row.status.pendingInteraction : undefined
                const kind = pending !== undefined ? pendingKind(row.status) : undefined
                const entry = kind === 'approval'
                  ? h(ApprovalEntry, { key: `${row.id}:approval`, row, approval: pending, t })
                  : kind === 'question'
                    ? h(QuestionEntry, { key: `${row.id}:question`, row, pending, t, onOpen: () => openRow(row.id) })
                    : null
                const hint = pending !== undefined && kind !== 'approval' && kind !== 'question'
                  ? h('button', {
                    key: `${row.id}:hint`,
                    style: S.pendingHint,
                    onClick: () => openRow(row.id),
                  }, t('openToHandle'))
                  : null
                return h(React.Fragment, { key: row.id },
                  h(SessionRow, {
                    row,
                    rank: rankById.get(row.id) || 0,
                    current: row.id === sessionId,
                    selected: row.id === selectedId,
                    sched,
                    t,
                    query,
                    expanded: expanded[row.id] === true,
                    onToggle: toggle,
                    onOpen: openRow,
                    onSnooze: snoozeRow,
                    narrow,
                    draggable: true,
                    onDragStart: startDrag,
                    onDragEnd: endDrag,
                    manual: manualColumn(row),
                    now,
                    burnTokens: burnTokensOf(alertPrefs),
                    overBudget: overBudgetGroup(cwdGroup(row.cwd)),
                    column: column.id,
                    onMove: moveTo,
                    checkable: selecting,
                    checked: picked[row.id] === true,
                    onCheck: () => togglePick(row.id),
                  }),
                  hint,
                  entry,
                )
              }),
            ),
          )),
        )

      const feedback = feedbackCompose(t)
      const feedbackInDesktop = feedbackDesktopApp()
      const onFeedbackClick = (event) => {
        if (!feedbackInDesktop) return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        if (feedbackBusyRef.current) return
        feedbackBusyRef.current = true
        setFeedbackState('opening')
        setFeedbackCopied('')
        const request = typeof fetch === 'function'
          ? fetch(OPEN_EMAIL_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ subject: feedback.subject, body: feedback.body }),
            })
          : Promise.reject(new Error('fetch unavailable'))
        Promise.resolve(request)
          .then(async response => {
            let data = null
            try { data = await response.json() } catch {}
            if (!response.ok || data === null || data.ok !== true) {
              throw new Error(data && data.error ? data.error : `HTTP ${response.status}`)
            }
            setFeedbackState('opened')
          })
          .catch(() => {
            setFeedbackState('failed')
          })
          .finally(() => {
            feedbackBusyRef.current = false
          })
      }
      const copyFeedbackPart = (part) => {
        const value = part === 'email' ? FEEDBACK_EMAIL : feedback.body
        Promise.resolve(copyFeedbackText(value))
          .then(copied => { setFeedbackCopied(copied === true ? part : 'failed') })
          .catch(() => { setFeedbackCopied('failed') })
      }
      const feedbackStatus = feedbackState === 'opening'
        ? h('div', { style: S.feedbackNote, role: 'status', 'data-feedback-status': 'opening' }, t('feedbackOpening'))
        : feedbackState === 'opened'
          ? h('div', { style: S.feedbackNote, role: 'status', 'data-feedback-status': 'opened' }, t('feedbackOpened'))
          : feedbackState === 'failed'
            ? h('div', { style: S.feedbackFallback, role: 'alert', 'data-feedback-fallback': 'true' },
                h('div', null, t('feedbackOpenFailed')),
                h('div', { style: S.feedbackFallbackActions },
                  h('button', {
                    type: 'button',
                    style: S.feedbackFallbackBtn,
                    'data-feedback-copy': 'email',
                    onClick: () => copyFeedbackPart('email'),
                  }, feedbackCopied === 'email' ? t('feedbackCopiedEmail') : t('feedbackCopyEmail')),
                  h('button', {
                    type: 'button',
                    style: S.feedbackFallbackBtn,
                    'data-feedback-copy': 'template',
                    onClick: () => copyFeedbackPart('template'),
                  }, feedbackCopied === 'template' ? t('feedbackCopiedTemplate') : t('feedbackCopyTemplate')),
                  h('span', { style: S.feedbackFallbackEmail }, FEEDBACK_EMAIL),
                ),
                feedbackCopied === 'failed'
                  ? h('div', { style: S.feedbackNote, role: 'status' }, t('feedbackCopyFailed'))
                  : null,
              )
            : null
      const feedbackCtaStyle = feedbackState === 'opening'
        ? { ...S.feedbackCta, opacity: 0.72, cursor: 'progress' }
        : S.feedbackCta
      const bugUrl = `${ISSUE_BASE}?template=bug_report.yml&version=${encodeURIComponent(RADAR_VERSION)}`
      const ideaUrl = `${ISSUE_BASE}?template=feature_request.yml&version=${encodeURIComponent(RADAR_VERSION)}`
      const footer = h('div', { style: S.footer },
        h('div', { style: S.schedHint }, `${t('schedHint')} · ${t('keysHint')}`),
        h('div', { style: S.footerMeta },
          h('span', null, `v${RADAR_VERSION}`),
          h('span', null, '·'),
          h('a', {
            href: feedback.href,
            style: feedbackCtaStyle,
            title: t('feedbackMailHint'),
            'data-feedback-cta': 'true',
            'aria-busy': feedbackState === 'opening' ? 'true' : undefined,
            onClick: feedbackInDesktop ? onFeedbackClick : undefined,
          }, t('feedbackCta')),
          h('span', null, '·'),
          h('a', { href: bugUrl, target: '_blank', rel: 'noopener noreferrer', style: S.feedbackLink }, t('feedbackGithubBug')),
          h('span', null, '·'),
          h('a', { href: ideaUrl, target: '_blank', rel: 'noopener noreferrer', style: S.feedbackLink }, t('feedbackGithubIdea')),
        ),
        feedbackStatus,
        persisted.phase === 'unavailable'
          ? h('div', { style: S.error }, t('routeUnavailable'))
          : persisted.phase === 'error'
            ? h('div', { style: S.error }, `${t('routeError')}: ${persisted.error || ''}`)
            : null,
      )

      const queueSection = h(QueuePanel, {
        t,
        queue,
        active: queueActive,
        open: queueOpen,
        setOpen: setQueueOpen,
        text: queueText,
        setText: setQueueText,
        target: queueTarget,
        setTarget: setQueueTarget,
        cwd: queueCwd,
        setCwd: setQueueCwd,
        defaultCwd: activeWorkspacePath,
        thenText: queueThenText,
        setThenText: setQueueThenText,
        thenOpen: queueThenOpen,
        setThenOpen: setQueueThenOpen,
        onAdd: queueAdd,
        onToggleActive: queueToggleActive,
        onPatch: patchQueueItem,
        onRemove: queueRemoveItem,
        onClear: queueClearFinished,
        sessions,
        openRow,
      })
      const commandSection = h(CommandPanel, {
        t,
        teams: command.teams,
        lineage: command.lineage,
        sessions,
        statuses,
        open: commandOpen,
        setOpen: (value) => {
          const next = typeof value === 'function' ? value(commandOpen) : value
          setCommandOpen(next)
          storeCommandOpen(next)
        },
        reload: command.reload,
        teamsError: command.teamsError,
        lineageError: command.lineageError,
        updatedAt: command.updatedAt,
        activeSessionId: sessionId,
        archivedSessionIds,
        openRow,
      })
      const askSection = h(AskPanel, { t, openRow })

      return h('div', {
        style: S.page,
        ref: pageRef,
      }, header, bar, guardBar, h('div', { style: S.scroll, ref: scrollRef },
        h('div', { style: zoom === 1 ? null : { zoom } }, askSection, commandSection, queueSection, contentBlock, listSection)), footer)
    }

    /* ---------------------------------------------------------------- */
    /* Email feedback: one click opens the mail client with a template.  */
    /* The user picks Bug or Feature idea inside the email itself.       */
    /* ---------------------------------------------------------------- */

    function feedbackMailto(subject, body, email) {
      const to = typeof email === 'string' && email !== '' ? email : FEEDBACK_EMAIL
      const normalized = String(body === undefined || body === null ? '' : body).replace(/\r?\n/g, '\r\n')
      return `mailto:${to}?subject=${encodeURIComponent(String(subject === undefined || subject === null ? '' : subject))}&body=${encodeURIComponent(normalized)}`
    }

    function feedbackSubject(t, version) {
      return String(t('feedbackSubject')).replace('{version}', String(version === undefined ? RADAR_VERSION : version))
    }

    function readFeedbackEnvironment() {
      const nav = typeof navigator !== 'undefined' && navigator !== null ? navigator : null
      const win = typeof window !== 'undefined' && window !== null ? window : null
      let dshVersion = ''
      try {
        const boot = win !== null ? win.__DSH_BOOT__ : undefined
        if (boot !== null && boot !== undefined && typeof boot === 'object') {
          const candidates = [boot.version, boot.dshVersion, boot.appVersion, boot.meta && boot.meta.version]
          for (const candidate of candidates) {
            if (typeof candidate === 'string' && candidate !== '') {
              dshVersion = candidate
              break
            }
          }
        }
      } catch {
        /* boot info is best-effort only */
      }
      let platform = ''
      try {
        if (nav !== null && typeof nav.userAgent === 'string') platform = nav.userAgent
        if (nav !== null && typeof nav.platform === 'string' && nav.platform !== '' && platform.indexOf(nav.platform) === -1) {
          platform = platform === '' ? nav.platform : `${platform} (${nav.platform})`
        }
      } catch {
        /* navigator can be restricted in embedded views */
      }
      let viewport = ''
      try {
        if (win !== null && typeof win.innerWidth === 'number' && typeof win.innerHeight === 'number') {
          viewport = `${win.innerWidth}\u00d7${win.innerHeight}`
        }
      } catch {
        /* viewport is optional */
      }
      let language = ''
      try {
        language = nav !== null && typeof nav.language === 'string' ? nav.language : ''
      } catch {
        /* language is optional */
      }
      return { dshVersion, language, platform, viewport }
    }

    function feedbackDiagnosticsText(t, env) {
      const info = env !== undefined && env !== null ? env : readFeedbackEnvironment()
      const lines = [`${t('feedbackDiagPlugin')}: v${RADAR_VERSION}`]
      if (info.dshVersion !== undefined && String(info.dshVersion) !== '') lines.push(`${t('feedbackDiagDsh')}: ${info.dshVersion}`)
      if (info.language !== undefined && String(info.language) !== '') lines.push(`${t('feedbackDiagLocale')}: ${info.language}`)
      if (info.platform !== undefined && String(info.platform) !== '') lines.push(`${t('feedbackDiagPlatform')}: ${info.platform}`)
      if (info.viewport !== undefined && String(info.viewport) !== '') lines.push(`${t('feedbackDiagViewport')}: ${info.viewport}`)
      return lines.join('\n')
    }

    function buildFeedbackBody(input) {
      const source = input !== undefined && input !== null ? input : {}
      const t = source.t
      const env = source.env !== undefined ? source.env : readFeedbackEnvironment()
      const diagnostics = source.diagnostics !== undefined ? String(source.diagnostics) : feedbackDiagnosticsText(t, env)
      const lines = [
        t('feedbackTypePrompt'),
        `[ ] ${t('feedbackKindBug')}`,
        `[ ] ${t('feedbackKindIdea')}`,
        '',
        `${t('feedbackDescriptionLabel')}:`,
        t('feedbackDescriptionHint'),
        '',
        `${t('feedbackStepsLabel')}:`,
        '1. ',
        '2. ',
        '3. ',
        '',
        `${t('feedbackExpectedLabel')}:`,
        '',
        `${t('feedbackContactLabel')}:`,
        '',
        `--- ${t('feedbackDiagnostics')} ---`,
      ]
      if (diagnostics !== '') lines.push(diagnostics)
      return lines.join('\n')
    }

    function feedbackCompose(t, env) {
      const info = env !== undefined ? env : readFeedbackEnvironment()
      const subject = feedbackSubject(t)
      const body = buildFeedbackBody({ t, env: info })
      return { subject, body, href: feedbackMailto(subject, body, FEEDBACK_EMAIL), env: info }
    }

    /** DSH Desktop exposes dshDesktop (fully on dsh-app://app, at least protocolVersion elsewhere). */
    function feedbackDesktopApp() {
      try {
        if (typeof window !== 'undefined' && window !== null && window.dshDesktop !== undefined && window.dshDesktop !== null) return true
        if (typeof window !== 'undefined' && window !== null && window.location && window.location.protocol === 'dsh-app:') return true
      } catch {
        /* detection is best-effort */
      }
      return false
    }

    /** Copy text with the same Clipboard API + execCommand fallback as the web UI. */
    async function copyFeedbackText(text) {
      const value = String(text)
      try {
        if (typeof navigator !== 'undefined' && navigator !== null && navigator.clipboard
          && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(value)
          return true
        }
      } catch {
        /* fall through to execCommand */
      }
      try {
        if (typeof document === 'undefined' || document === null) return false
        const area = document.createElement('textarea')
        area.value = value
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const copied = typeof document.execCommand === 'function' && document.execCommand('copy') === true
        area.remove()
        return copied
      } catch {
        return false
      }
    }

    const QUEUE_STATUS_COLOR = { running: '#4150B8', waiting: '#A9540E', done: '#1D7A3C', failed: '#B73535' }

    function QueuePanel(props) {
      const { t, queue, active, open, setOpen, text, setText, target, setTarget, cwd, setCwd, defaultCwd, thenText, setThenText, thenOpen, setThenOpen, onAdd, onToggleActive, onPatch, onRemove, onClear, sessions, openRow } = props
      const sorted = sortQueueItems(queue)
      const thenCount = parseChainSteps(thenText).length
      const finishedCount = sorted.filter(item => item.status === 'done').length
      const activeItem = sorted.find(item => item.status === 'running' || item.status === 'waiting')
      const queuedCount = sorted.filter(item => item.status === 'queued').length
      const badge = activeItem !== undefined
        ? `${t('queueRunning')}${queuedCount > 0 ? ` +${queuedCount}` : ''}`
        : queuedCount > 0 ? `${t('queueQueued')} ${queuedCount}` : ''
      const ids = sessions !== undefined && Array.isArray(sessions.ids) ? sessions.ids : []
      const statusLabelOf = status => (status === 'queued' ? t('queueQueued')
        : status === 'running' ? t('queueRunning')
          : status === 'waiting' ? t('queueWaiting')
            : status === 'done' ? t('queueDone') : t('queueFailed'))
      return h('div', { style: S.queueSection, 'data-queue': '1' },
        h('div', { style: S.queueHead },
          h('button', {
            style: S.queueToggle,
            'aria-expanded': open === true,
            onClick: () => setOpen(!open),
          }, `${open === true ? '▾' : '▸'} ⚡ ${t('queueTitle')}${queue.length > 0 ? ` · ${queue.length}` : ''}${badge !== '' ? ` · ${badge}` : ''}`),
          h('span', { style: { flex: 1 } }),
          active === true
            ? h('button', { style: S.queueButton, onClick: onToggleActive }, t('queuePause'))
            : h('button', { style: { ...S.queueButton, ...S.queueButtonPrimary }, onClick: onToggleActive }, t('queueStart')),
        ),
        open === true
          ? h('div', null,
            h('div', { style: S.queueHintText }, t('queueHint')),
            h('div', { style: S.queueFormRow },
              h('select', {
                style: S.queueSelect,
                value: target,
                title: t('queueTarget'),
                onChange: event => setTarget(event.target.value),
              },
                h('option', { value: '' }, t('queueNewSession')),
                ids.map(id => {
                  const row = sessions.byId !== undefined ? sessions.byId[id] : undefined
                  const label = row !== undefined && typeof row.displayTitle === 'string' && row.displayTitle !== '' ? row.displayTitle : id.replace(/^session-/, '').slice(0, 8)
                  return h('option', { key: id, value: id }, label)
                }),
              ),
              target === ''
                ? h('input', {
                  style: S.queueInput,
                  value: cwd,
                  placeholder: cwd === '' && typeof defaultCwd === 'string' && defaultCwd !== ''
                    ? t('queueCwdDefault').replace('{path}', shortPath(defaultCwd) || defaultCwd)
                    : t('queueCwd'),
                  onChange: event => setCwd(event.target.value),
                })
                : null,
            ),
            h('textarea', {
              style: S.queueText,
              value: text,
              rows: 2,
              placeholder: t('queuePlaceholder'),
              onChange: event => setText(event.target.value),
            }),
            h('button', {
              style: S.queueThenToggle,
              'aria-expanded': thenOpen === true,
              onClick: () => setThenOpen(!thenOpen),
            }, `${thenOpen === true ? '▾' : '▸'} ${t('queueThenToggle')}${thenCount > 0 ? ` · ${thenCount}` : ''}`),
            thenOpen === true
              ? h('div', { style: S.queueThenBox },
                h('div', { style: S.queueHintText }, t('queueThenHint')),
                h('textarea', {
                  style: S.queueThenText,
                  value: thenText,
                  rows: 3,
                  placeholder: t('queueThenPlaceholder'),
                  onChange: event => setThenText(event.target.value),
                }),
              )
              : null,
            h('div', { style: S.queueFormRow },
              h('button', {
                style: { ...S.queueButton, ...S.queueButtonPrimary, opacity: text.trim() === '' ? 0.5 : 1 },
                disabled: text.trim() === '',
                onClick: onAdd,
              }, t('queueAdd')),
              finishedCount > 0 ? h('button', { style: S.queueButton, onClick: onClear }, t('queueClear')) : null,
            ),
            sorted.length === 0 && active !== true ? h('div', { style: S.queueHintText }, t('queueEmpty')) : null,
            active === true && activeItem === undefined && queuedCount === 0
              ? h('div', { style: S.queueHintText, 'data-queue-idle': '1' }, t('queueIdleActive'))
              : null,
            sorted.map(item => {
              const chain = queueChainOf(item)
              return h('div', { key: item.id, style: S.queueRow, 'data-queue-item': item.status },
              h('select', {
                style: S.queuePrioritySelect,
                value: String(item.priority),
                title: t('queuePriority'),
                onChange: event => onPatch(item.id, { priority: Number(event.target.value) }),
              }, [1, 2, 3, 4, 5].map(p => h('option', { key: p, value: String(p) }, `P${p}`))),
              h('span', { style: { ...S.queueStatusChip, color: QUEUE_STATUS_COLOR[item.status] || 'var(--dsw-alias-label-secondary)' } }, statusLabelOf(item.status)),
              chain.total > 1
                ? h('span', {
                  style: S.queueChainChip,
                  'data-queue-step': `${chain.step}/${chain.total}`,
                  title: t('queueChainTitle').replace('{step}', String(chain.step)).replace('{total}', String(chain.total)),
                }, t('queueChain').replace('{step}', String(chain.step)).replace('{total}', String(chain.total)))
                : null,
              h('span', { style: S.queuePrompt, title: item.prompt }, item.prompt),
              item.status === 'failed' && item.error !== '' ? h('span', { style: S.queueError, title: item.error }, item.error) : null,
              item.sessionId !== '' && item.status !== 'queued' && item.status !== 'failed'
                ? h('button', { style: S.queueButton, onClick: () => openRow(item.sessionId) }, t('queueOpen'))
                : null,
              item.status === 'failed' || item.status === 'done'
                ? h('button', {
                  style: S.queueButton,
                  onClick: () => onPatch(item.id, { status: 'queued', error: '', seenRunning: false, startedAt: 0, endedAt: 0 }),
                }, t('queueRetry'))
                : null,
              item.status !== 'running' && item.status !== 'waiting'
                ? h('button', { style: S.queueButton, onClick: () => onRemove(item.id) }, t('queueRemove'))
                : null,
              )
            }),
            active === true && sorted.some(item => item.status === 'waiting')
              ? h('div', { style: S.queueHintText }, t('queueWaitingHint'))
              : null,
          )
          : null,
      )
    }

    /* ---------------------------------------------------------------- */
    /* Command view: AgentTeams + subagent lineage                      */
    /* ---------------------------------------------------------------- */

    /** Compact parent/child links; the host returns only linked sessions. */
    const COMMAND_LINEAGE_ROUTE = '/plugins/dsh-radar/lineage'
    /** AgentTeams' own read-only cross-workspace console endpoint. */
    const COMMAND_TEAMS_ROUTE = '/plugins/dsh-agent-teams/state?summary=1'
    /** Radar host fallback for DSH hosts where AgentTeams' state route fails. */
    const COMMAND_TEAMS_FALLBACK_ROUTE = '/plugins/dsh-radar/teams'
    const COMMAND_POLL_MS = 8_000
    /** Entries with no activity in this rolling window are hidden. */
    const COMMAND_RECENT_WINDOW_MS = 5 * 24 * 60 * 60 * 1000
    const COMMAND_OPEN_KEY = 'dsh-radar:command-open'
    const COMMAND_MONITORED_KEY = 'dsh-radar:command-monitored-workspaces'
    const COMMAND_ACTIVITY_STYLE = {
      danger: STATUS_STYLE.danger,
      plan: STATUS_STYLE.plan,
      warn: STATUS_STYLE.warn,
      info: STATUS_STYLE.info,
      ok: STATUS_STYLE.ok,
      muted: STATUS_STYLE.muted,
    }

    function loadCommandOpen() {
      try { return window.localStorage.getItem(COMMAND_OPEN_KEY) !== '0' } catch { return true }
    }

    function storeCommandOpen(open) {
      try { window.localStorage.setItem(COMMAND_OPEN_KEY, open ? '1' : '0') } catch { /* optional */ }
    }

    /** null means every workspace (the default); an array is an explicit allow-list. */
    function loadCommandMonitoredWorkspaces() {
      try {
        const raw = window.localStorage.getItem(COMMAND_MONITORED_KEY)
        if (raw === null) return null
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return null
        const keys = []
        for (const key of parsed) {
          if (typeof key === 'string' && key !== '' && !keys.includes(key)) keys.push(key)
        }
        return keys
      } catch { return null }
    }

    function storeCommandMonitoredWorkspaces(keys) {
      try {
        if (keys === null || keys === undefined) {
          window.localStorage.removeItem(COMMAND_MONITORED_KEY)
          return
        }
        const clean = []
        for (const key of Array.isArray(keys) ? keys : []) {
          if (typeof key === 'string' && key !== '' && !clean.includes(key)) clean.push(key)
        }
        window.localStorage.setItem(COMMAND_MONITORED_KEY, JSON.stringify(clean))
      } catch { /* optional */ }
    }

    function commandTeamKey(team) {
      return [team && team.workspace, team && team.teamId, team && team.captainSessionId].map(value => value || '').join('\u0000')
    }

    function commandTaskLabel(task) {
      if (task === null || task === undefined) return ''
      const subject = typeof task.subject === 'string' && task.subject.trim() !== '' ? task.subject.trim() : ''
      return subject !== '' ? subject : `#${task.id}`
    }

    function commandTaskVisual(task, blocked) {
      if (task.status === 'completed') return { key: 'teamTaskDone', symbol: '✓', tone: 'ok' }
      if (task.status === 'failed') return { key: 'teamTaskFailed', symbol: '✗', tone: 'danger' }
      if (task.status === 'cancelled') return { key: 'teamTaskCancelled', symbol: '–', tone: 'muted' }
      if (blocked) return { key: 'teamBlocked', symbol: '!', tone: 'warn' }
      if (task.status === 'in_progress') return { key: 'teamTaskRunning', symbol: '●', tone: 'info' }
      return { key: 'teamTaskPending', symbol: '○', tone: 'muted' }
    }

    function commandMemberActivity(member, status) {
      const kind = pendingKind(status)
      if (kind === 'approval') return { key: 'teamWaitingUserApproval', tone: 'danger' }
      if (kind === 'plan' || kind === 'plan-review') return { key: 'teamWaitingUserPlan', tone: 'plan' }
      if (kind !== undefined) return { key: 'teamWaitingUserQuestion', tone: 'warn' }
      if (member !== undefined && member.activity === 'working') return { key: 'teamActivityWorking', tone: 'info' }
      if (member !== undefined && member.activity === 'idle') return { key: 'teamActivityIdle', tone: 'muted' }
      return { key: 'teamActivityUnknown', tone: 'warn' }
    }

    /**
     * Read one AgentTeams snapshot without assuming any optional field exists.
     * "waiting" is derived from unfinished dependencies, never from the display
     * state alone: it tells the operator who is waiting for whose task.
     */
    function teamCommandInfo(team) {
      const tasks = Array.isArray(team && team.tasks) ? team.tasks.filter(task => task !== null && typeof task === 'object') : []
      const members = Array.isArray(team && team.members) ? team.members.filter(member => member !== null && typeof member === 'object') : []
      const byId = new Map()
      for (const task of tasks) byId.set(String(task.id), task)
      const memberByName = new Map()
      for (const member of members) if (typeof member.name === 'string') memberByName.set(member.name, member)

      const waiting = []
      const waitingById = new Map()
      for (const task of tasks) {
        if (task.status === 'completed' || task.status === 'cancelled' || task.status === 'failed') continue
        const dependencies = Array.isArray(task.dependencies) ? task.dependencies : []
        const unresolved = []
        for (const dependencyId of dependencies) {
          const key = String(dependencyId)
          const dependency = byId.get(key)
          if (dependency !== undefined && (dependency.status === 'completed' || dependency.status === 'cancelled')) continue
          unresolved.push(dependency !== undefined ? { id: dependency.id, task: dependency } : { id: dependencyId, task: undefined })
        }
        if (unresolved.length === 0) continue
        waiting.push({ task, dependencies: unresolved })
        waitingById.set(String(task.id), unresolved)
      }

      const active = tasks.filter(task => task.status === 'in_progress')
      const stalled = active.filter(task => {
        const member = memberByName.get(task.assignee)
        return member === undefined || member.activity !== 'working'
      })
      const failed = tasks.filter(task => task.status === 'failed')
      const pending = tasks.filter(task => task.status === 'pending')
      const done = tasks.filter(task => task.status === 'completed').length
      let unread = 0
      for (const member of members) if (typeof member.unread === 'number' && member.unread > 0) unread += member.unread
      if (Array.isArray(team && team.captainInbox)) unread += team.captainInbox.length

      let bottleneck
      if (team && team.halted === true) bottleneck = { kind: 'halted' }
      else if (team && team.phase === 'staged') bottleneck = { kind: 'plan', task: pending[0] }
      else if (waiting.length > 0) bottleneck = { kind: 'blocked', task: waiting[0].task, dependencies: waiting[0].dependencies }
      else if (stalled.length > 0) bottleneck = { kind: 'stalled', task: stalled[0], member: memberByName.get(stalled[0].assignee) }
      else if (failed.length > 0) bottleneck = { kind: 'failed', task: failed[0] }
      else if (active.length > 0) bottleneck = { kind: 'progress', task: active[0], member: memberByName.get(active[0].assignee) }
      else if (pending.length > 0) bottleneck = { kind: 'pending', task: pending[0], member: memberByName.get(pending[0].assignee) }
      else if (tasks.length === 0) bottleneck = { kind: 'empty' }
      else bottleneck = { kind: 'done' }

      return { tasks, members, byId, memberByName, waiting, waitingById, active, stalled, failed, pending, done, unread, bottleneck }
    }

    function commandDependencyLabel(dependency, t) {
      if (dependency.task === undefined) return t('teamDependencyMissing').replace('{id}', String(dependency.id))
      const who = dependency.task.assignee ? `@${dependency.task.assignee}` : t('teamUnassigned')
      return `${who} · ${commandTaskLabel(dependency.task)}`
    }

    function commandBottleneckText(team, info, t) {
      const bottleneck = info.bottleneck
      if (bottleneck.kind === 'halted') return t('teamStatusHalted')
      if (bottleneck.kind === 'plan') return t('teamStatusPlan').replace('{task}', commandTaskLabel(bottleneck.task))
      if (bottleneck.kind === 'blocked') {
        return t('teamStatusBlocked')
          .replace('{task}', commandTaskLabel(bottleneck.task))
          .replace('{deps}', bottleneck.dependencies.map(dependency => commandDependencyLabel(dependency, t)).join(', '))
      }
      if (bottleneck.kind === 'stalled') {
        return t('teamStatusStalled')
          .replace('{task}', commandTaskLabel(bottleneck.task))
          .replace('{who}', bottleneck.task.assignee ? `@${bottleneck.task.assignee}` : t('teamUnassigned'))
      }
      if (bottleneck.kind === 'failed') return t('teamStatusFailed').replace('{task}', commandTaskLabel(bottleneck.task))
      if (bottleneck.kind === 'progress') return t('teamStatusProgress').replace('{task}', commandTaskLabel(bottleneck.task))
      if (bottleneck.kind === 'pending') return t('teamStatusPending').replace('{task}', commandTaskLabel(bottleneck.task))
      if (bottleneck.kind === 'empty') return t('teamStatusEmpty')
      return t('teamStatusDone')
    }

    function commandTeamStats(info, t) {
      const parts = [`${t('teamTaskRunning')} ${info.active.length}`]
      if (info.waiting.length > 0) parts.push(`${t('teamBlocked')} ${info.waiting.length}`)
      parts.push(`${t('teamTaskDone')} ${info.done}/${info.tasks.length}`)
      if (info.unread > 0) parts.push(t('teamUnread').replace('{n}', String(info.unread)))
      return parts.join(' · ')
    }

    function commandMemberTask(member, info) {
      if (member === null || member === undefined) return undefined
      if (member.currentTask !== undefined && member.currentTask !== null && member.currentTask !== '') {
        const current = info.byId.get(String(member.currentTask))
        if (current !== undefined) return current
      }
      return info.tasks.find(task => task.assignee === member.name && task.status === 'in_progress')
    }

    function commandCounts(teams, lineage) {
      const teamList = Array.isArray(teams) ? teams : []
      const agents = new Set()
      for (const record of Array.isArray(lineage) ? lineage : []) {
        if (record === null || typeof record !== 'object' || typeof record.id !== 'string') continue
        if (record.origin === 'subagent' || (typeof record.parentSession === 'string' && record.parentSession !== '')) agents.add(record.id)
      }
      for (const team of teamList) {
        if (team === null || typeof team !== 'object' || !Array.isArray(team.members)) continue
        for (const member of team.members) if (member && typeof member.id === 'string' && member.id !== '') agents.add(member.id)
      }
      return { teams: teamList.length, agents: agents.size }
    }

    function commandSessionMap(sessions) {
      const map = new Map()
      if (sessions === undefined || sessions === null || typeof sessions !== 'object') return map
      const byId = sessions.byId !== null && typeof sessions.byId === 'object' ? sessions.byId : {}
      for (const id of Array.isArray(sessions.ids) ? sessions.ids : []) {
        const summary = byId[id]
        if (summary === null || typeof summary !== 'object') continue
        map.set(id, {
          id,
          title: summary.displayTitle || summary.title || '',
          cwd: typeof summary.cwd === 'string' ? summary.cwd : undefined,
          updatedAt: typeof summary.updatedAt === 'number' ? summary.updatedAt : undefined,
          origin: summary.origin === 'subagent' ? 'subagent' : undefined,
          parentSession: typeof summary.parentSession === 'string' && summary.parentSession !== '' ? summary.parentSession : undefined,
          delegationDepth: typeof summary.delegationDepth === 'number' && Number.isFinite(summary.delegationDepth) ? summary.delegationDepth : undefined,
        })
      }
      return map
    }

    /**
     * DSH archives a session and every subagent descendant, following only
     * subagent-origin parent links. Fold `archivedSessionIds` into that same
     * effective hidden set so the command view never renders archived cards.
     */
    function commandArchivedSessionIds(lineage, sessions, archivedSessionIds) {
      const archived = new Set()
      if (archivedSessionIds instanceof Set || Array.isArray(archivedSessionIds)) {
        for (const id of archivedSessionIds) if (typeof id === 'string' && id !== '') archived.add(id)
      }
      if (archived.size === 0) return archived
      const records = new Map()
      for (const summary of commandSessionMap(sessions).values()) {
        records.set(summary.id, { parentSession: summary.parentSession, origin: summary.origin })
      }
      for (const record of Array.isArray(lineage) ? lineage : []) {
        if (record === null || typeof record !== 'object' || typeof record.id !== 'string' || record.id === '') continue
        const previous = records.get(record.id) || {}
        records.set(record.id, {
          parentSession: typeof record.parentSession === 'string' && record.parentSession !== ''
            ? record.parentSession
            : previous.parentSession,
          origin: record.origin === 'subagent' ? 'subagent' : previous.origin,
        })
      }
      for (const id of records.keys()) {
        if (archived.has(id)) continue
        const visited = new Set()
        let current = id
        while (typeof current === 'string' && current !== '' && !visited.has(current)) {
          if (archived.has(current)) {
            archived.add(id)
            break
          }
          visited.add(current)
          const record = records.get(current)
          if (record === undefined || record.origin !== 'subagent' || typeof record.parentSession !== 'string' || record.parentSession === '') break
          current = record.parentSession
        }
      }
      return archived
    }

    function commandWorkspaceKey(cwd) {
      return cwdGroup(cwd) || '__unknown__'
    }

    function commandRootCwd(root) {
      const queue = [root]
      const seen = new Set()
      while (queue.length > 0) {
        const node = queue.shift()
        if (node === null || typeof node !== 'object' || seen.has(node.id)) continue
        seen.add(node.id)
        if (typeof node.cwd === 'string' && node.cwd !== '') return node.cwd
        for (const team of Array.isArray(node.teams) ? node.teams : []) {
          if (team !== null && typeof team === 'object' && typeof team.workspace === 'string' && team.workspace !== '') return team.workspace
        }
        for (const child of Array.isArray(node.children) ? node.children : []) queue.push(child)
      }
      return undefined
    }

    function commandNodesContain(root, id) {
      if (typeof id !== 'string' || id === '') return false
      const queue = [root]
      const seen = new Set()
      while (queue.length > 0) {
        const node = queue.shift()
        if (node === null || typeof node !== 'object' || seen.has(node.id)) continue
        seen.add(node.id)
        if (node.id === id) return true
        if (node.originalId === id) return true
        for (const team of Array.isArray(node.teams) ? node.teams : []) {
          if (team === null || typeof team !== 'object') continue
          if (team.captainSessionId === id) return true
          for (const member of Array.isArray(team.members) ? team.members : []) {
            if (member !== null && typeof member === 'object' && member.id === id) return true
          }
        }
        for (const child of Array.isArray(node.children) ? node.children : []) queue.push(child)
      }
      return false
    }

    /**
     * Latest observable activity for a team: its lifecycle timestamps, task
     * activity, and the captain/member session streams. AgentTeams state has
     * no single updatedAt, so use every trustworthy timestamp we already read.
     */
    function commandTeamLastActivity(team, sessionMap, activeSessionId, now) {
      let latest = 0
      const consider = (value) => {
        if (typeof value === 'number' && Number.isFinite(value) && value > latest) latest = value
      }
      if (team === null || typeof team !== 'object') return latest
      for (const key of ['createdAt', 'updatedAt', 'approvedAt', 'haltedAt']) consider(team[key])
      if (Array.isArray(team.tasks)) {
        for (const task of team.tasks) {
          if (task === null || typeof task !== 'object') continue
          consider(task.updatedAt)
          consider(task.createdAt)
        }
      }
      const considerSession = (id) => {
        if (typeof id !== 'string' || id === '') return
        const summary = sessionMap.get(id)
        if (summary !== undefined) consider(summary.updatedAt)
        if (id === activeSessionId) consider(now)
      }
      considerSession(team.captainSessionId)
      if (Array.isArray(team.members)) {
        for (const member of team.members) {
          if (member !== null && typeof member === 'object') considerSession(member.id)
        }
      }
      return latest
    }

    /**
     * Merge teams, session summaries and persisted lineage into root cards.
     * Team members shown inside a team card are removed from the generic
     * subagent branches (their own children are promoted, never lost).
     */
    function buildCommandRoots(teams, lineage, sessions, options) {
      const archivedSessionIds = options !== null && options !== undefined ? options.archivedSessionIds : undefined
      const requestedNow = options !== null && options !== undefined ? options.now : undefined
      const currentTime = typeof requestedNow === 'number' && Number.isFinite(requestedNow) ? requestedNow : Date.now()
      const recentCutoff = currentTime - COMMAND_RECENT_WINDOW_MS
      const activeSession = options !== null && options !== undefined && typeof options.activeSessionId === 'string'
        ? options.activeSessionId
        : ''
      const archived = commandArchivedSessionIds(lineage, sessions, archivedSessionIds)
      const teamList = (Array.isArray(teams) ? teams : []).filter(team => {
        if (team === null || typeof team !== 'object') return false
        return !(typeof team.captainSessionId === 'string' && archived.has(team.captainSessionId))
      })
      const sessionMap = commandSessionMap(sessions)
      const includeSessionIds = options !== null && options !== undefined && options.includeSessionIds instanceof Set
        ? options.includeSessionIds
        : null
      const nodes = new Map()
      const ensure = (id) => {
        if (!nodes.has(id)) {
          nodes.set(id, {
            id, parentSession: undefined, origin: undefined, delegationDepth: undefined,
            createdAt: undefined, cwd: undefined, title: undefined, updatedAt: undefined,
            isCaptain: false, synthetic: false,
          })
        }
        return nodes.get(id)
      }
      for (const record of Array.isArray(lineage) ? lineage : []) {
        if (record === null || typeof record !== 'object' || typeof record.id !== 'string' || record.id === '') continue
        if (archived.has(record.id)) continue
        const node = ensure(record.id)
        if (typeof record.parentSession === 'string' && record.parentSession !== '') node.parentSession = record.parentSession
        if (record.origin === 'subagent') node.origin = 'subagent'
        if (typeof record.delegationDepth === 'number' && Number.isFinite(record.delegationDepth)) node.delegationDepth = record.delegationDepth
        if (typeof record.createdAt === 'number') node.createdAt = record.createdAt
        if (typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)) node.updatedAt = record.updatedAt
        if (typeof record.cwd === 'string' && record.cwd !== '') node.cwd = record.cwd
      }
      for (const summary of sessionMap.values()) {
        if (archived.has(summary.id)) continue
        const linked = summary.origin === 'subagent'
          || (summary.delegationDepth !== undefined && summary.delegationDepth > 0)
          || summary.parentSession !== undefined
        const requested = includeSessionIds !== null && includeSessionIds.has(summary.id)
        if (!nodes.has(summary.id) && !linked && !requested) continue
        const node = ensure(summary.id)
        if (summary.title) node.title = summary.title
        if (summary.cwd) node.cwd = summary.cwd
        if (typeof summary.updatedAt === 'number') node.updatedAt = summary.updatedAt
        if (summary.origin === 'subagent') node.origin = 'subagent'
        if (summary.parentSession) node.parentSession = summary.parentSession
        if (typeof summary.delegationDepth === 'number') node.delegationDepth = summary.delegationDepth
      }
      // If the lineage route is unavailable, summaries can still supply parents.
      for (const snapshot of [...nodes.values()]) {
        let parentId = snapshot.parentSession
        for (let guard = 0; typeof parentId === 'string' && parentId !== '' && guard < 64; guard += 1) {
          if (archived.has(parentId)) break
          const parentSummary = sessionMap.get(parentId)
          if (parentSummary === undefined) break
          const parentNode = ensure(parentId)
          if (parentSummary.title) parentNode.title = parentSummary.title
          if (parentSummary.cwd) parentNode.cwd = parentSummary.cwd
          if (typeof parentSummary.updatedAt === 'number') parentNode.updatedAt = parentSummary.updatedAt
          if (parentSummary.origin === 'subagent') parentNode.origin = 'subagent'
          if (parentSummary.parentSession) parentNode.parentSession = parentSummary.parentSession
          parentId = parentNode.parentSession
        }
      }

      const teamsByCaptain = new Map()
      const excluded = new Set()
      for (const team of teamList) {
        const captainId = typeof team.captainSessionId === 'string' && team.captainSessionId !== ''
          ? team.captainSessionId
          : `__team__:${commandTeamKey(team)}`
        const captain = ensure(captainId)
        captain.isCaptain = true
        if (!captain.title && sessionMap.has(captainId)) captain.title = sessionMap.get(captainId).title
        if (!captain.cwd && sessionMap.has(captainId)) captain.cwd = sessionMap.get(captainId).cwd
        if (captain.updatedAt === undefined && sessionMap.has(captainId)) captain.updatedAt = sessionMap.get(captainId).updatedAt
        if (!Array.isArray(teamsByCaptain.get(captainId))) teamsByCaptain.set(captainId, [])
        teamsByCaptain.get(captainId).push(team)
        if (Array.isArray(team.members)) {
          for (const member of team.members) if (member && typeof member.id === 'string' && member.id !== '') excluded.add(member.id)
        }
      }
      for (const captainId of teamsByCaptain.keys()) excluded.delete(captainId)
      const teamLatest = new Map()
      for (const team of teamList) teamLatest.set(team, commandTeamLastActivity(team, sessionMap, activeSession, currentTime))

      const childrenByParent = new Map()
      for (const node of nodes.values()) {
        if (typeof node.parentSession === 'string' && node.parentSession !== '' && node.parentSession !== node.id && nodes.has(node.parentSession)) {
          if (!Array.isArray(childrenByParent.get(node.parentSession))) childrenByParent.set(node.parentSession, [])
          childrenByParent.get(node.parentSession).push(node.id)
        }
      }
      const byBirth = (a, b) => {
        const ac = nodes.get(a).createdAt || 0
        const bc = nodes.get(b).createdAt || 0
        return ac - bc || String(a).localeCompare(String(b))
      }
      for (const children of childrenByParent.values()) children.sort(byBirth)

      const covered = new Set()
      const buildVisible = (id, ancestors) => {
        if (ancestors.has(id)) return []
        const node = nodes.get(id)
        if (node === undefined) return []
        const next = new Set(ancestors)
        next.add(id)
        covered.add(id)
        const teamForNode = teamsByCaptain.get(id) || []
        const childIds = childrenByParent.get(id) || []
        if (excluded.has(id) && teamForNode.length === 0) {
          const promoted = []
          for (const childId of childIds) promoted.push(...buildVisible(childId, next))
          return promoted
        }
        const allChildren = []
        for (const childId of childIds) allChildren.push(...buildVisible(childId, next))
        const selfAt = Math.max(
          node.updatedAt || 0,
          node.createdAt || 0,
          node.id === activeSession ? currentTime : 0,
        )
        let latestAt = selfAt
        for (const child of allChildren) {
          latestAt = Math.max(latestAt, child.latestAt)
        }
        for (const team of teamForNode) {
          latestAt = Math.max(latestAt, teamLatest.get(team) || 0)
        }
        const teamsVisible = teamForNode.filter(team => Math.max(selfAt, teamLatest.get(team) || 0) >= recentCutoff)
        const children = allChildren.filter(child => child.latestAt >= recentCutoff)
        let teamCount = teamsVisible.length
        for (const child of children) teamCount += child.teamCount
        return [{
          id: node.id, title: node.title, cwd: node.cwd, updatedAt: node.updatedAt,
          origin: node.origin, parentSession: node.parentSession, isCaptain: node.isCaptain,
          synthetic: typeof node.id === 'string' && node.id.startsWith('__team__:'),
          teams: teamsVisible, children, latestAt, teamCount,
        }]
      }

      const roots = []
      const rootIds = []
      for (const node of nodes.values()) {
        if (typeof node.parentSession === 'string' && node.parentSession !== '' && node.parentSession !== node.id && nodes.has(node.parentSession)) continue
        rootIds.push(node.id)
      }
      for (const id of rootIds) for (const view of buildVisible(id, new Set())) roots.push(view)
      // Parent cycles or dangling parents must never hide a team or subagent.
      for (const id of nodes.keys()) {
        if (covered.has(id)) continue
        for (const view of buildVisible(id, new Set())) roots.push(view)
      }
      roots.sort((a, b) => (b.teamCount > 0 ? 1 : 0) - (a.teamCount > 0 ? 1 : 0) || b.latestAt - a.latestAt || String(a.id).localeCompare(String(b.id)))
      return roots.filter(root => root.latestAt >= recentCutoff)
    }

    /**
     * Group every non-archived session page by workspace and keep every known
     * workspace header, including the current active workspace.
     */
    function buildCommandWorkspaces(teams, lineage, sessions, statuses, activeSessionId, archivedSessionIds, now) {
      const requestedNow = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
      const archived = commandArchivedSessionIds(lineage, sessions, archivedSessionIds)
      const sessionMap = commandSessionMap(sessions)
      const activeArchived = typeof activeSessionId === 'string' && archived.has(activeSessionId)
      const currentActive = typeof activeSessionId === 'string' && !activeArchived ? activeSessionId : ''
      // archivedSessionIds is applied inside buildCommandRoots as well, so
      // every remaining summary (idle and completed included) yields a page.
      const includedIds = new Set(sessionMap.keys())
      const roots = buildCommandRoots(teams, lineage, sessions, {
        includeSessionIds: includedIds,
        archivedSessionIds: archived,
        activeSessionId: currentActive,
        now: requestedNow,
      })
      const workspaces = new Map()
      const ensure = (cwd) => {
        const key = commandWorkspaceKey(cwd)
        if (!workspaces.has(key)) {
          workspaces.set(key, {
            key,
            label: cwdGroup(cwd) || '',
            cwd: typeof cwd === 'string' ? cwd : '',
            active: false,
            sessionIds: new Set(),
            sessionCount: 0,
            roots: [],
            teamCount: 0,
            agentCount: 0,
            latestAt: 0,
          })
        }
        const workspace = workspaces.get(key)
        if (typeof cwd === 'string' && cwd !== '' && workspace.cwd === '') workspace.cwd = cwd
        return workspace
      }
      for (const summary of sessionMap.values()) {
        if (archived.has(summary.id)) continue
        ensure(summary.cwd)
      }
      for (const record of Array.isArray(lineage) ? lineage : []) {
        if (record === null || typeof record !== 'object') continue
        if (typeof record.id === 'string' && archived.has(record.id)) continue
        if (typeof record.cwd === 'string' && record.cwd !== '') ensure(record.cwd)
      }
      for (const team of Array.isArray(teams) ? teams : []) {
        if (team === null || typeof team !== 'object') continue
        if (typeof team.captainSessionId === 'string' && archived.has(team.captainSessionId)) continue
        if (typeof team.workspace === 'string' && team.workspace !== '') ensure(team.workspace)
      }
      for (const root of roots) {
        const workspace = ensure(commandRootCwd(root))
        workspace.roots.push(root)
        if (root.origin !== 'subagent' && root.synthetic !== true && (root.parentSession === undefined || root.parentSession === '')) {
          workspace.sessionIds.add(root.id)
          workspace.sessionCount += 1
        }
      }

      const activeSummary = typeof activeSessionId === 'string' && !activeArchived ? sessionMap.get(activeSessionId) : undefined
      const activeRecord = typeof activeSessionId === 'string' && !activeArchived && Array.isArray(lineage)
        ? lineage.find(record => record !== null && typeof record === 'object' && record.id === activeSessionId)
        : undefined
      const activeCwd = activeSummary !== undefined && typeof activeSummary.cwd === 'string' && activeSummary.cwd !== ''
        ? activeSummary.cwd
        : activeRecord !== undefined && typeof activeRecord.cwd === 'string' ? activeRecord.cwd : undefined

      for (const workspace of workspaces.values()) {
        if (activeCwd !== undefined && commandWorkspaceKey(activeCwd) === workspace.key) workspace.active = true
        if (workspace.roots.some(root => commandNodesContain(root, activeSessionId))) workspace.active = true
        const agents = new Set()
        let teamCount = 0
        const visit = (node) => {
          if (node.origin === 'subagent') agents.add(node.id)
          for (const team of Array.isArray(node.teams) ? node.teams : []) {
            teamCount += 1
            for (const member of Array.isArray(team.members) ? team.members : []) {
              if (member !== null && typeof member === 'object' && typeof member.id === 'string' && member.id !== '') agents.add(member.id)
            }
          }
          for (const child of Array.isArray(node.children) ? node.children : []) visit(child)
        }
        for (const root of workspace.roots) {
          visit(root)
          workspace.latestAt = Math.max(workspace.latestAt, root.latestAt || 0)
        }
        workspace.teamCount = teamCount
        workspace.agentCount = agents.size
      }
      const list = [...workspaces.values()].filter(workspace => workspace.roots.length > 0).sort((a, b) =>
        Number(b.active) - Number(a.active)
        || b.latestAt - a.latestAt
        || String(a.label).localeCompare(String(b.label)))
      const counts = { teams: 0, agents: 0 }
      for (const workspace of list) {
        counts.teams += workspace.teamCount || 0
        counts.agents += workspace.agentCount || 0
      }
      return {
        workspaces: list,
        roots,
        counts,
        activeKey: (list.find(workspace => workspace.active) || {}).key || '',
      }
    }

    /**
     * Apply the user's workspace allow-list without touching the underlying
     * sources. null/undefined means monitor every workspace.
     */
    function filterCommandWorkspaces(view, monitoredKeys) {
      const all = Array.isArray(view && view.workspaces) ? view.workspaces : []
      const selected = monitoredKeys === null || monitoredKeys === undefined
        ? null
        : new Set(Array.isArray(monitoredKeys) || monitoredKeys instanceof Set ? monitoredKeys : [])
      if (selected === null) return view
      const workspaces = all.filter(workspace => selected.has(workspace.key))
      const counts = { teams: 0, agents: 0 }
      for (const workspace of workspaces) {
        counts.teams += workspace.teamCount || 0
        counts.agents += workspace.agentCount || 0
      }
      return {
        workspaces,
        roots: workspaces.flatMap(workspace => workspace.roots),
        counts,
        activeKey: (workspaces.find(workspace => workspace.active) || {}).key || '',
      }
    }

    async function commandFetchJson(url, fetchImpl) {
      try {
        const response = await fetchImpl(url, { credentials: 'same-origin' })
        if (!response || typeof response !== 'object') return { ok: false, absent: true, error: '' }
        if (response.status === 404 || response.status === 405 || response.status === 501) return { ok: false, absent: true, error: '' }
        if (response.ok !== true) return { ok: false, absent: false, error: `HTTP ${response.status}` }
        const data = await response.json()
        if (data === null || typeof data !== 'object') return { ok: false, absent: true, error: '' }
        return { ok: true, data }
      } catch (error) {
        return { ok: false, absent: false, error: error instanceof Error ? error.message : String(error) }
      }
    }

    /** Poll the two read-only sources; each degrades independently. */
    function useCommandData() {
      const [state, setState] = useState({ phase: 'idle', teams: [], lineage: [], teamsError: '', lineageError: '', updatedAt: 0 })
      const aliveRef = useRef(true)
      const seqRef = useRef(0)

      const load = async () => {
        if (typeof fetch !== 'function') return
        if (typeof document !== 'undefined' && document.hidden === true) return
        const seq = ++seqRef.current
        let [teamReply, lineageReply] = await Promise.all([
          commandFetchJson(COMMAND_TEAMS_ROUTE, fetch),
          commandFetchJson(COMMAND_LINEAGE_ROUTE, fetch),
        ])
        if (!teamReply.ok && !teamReply.absent) {
          const fallback = await commandFetchJson(COMMAND_TEAMS_FALLBACK_ROUTE, fetch)
          if (fallback.ok) teamReply = fallback
        }
        if (!aliveRef.current || seq !== seqRef.current) return
        const next = { updatedAt: Date.now() }
        if (teamReply.ok) {
          if (Array.isArray(teamReply.data.teams)) {
            next.teams = teamReply.data.teams.filter(team => team !== null && typeof team === 'object')
            next.teamsError = ''
          } else {
            next.teams = []
            next.teamsError = ''
          }
        } else if (teamReply.absent) {
          next.teams = []
          next.teamsError = ''
        } else {
          next.teamsError = teamReply.error || 'unavailable'
        }
        if (lineageReply.ok) {
          if (Array.isArray(lineageReply.data.sessions)) {
            next.lineage = lineageReply.data.sessions.filter(record => record !== null && typeof record === 'object')
            next.lineageError = ''
          } else {
            next.lineage = []
            next.lineageError = ''
          }
        } else if (lineageReply.absent) {
          next.lineage = []
          next.lineageError = ''
        } else {
          next.lineageError = lineageReply.error || 'unavailable'
        }
        setState(previous => ({ ...previous, ...next, phase: 'ready' }))
      }

      useEffect(() => {
        aliveRef.current = true
        void load()
        const timer = setInterval(() => { void load() }, COMMAND_POLL_MS)
        const onVisibility = () => { if (typeof document === 'undefined' || document.hidden !== true) void load() }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', onVisibility)
        return () => {
          aliveRef.current = false
          clearInterval(timer)
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') document.removeEventListener('visibilitychange', onVisibility)
        }
      }, [])

      return { ...state, reload: load }
    }

    function commandChipStyle(tone) {
      return { ...S.commandChip, ...(COMMAND_ACTIVITY_STYLE[tone] || COMMAND_ACTIVITY_STYLE.muted) }
    }

    function commandNodeTitle(node, t) {
      if (typeof node.title === 'string' && node.title !== '') return node.title
      if (node.synthetic === true) return t('teamCaptain')
      if (node.isCaptain === true) return `${t('teamCaptain')} · ${shortSessionId(node.id)}`
      if (node.origin === 'subagent') return `${t('subagent')} · ${shortSessionId(node.id)}`
      return shortSessionId(node.id) || String(node.id)
    }

    function CommandNodeRow(props) {
      const { node, t, statuses, openRow, root, activeSessionId } = props
      const status = statuses !== undefined && statuses !== null && typeof statuses.get === 'function' ? statuses.get(node.id) : undefined
      const label = status !== undefined ? statusLabel(t, status, false) : undefined
      const meta = []
      if (node.cwd) meta.push(shortPath(node.cwd))
      if (typeof node.updatedAt === 'number' && node.updatedAt > 0 && root !== true) meta.push(compactAge(node.updatedAt))
      const canOpen = typeof openRow === 'function' && !node.synthetic
      const title = commandNodeTitle(node, t)
      const content = [
        h('span', { key: 'icon', style: S.commandNodeIcon }, root === true ? '▸' : '↳'),
        h('span', { key: 'title', style: S.commandNodeTitle }, title),
        node.isCaptain === true ? h('span', { key: 'captain', style: S.commandCaptainChip }, t('teamCaptain')) : null,
        node.id === activeSessionId ? h('span', { key: 'current', style: S.commandCurrentChip, 'data-command-current': '1' }, t('commandCurrentSession')) : null,
        label !== undefined
          ? h(StatusPill, { key: 'status', label })
          : node.origin === 'subagent'
            ? h('span', { key: 'subagent', style: S.commandMiniChip }, t('subagent'))
            : null,
      ]
      if (meta.length > 0) content.push(h('span', { key: 'meta', style: S.commandNodeMeta }, meta.join(' · ')))
      content.push(h('span', { key: 'id', style: S.commandNodeId }, shortSessionId(node.id)))
      const nodeProps = {
        style: root === true ? S.commandRootHead : S.commandNestedHead,
        title: canOpen ? t('open') : title,
        'data-command-node': node.id,
      }
      if (canOpen) {
        nodeProps.type = 'button'
        nodeProps.onClick = () => openRow(node.id)
      }
      return h(canOpen ? 'button' : 'div', nodeProps, ...content)
    }

    function CommandMemberRow(props) {
      const { member, t, status, info, openRow } = props
      const activity = commandMemberActivity(member, status)
      const canOpen = typeof openRow === 'function' && typeof member.id === 'string' && member.id !== ''
      const task = commandMemberTask(member, info)
      const waitingDependencies = task !== undefined ? info.waitingById.get(String(task.id)) || [] : []
      const waiting = waitingDependencies.length > 0
      const current = task !== undefined ? `${t('teamCurrentTask')} ${commandTaskLabel(task)}` : ''
      const done = typeof member.done === 'number' && typeof member.total === 'number' ? `${member.done}/${member.total}` : ''
      const unread = typeof member.unread === 'number' && member.unread > 0 ? t('teamUnread').replace('{n}', String(member.unread)) : ''
      const meta = [done, unread].filter(Boolean).join(' · ')
      const handle = canOpen ? { type: 'button', onClick: () => openRow(member.id) } : {}
      return h('div', { key: `member:${member.id || member.name}`, style: S.commandMember, 'data-command-member': member.name || member.id },
        h(canOpen ? 'button' : 'div', {
          ...handle,
          style: S.commandMemberMain,
          title: canOpen ? t('teamOpenMember') : undefined,
        },
          h('span', { style: S.commandMemberName }, `@${member.name || member.id}`),
          member.role ? h('span', { style: S.commandMemberRole }, member.role) : null,
          h('span', { style: commandChipStyle(activity.tone), 'data-member-activity': activity.key }, t(activity.key)),
          waiting ? h('span', { style: commandChipStyle('warn'), 'data-member-blocked': '1' }, t('teamWaitingDependency')) : null,
          meta !== '' ? h('span', { style: S.commandMemberMeta }, meta) : null,
        ),
        current !== '' ? h('div', { style: S.commandMemberCurrent }, current) : null,
      )
    }

    function CommandTaskRow(props) {
      const { task, t, info } = props
      const dependencies = info.waitingById.get(String(task.id)) || []
      const blocked = dependencies.length > 0
      const visual = commandTaskVisual(task, blocked)
      const depth = typeof task.depth === 'number' && Number.isFinite(task.depth) && task.depth > 0 ? Math.min(task.depth, 10) : 0
      const extra = [task.kind, task.round !== undefined ? `r${task.round}` : '', task.verdict].filter(part => part !== undefined && part !== null && part !== '')
      return h('div', {
        key: `task:${task.id}`,
        style: { ...S.commandTask, marginLeft: `${Math.min(depth, 10) * 12}px` },
        'data-command-task': task.id,
        'data-task-status': visual.key,
      },
        h('div', { style: S.commandTaskHead },
          h('span', { style: { ...S.commandTaskSymbol, color: TONE[visual.tone] || TONE.muted } }, visual.symbol),
          h('span', { style: S.commandTaskId }, `#${task.id}`),
          h('span', { style: S.commandTaskSubject }, commandTaskLabel(task)),
          h('span', { style: commandChipStyle(visual.tone) }, t(visual.key)),
          task.assignee
            ? h('span', { style: S.commandAssignee }, `@${task.assignee}`)
            : h('span', { style: S.commandAssigneeMuted }, t('teamUnassigned')),
          h('span', { style: S.commandTaskSpacer }),
          extra.length > 0 ? h('span', { style: S.commandTaskKind }, extra.join(' · ')) : null,
        ),
        blocked
          ? h('div', { style: S.commandWaitLine },
            t('teamWaitingOn').replace('{deps}', dependencies.map(dependency => commandDependencyLabel(dependency, t)).join(', ')),
          )
          : null,
      )
    }

    function CommandTeamCard(props) {
      const { team, t, statuses, openRow } = props
      const info = teamCommandInfo(team)
      const phase = team.halted === true
        ? { key: 'teamHalted', tone: 'danger' }
        : team.phase === 'staged'
          ? { key: 'teamPhaseStaged', tone: 'plan' }
          : { key: 'teamPhaseRunning', tone: 'info' }
      return h('div', {
        style: S.commandTeam,
        key: commandTeamKey(team),
        'data-command-team': team.teamId || team.name || '',
      },
        h('div', { style: S.commandTeamHead },
          h('span', { style: S.commandTeamName, title: team.description || team.name || '' }, team.name || t('teamFallback')),
          h('span', { style: commandChipStyle(phase.tone), 'data-team-phase': phase.key }, t(phase.key)),
          team.workspace ? h('span', { style: S.commandTeamWorkspace, title: team.workspace }, shortPath(team.workspace)) : null,
        ),
        h('div', { style: S.commandBottleneck, 'data-team-bottleneck': info.bottleneck.kind }, commandBottleneckText(team, info, t)),
        h('div', { style: S.commandTeamStats }, commandTeamStats(info, t)),
        h('div', { style: S.commandSectionLabel }, `${t('teamMembers')} · ${info.members.length}`),
        info.members.length === 0
          ? h('div', { style: S.commandEmptyLine }, t('teamNoMembers'))
          : info.members.map(member => {
            const status = statuses !== undefined && statuses !== null && typeof statuses.get === 'function' ? statuses.get(member.id) : undefined
            return h(CommandMemberRow, { key: `member:${member.id || member.name}`, member, t, status, info, openRow })
          }),
        h('div', { style: S.commandSectionLabel }, `${t('teamTasks')} · ${info.tasks.length}`),
        info.tasks.length === 0
          ? h('div', { style: S.commandEmptyLine }, t('teamNoTasks'))
          : info.tasks.map(task => h(CommandTaskRow, { key: `task:${task.id}`, task, t, info })),
      )
    }

    function CommandNodeView(props) {
      const { node, t, statuses, openRow, root, depth, activeSessionId } = props
      return h('div', { style: root === true ? (node.id === activeSessionId ? S.commandRootCurrent : S.commandRoot) : S.commandBranch, 'data-command-root': root === true ? node.id : undefined },
        h(CommandNodeRow, { node, t, statuses, openRow, root, activeSessionId }),
        node.teams.length > 0 || node.children.length > 0
          ? h('div', { style: root === true ? S.commandRootBody : S.commandBranchBody },
            node.teams.map(team => h(CommandTeamCard, { key: commandTeamKey(team), team, t, statuses, openRow })),
            node.children.length > 0
              ? h('div', { style: S.commandChildren }, node.children.map(child => h(CommandNodeView, { key: child.id, node: child, t, statuses, openRow, root: false, depth: depth + 1, activeSessionId })))
              : null,
          )
          : null,
      )
    }

    function CommandWorkspaceSection(props) {
      const { workspace, t, statuses, openRow, activeSessionId, collapsed, onToggle } = props
      const label = workspace.label || t('commandUnknownWorkspace')
      const stats = [
        t('commandWorkspaceTeams').replace('{n}', String(workspace.teamCount)),
        t('commandWorkspaceAgents').replace('{n}', String(workspace.agentCount)),
        t('commandWorkspaceSessions').replace('{n}', String(workspace.sessionCount)),
      ].join(' · ')
      return h('div', {
        style: { ...S.commandWorkspace, ...(workspace.active === true ? S.commandWorkspaceActive : null) },
        'data-command-workspace': workspace.key,
        'data-workspace-active': workspace.active === true ? '1' : '0',
      },
        h('button', {
          type: 'button',
          style: S.commandWorkspaceHead,
          onClick: onToggle,
          'aria-expanded': collapsed !== true,
          'data-command-workspace-toggle': workspace.key,
          title: workspace.cwd || label,
        },
          h('span', { style: S.commandChevron }, collapsed === true ? '▸' : '▾'),
          h('span', { style: S.commandWorkspaceTitle }, label),
          workspace.active === true
            ? h('span', { style: S.commandCurrentChip, 'data-active-workspace-chip': '1' }, t('commandActiveWorkspace'))
            : null,
          h('span', { style: S.commandWorkspaceMeta }, stats),
        ),
        collapsed === true
          ? null
          : h('div', { style: S.commandWorkspaceBody },
            workspace.roots.length === 0
              ? h('div', { style: S.commandEmptyLine }, t('commandWorkspaceEmpty'))
              : workspace.roots.map(root => h(CommandNodeView, {
                key: root.id,
                node: root,
                t,
                statuses,
                openRow,
                activeSessionId,
                root: true,
                depth: 0,
              })),
          ),
      )
    }

    function CommandWorkspacePicker(props) {
      const { t, workspaces, monitored, onToggle, onSelectAll, onClear } = props
      const selected = monitored === null || monitored === undefined ? null : new Set(monitored)
      const checkedCount = selected === null ? workspaces.length : workspaces.filter(workspace => selected.has(workspace.key)).length
      return h('div', { style: S.commandScopePanel, 'data-command-scope-panel': '1' },
        h('div', { style: S.commandScopeTop },
          h('span', { style: S.commandScopeHeading }, t('commandScopeTitle')),
          h('div', { style: S.commandScopeActions },
            h('button', {
              type: 'button',
              style: S.commandScopeAction,
              disabled: checkedCount === workspaces.length,
              onClick: onSelectAll,
              'data-command-scope-action': 'all',
            }, t('commandScopeSelectAll')),
            h('button', {
              type: 'button',
              style: S.commandScopeAction,
              disabled: checkedCount === 0,
              onClick: onClear,
              'data-command-scope-action': 'clear',
            }, t('commandScopeClear')),
          ),
        ),
        h('div', { style: S.commandScopeList }, workspaces.map(workspace => {
          const checked = selected === null || selected.has(workspace.key)
          const label = workspace.label || t('commandUnknownWorkspace')
          const meta = [
            t('commandWorkspaceTeams').replace('{n}', String(workspace.teamCount)),
            t('commandWorkspaceAgents').replace('{n}', String(workspace.agentCount)),
          ].join(' · ')
          return h('label', {
            key: workspace.key,
            style: S.commandScopeItem,
            'data-command-scope-workspace': workspace.key,
          },
            h('input', {
              type: 'checkbox',
              checked,
              onChange: () => { if (typeof onToggle === 'function') onToggle(workspace.key, !checked) },
              'data-command-scope-checkbox': workspace.key,
            }),
            h('span', { style: S.commandScopeItemName, title: workspace.cwd || label }, label),
            workspace.active === true ? h('span', { style: S.commandCurrentChip }, t('commandActiveWorkspace')) : null,
            h('span', { style: S.commandScopeItemMeta }, meta),
          )
        })),
      )
    }

    function CommandPanel(props) {
      const { t, teams, lineage, sessions, statuses, open, setOpen, reload, teamsError, lineageError, updatedAt, activeSessionId, archivedSessionIds, now } = props
      const clock = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
      const source = useMemo(
        () => buildCommandWorkspaces(teams, lineage, sessions, statuses, activeSessionId, archivedSessionIds, clock),
        [teams, lineage, sessions, statuses, activeSessionId, archivedSessionIds, clock],
      )
      const [monitored, setMonitored] = useState(() => loadCommandMonitoredWorkspaces())
      const monitoredList = Array.isArray(monitored) ? monitored : null
      const view = useMemo(
        () => filterCommandWorkspaces(source, monitoredList),
        [source, monitoredList],
      )
      const [collapsedWorkspaces, setCollapsedWorkspaces] = useState({})
      const [scopeOpen, setScopeOpen] = useState(false)
      // Keep hook order stable while team/lineage/session sources load.
      if (source.workspaces.length === 0) return null
      const counts = view.counts
      const totalWorkspaces = source.workspaces.length
      const monitoredSet = monitoredList === null ? null : new Set(monitoredList)
      const activeWorkspace = source.workspaces.find(workspace => workspace.active === true)
      const activeHidden = activeWorkspace !== undefined && monitoredSet !== null && !monitoredSet.has(activeWorkspace.key)
      const toggle = () => {
        if (typeof setOpen === 'function') setOpen(open !== true)
      }
      const toggleWorkspace = (key) => setCollapsedWorkspaces(previous => ({ ...previous, [key]: previous[key] !== true }))
      const updateMonitored = (keys) => {
        setMonitored(keys)
        storeCommandMonitoredWorkspaces(keys)
      }
      const toggleMonitored = (key, checked) => {
        const known = source.workspaces.map(workspace => workspace.key)
        const next = new Set(monitoredSet === null ? known : monitoredSet)
        if (checked) next.add(key)
        else next.delete(key)
        const selectedKeys = known.filter(item => next.has(item))
        updateMonitored(selectedKeys.length === known.length ? null : selectedKeys)
      }
      const scopeValue = monitoredSet === null
        ? t('commandScopeAll').replace('{n}', String(totalWorkspaces))
        : t('commandScopeCount').replace('{selected}', String(view.workspaces.length)).replace('{total}', String(totalWorkspaces))
      const summary = t('commandSummary')
        .replace('{teams}', String(counts.teams))
        .replace('{agents}', String(counts.agents))
        .replace('{workspaces}', String(view.workspaces.length))
      return h('div', { style: S.commandWrap, 'data-command-panel': '1' },
        h('div', { style: S.commandHead },
          h('button', {
            type: 'button',
            style: S.commandHeadMain,
            onClick: toggle,
            'aria-expanded': open === true,
            title: open === true ? t('commandHide') : t('commandShow'),
          },
            h('span', { style: S.commandChevron }, open === true ? '▾' : '▸'),
            h('span', { style: S.commandTitle }, t('commandTitle')),
            h('span', { style: S.commandSummary }, summary),
          ),
          typeof updatedAt === 'number' && updatedAt > 0 ? h('span', { style: S.commandUpdated }, compactAge(updatedAt)) : null,
          h('button', {
            type: 'button',
            style: S.commandRefresh,
            onClick: () => { if (typeof reload === 'function') void reload() },
            title: t('commandRefresh'),
          }, '↻'),
        ),
        open === true
          ? h('div', { style: S.commandBody },
            teamsError ? h('div', { style: S.commandError }, `${t('commandTeamsError')} · ${teamsError}`) : null,
            lineageError ? h('div', { style: S.commandError }, `${t('commandLineageError')} · ${lineageError}`) : null,
            h('div', { style: S.commandScopeBar, 'data-command-scope-bar': '1' },
              h('button', {
                type: 'button',
                style: S.commandScopeToggle,
                onClick: () => setScopeOpen(previous => !previous),
                'aria-expanded': scopeOpen === true,
                'data-command-scope-toggle': '1',
                title: t('commandScopeTitle'),
              },
                h('span', { style: S.commandScopeLabel }, t('commandScopeLabel')),
                h('span', { style: S.commandScopeValue }, scopeValue),
                h('span', { style: S.commandChevron }, scopeOpen === true ? '▴' : '▾'),
              ),
              activeHidden
                ? h('span', { style: commandChipStyle('warn'), 'data-command-active-hidden': '1' }, t('commandScopeActiveHidden'))
                : null,
            ),
            scopeOpen === true
              ? h(CommandWorkspacePicker, {
                t,
                workspaces: source.workspaces,
                monitored: monitoredList,
                onToggle: toggleMonitored,
                onSelectAll: () => updateMonitored(null),
                onClear: () => updateMonitored([]),
              })
              : null,
            view.workspaces.length === 0
              ? h('div', { style: S.commandEmptyLine, 'data-command-scope-empty': '1' }, t('commandScopeNone'))
              : view.workspaces.map(workspace => h(CommandWorkspaceSection, {
                key: workspace.key,
                workspace,
                t,
                statuses,
                openRow: props.openRow,
                activeSessionId,
                collapsed: collapsedWorkspaces[workspace.key] === true,
                onToggle: () => toggleWorkspace(workspace.key),
              })),
          )
          : null,
      )
    }

    /* ---------------------------------------------------------------- */
    /* Cross-session Q&A                                                */
    /* ---------------------------------------------------------------- */

    const ASK_ROUTE = '/plugins/dsh-radar/ask'
    const ASK_OPEN_KEY = 'dsh-radar:ask-open'

    function loadAskOpen() {
      try { return window.localStorage.getItem(ASK_OPEN_KEY) === '1' } catch { return false }
    }

    function storeAskOpen(open) {
      try { window.localStorage.setItem(ASK_OPEN_KEY, open ? '1' : '0') } catch { /* optional */ }
    }

    /** Map the host's stable error codes to localized, actionable copy. */
    function askErrorText(t, code) {
      if (code === 'question_required') return t('askEmptyQuestion')
      if (code === 'question_too_long') return t('askErrTooLong')
      if (code === 'model_unavailable') return t('askErrModelUnavailable')
      if (code === 'model_timeout') return t('askErrModelTimeout')
      if (code === 'model_failed') return t('askErrModelFailed')
      if (code === 'session_query_unavailable') return t('askErrUnavailable')
      return t('askErrFailed')
    }

    function askSourceNumber(source, index) {
      return source !== null && typeof source === 'object' && typeof source.n === 'number' && Number.isFinite(source.n) ? source.n : index + 1
    }

    function askSourceList(result) {
      if (result === null || typeof result !== 'object' || !Array.isArray(result.sources)) return []
      return result.sources.filter(source => source !== null && typeof source === 'object' && typeof source.sessionId === 'string' && source.sessionId !== '')
    }

    /**
     * Split answer text on [n] markers. Markers that resolve to a returned
     * session become buttons back to that session; everything else stays text.
     */
    function askAnswerNodes(answer, sources, t, openRow) {
      const byNumber = new Map()
      sources.forEach((source, index) => {
        const number = askSourceNumber(source, index)
        if (!byNumber.has(number)) byNumber.set(number, source)
      })
      const text = typeof answer === 'string' ? answer : ''
      const nodes = []
      const pattern = /\[(\d+)\]/g
      let last = 0
      let match
      let key = 0
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) {
          nodes.push(h('span', { key: `ask-text:${key++}` }, text.slice(last, match.index)))
        }
        const source = byNumber.get(Number(match[1]))
        if (source !== undefined) {
          const sessionId = source.sessionId
          const label = t('askOpenSource').replace('{id}', shortSessionId(sessionId))
          nodes.push(h('button', {
            key: `ask-cite:${key++}`,
            type: 'button',
            style: S.askCite,
            title: label,
            'aria-label': label,
            'data-ask-citation': match[1],
            onClick: () => { if (typeof openRow === 'function') openRow(sessionId) },
          }, `[${match[1]}]`))
        } else {
          nodes.push(h('span', { key: `ask-text:${key++}` }, match[0]))
        }
        last = pattern.lastIndex
      }
      if (last < text.length) nodes.push(h('span', { key: `ask-text:${key++}` }, text.slice(last)))
      return nodes
    }

    function AskSourceCard(props) {
      const { source, index, t, openRow } = props
      const number = askSourceNumber(source, index)
      const title = typeof source.title === 'string' && source.title.trim() !== '' ? source.title.trim() : shortSessionId(source.sessionId)
      const cwd = typeof source.cwd === 'string' && source.cwd !== '' ? shortPath(source.cwd) : ''
      const excerpts = Array.isArray(source.excerpts) ? source.excerpts.filter(excerpt => excerpt !== null && typeof excerpt === 'object') : []
      const openLabel = t('open')
      return h('div', { style: S.askSource, 'data-ask-source': String(number) },
        h('div', { style: S.askSourceHead },
          h('span', { style: S.askSourceIndex }, `[${number}]`),
          h('span', { style: S.askSourceTitle, title }, title),
          cwd !== '' ? h('span', { style: S.askSourceMeta, title: source.cwd }, cwd) : null,
          h('button', {
            type: 'button',
            style: S.askSourceOpen,
            onClick: () => { if (typeof openRow === 'function') openRow(source.sessionId) },
            title: t('askOpenSource').replace('{id}', shortSessionId(source.sessionId)),
            'data-ask-open-source': source.sessionId,
          }, openLabel),
        ),
        excerpts.map((excerpt, at) => {
          const role = excerpt.role === 'user' ? t('contentSearchRoleUser') : t('contentSearchRoleAssistant')
          const turn = typeof excerpt.turn === 'number' && Number.isFinite(excerpt.turn) ? ` · ${t('askTurn').replace('{n}', String(excerpt.turn))}` : ''
          return h('div', { key: `ask-excerpt:${at}`, style: S.askExcerpt, 'data-ask-excerpt': String(at) },
            h('span', { style: S.askExcerptMeta }, `${role}${turn}`),
            h('span', null, typeof excerpt.text === 'string' ? excerpt.text : ''),
          )
        }),
      )
    }

    function AskPanel(props) {
      const { t, openRow } = props
      const [open, setOpen] = useState(loadAskOpen)
      const [question, setQuestion] = useState('')
      const [asking, setAsking] = useState(false)
      const [result, setResult] = useState(null)
      const [error, setError] = useState('')
      const abortRef = useRef(null)
      const aliveRef = useRef(true)

      useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          const controller = abortRef.current
          abortRef.current = null
          try { if (controller !== null) controller.abort() } catch { /* optional */ }
        }
      }, [])

      const toggle = () => {
        const next = !open
        setOpen(next)
        storeAskOpen(next)
      }

      const cancelAsk = () => {
        const controller = abortRef.current
        abortRef.current = null
        try { if (controller !== null) controller.abort() } catch { /* optional */ }
        if (aliveRef.current) setAsking(false)
      }

      const askQuestion = async () => {
        const trimmed = question.trim()
        if (trimmed === '' || asking) return
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        abortRef.current = controller
        setAsking(true)
        setError('')
        setResult(null)
        try {
          const options = {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ question: trimmed }),
          }
          if (controller !== null) options.signal = controller.signal
          const response = await fetch(ASK_ROUTE, options)
          let data = null
          try { data = await response.json() } catch { data = null }
          if (!aliveRef.current) return
          if (controller !== null && controller.signal.aborted) return
          if (!response.ok) {
            const code = data !== null && typeof data.code === 'string' ? data.code : ''
            const partial = askSourceList(data)
            if (partial.length > 0) setResult({ status: 'error', answer: '', sources: partial })
            setError(askErrorText(t, code))
            return
          }
          setResult(data !== null && typeof data === 'object' ? data : { status: 'no_sources', answer: '', sources: [] })
        } catch (failure) {
          if (!aliveRef.current) return
          if (controller !== null && controller.signal.aborted) return
          setError(t('askErrFailed'))
        } finally {
          if (aliveRef.current && abortRef.current === controller) {
            abortRef.current = null
            setAsking(false)
          }
        }
      }

      const onKeyDown = event => {
        if (event.key !== 'Enter' || event.shiftKey) return
        if (event.isComposing || (event.nativeEvent !== undefined && event.nativeEvent !== null && event.nativeEvent.isComposing)) return
        event.preventDefault()
        if (!asking && question.trim() !== '') void askQuestion()
      }

      const sources = askSourceList(result)
      const answer = result !== null && typeof result.answer === 'string' ? result.answer : ''
      const hasAnswer = result !== null && result.status === 'ok' && answer.trim() !== ''
      const noSources = result !== null && result.status === 'no_sources' && error === ''

      return h('div', { style: S.askSection, 'data-ask-panel': '1', 'aria-busy': asking },
        h('div', { style: S.askHead },
          h('button', {
            type: 'button',
            style: S.askToggle,
            onClick: toggle,
            'aria-expanded': open,
            title: open ? t('askToggle') : t('askToggleShow'),
            'data-ask-toggle': '1',
          },
            h('span', null, open ? '▾' : '▸'),
            h('span', null, `💬 ${t('askTitle')}`),
          ),
          h('span', { style: S.askSummary }, t('askSummary')),
        ),
        open
          ? h('div', { style: S.askBody },
            h('div', { style: S.askRow },
              h('textarea', {
                style: S.askInput,
                rows: 2,
                maxLength: 1200,
                placeholder: t('askPlaceholder'),
                'aria-label': t('askTitle'),
                value: question,
                disabled: asking,
                onChange: event => setQuestion(event.target.value),
                onKeyDown,
                'data-ask-input': '1',
              }),
              h('button', {
                type: 'button',
                style: asking || question.trim() === '' ? { ...S.askSubmit, ...S.askSubmitDisabled } : S.askSubmit,
                disabled: asking || question.trim() === '',
                onClick: () => { void askQuestion() },
                'data-ask-submit': '1',
              }, asking ? t('askAsking') : t('askSubmit')),
              asking
                ? h('button', { type: 'button', style: S.askCancel, onClick: cancelAsk, 'data-ask-cancel': '1' }, t('askCancel'))
                : null,
            ),
            h('div', { style: S.askHint }, `${t('askHint')} ${t('askShortcut')}`),
            error !== '' ? h('div', { style: S.askError, role: 'alert', 'data-ask-error': '1' }, error) : null,
            noSources ? h('div', { style: S.askEmpty, 'data-ask-empty': '1' }, t('askNoSources')) : null,
            hasAnswer
              ? h('div', { style: S.askResult, 'data-ask-result': 'ok' },
                h('div', { style: S.askResultMeta },
                  h('span', null, t('askResultMeta').replace('{n}', String(sources.length))),
                  result.provider && result.model ? h('span', null, `· ${result.provider}/${result.model}`) : null,
                ),
                h('div', { style: S.askAnswer, 'data-ask-answer': '1' }, askAnswerNodes(answer, sources, t, openRow)),
              )
              : null,
            sources.length > 0
              ? h('div', { style: S.askSources, 'data-ask-sources': '1' },
                h('div', { style: S.askSourcesTitle }, t('askSourcesTitle').replace('{n}', String(sources.length))),
                sources.map((source, index) => h(AskSourceCard, { key: `ask-source:${index}`, source, index, t, openRow })),
              )
              : null,
          )
          : null,
      )
    }

    function BoardIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 18
      const active = props.active === true
      return h('svg', {
        viewBox: '0 0 20 20',
        width: size,
        height: size,
        'aria-hidden': true,
        style: { display: 'block' },
      },
      h('rect', { x: 3, y: 3, width: 14, height: 3, rx: 1.2, fill: 'currentColor', opacity: active ? 1 : 0.85 }),
      h('rect', { x: 3, y: 8.5, width: 14, height: 3, rx: 1.2, fill: 'currentColor', opacity: 0.7 }),
      h('rect', { x: 3, y: 14, width: 8, height: 3, rx: 1.2, fill: 'currentColor', opacity: 0.5 }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Approval alert (sound only)                                         */
    /* ------------------------------------------------------------------ */

    let audioContext
    function ensureAudio() {
      if (audioContext !== undefined) return audioContext
      const Ctor = typeof window !== 'undefined'
        ? (window.AudioContext || window.webkitAudioContext)
        : undefined
      if (Ctor === undefined) return undefined
      try {
        audioContext = new Ctor()
      } catch {
        audioContext = undefined
      }
      return audioContext
    }

    /** A short two-tone chime when a new approval request arrives. */
    function playApprovalChime() {
      const ctx = ensureAudio()
      if (ctx === undefined) return
      const ring = () => {
        try {
          const now = ctx.currentTime + 0.02
          const master = ctx.createGain()
          master.gain.setValueAtTime(0.0001, now)
          master.gain.exponentialRampToValueAtTime(0.16, now + 0.02)
          master.gain.exponentialRampToValueAtTime(0.0001, now + 0.55)
          master.connect(ctx.destination)
          const tone = (freq, start) => {
            const osc = ctx.createOscillator()
            osc.type = 'sine'
            osc.frequency.setValueAtTime(freq, start)
            const gain = ctx.createGain()
            gain.gain.setValueAtTime(0.0001, start)
            gain.gain.exponentialRampToValueAtTime(1, start + 0.012)
            gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.26)
            osc.connect(gain)
            gain.connect(master)
            osc.start(start)
            osc.stop(start + 0.3)
          }
          tone(880, now)
          tone(1318.5, now + 0.16)
        } catch {
          /* audio devices may be missing; never break the board */
        }
      }
      if (ctx.state === 'running') {
        ring()
        return
      }
      try {
        const resumed = ctx.resume()
        if (resumed !== undefined && typeof resumed.then === 'function') resumed.then(ring).catch(() => {})
      } catch {
        /* ignore */
      }
    }

    /** Completion notice: a softer falling pair, so it is not mistaken for an approval. */
    function playCompletionChime() {
      const ctx = ensureAudio()
      if (ctx === undefined) return
      const ring = () => {
        try {
          const now = ctx.currentTime + 0.02
          const master = ctx.createGain()
          master.gain.setValueAtTime(0.0001, now)
          master.gain.exponentialRampToValueAtTime(0.09, now + 0.02)
          master.gain.exponentialRampToValueAtTime(0.0001, now + 0.7)
          master.connect(ctx.destination)
          const tone = (freq, start) => {
            const osc = ctx.createOscillator()
            osc.type = 'triangle'
            osc.frequency.setValueAtTime(freq, start)
            const gain = ctx.createGain()
            gain.gain.setValueAtTime(0.0001, start)
            gain.gain.exponentialRampToValueAtTime(1, start + 0.015)
            gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34)
            osc.connect(gain)
            gain.connect(master)
            osc.start(start)
            osc.stop(start + 0.36)
          }
          tone(659.25, now)
          tone(523.25, now + 0.2)
        } catch {
          /* audio devices may be missing; never break the board */
        }
      }
      if (ctx.state === 'running') {
        ring()
        return
      }
      try {
        const resumed = ctx.resume()
        if (resumed !== undefined && typeof resumed.then === 'function') resumed.then(ring).catch(() => {})
      } catch {
        /* ignore */
      }
    }

    const DONE_NOTIFY_KEY = 'dsh-radar:notify-done'
    const APPROVAL_NOTIFY_KEY = 'dsh-radar:notify-approval'
    function approvalNotifyEnabled() {
      try {
        return window.localStorage.getItem(APPROVAL_NOTIFY_KEY) !== '0'
      } catch {
        return true
      }
    }
    function doneNotifyEnabled() {
      try {
        return window.localStorage.getItem(DONE_NOTIFY_KEY) !== '0'
      } catch {
        return true
      }
    }

    /** Desktop-alert preferences: DND, per-workspace mute, minimum priority. */
    const ALERT_PREFS_KEY = 'dsh-radar:alert-prefs'
    const ALERT_PRIORITY_CHOICES = [
      { value: 5, labelKey: 'alertsPrioAll' },
      { value: 2, labelKey: 'alertsPrioTop2' },
      { value: 1, labelKey: 'alertsPrioTop1' },
    ]
    function readAlertPrefs() {
      const fallback = {
        dnd: false,
        muted: {},
        maxPriority: 5,
        focusNotify: false,
        webhookUrl: '',
        webhookEnabled: false,
        digest: false,
        budgets: {},
        burnTokens: 50_000,
      }
      try {
        const raw = window.localStorage.getItem(ALERT_PREFS_KEY)
        if (typeof raw !== 'string') return fallback
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object') return fallback
        const budgets = {}
        if (parsed.budgets !== null && typeof parsed.budgets === 'object') {
          for (const key of Object.keys(parsed.budgets)) {
            const value = parsed.budgets[key]
            if (typeof value === 'number' && Number.isFinite(value) && value > 0) budgets[key] = value
          }
        }
        return {
          dnd: parsed.dnd === true,
          muted: parsed.muted !== null && typeof parsed.muted === 'object' ? parsed.muted : {},
          maxPriority: typeof parsed.maxPriority === 'number' && parsed.maxPriority >= 1 && parsed.maxPriority <= 5
            ? parsed.maxPriority
            : 5,
          focusNotify: parsed.focusNotify === true,
          webhookUrl: typeof parsed.webhookUrl === 'string' ? parsed.webhookUrl.trim() : '',
          webhookEnabled: parsed.webhookEnabled === true,
          digest: parsed.digest === true,
          budgets,
          burnTokens: typeof parsed.burnTokens === 'number' && Number.isFinite(parsed.burnTokens) && parsed.burnTokens >= 0
            ? Math.floor(parsed.burnTokens)
            : 50_000,
        }
      } catch {
        return fallback
      }
    }
    function writeAlertPrefs(prefs) {
      try {
        window.localStorage.setItem(ALERT_PREFS_KEY, JSON.stringify(prefs))
      } catch {
        /* ignore */
      }
    }

    function storeNotifyFlag(key, on) {
      try {
        window.localStorage.setItem(key, on ? '1' : '0')
      } catch {
        /* ignore */
      }
    }

    /**
     * Watches approval requests and chimes for new ones. Renders nothing:
     * the old floating "request waiting" cards are gone on purpose.
     */
    function ApprovalAlert(props) {
      const { useSessionStatus } = props
      const statuses = useSessionStatus(state => state)
      const seen = useRef(new Set())
      const primed = useRef(false)
      const runningBySession = useRef(new Map())
      const doneAnnounced = useRef(new Set())
      useEffect(() => {
        if (statuses === undefined || typeof statuses.forEach !== 'function') return
        const current = new Set()
        statuses.forEach((status, id) => {
          if (status === undefined || status.pendingInteraction === undefined) return
          if (pendingKind(status) !== 'approval') return
          const key = status.pendingInteraction.key
          current.add(key !== undefined ? key : `${id}:approval`)
        })
        if (!primed.current) {
          primed.current = true
          seen.current = current
          return
        }
        for (const key of current) {
          if (seen.current.has(key)) continue
          if (approvalNotifyEnabled() && readAlertPrefs().dnd !== true) playApprovalChime()
          break
        }
        seen.current = current
      }, [statuses])
      // A session that just stopped running with unread completion gets one
      // softer notice. The first pass only records the baseline.
      useEffect(() => {
        if (statuses === undefined || typeof statuses.forEach !== 'function') return
        const previous = runningBySession.current
        const next = new Map()
        const finishedNow = []
        statuses.forEach((status, id) => {
          if (status === undefined) return
          const running = status.running === true
          next.set(id, running)
          if (previous.has(id) && previous.get(id) === true && running !== true && status.completionUnread === true) {
            finishedNow.push(id)
          }
        })
        runningBySession.current = next
        if (!doneNotifyEnabled() || readAlertPrefs().dnd === true || finishedNow.length === 0) return
        let chime = false
        for (const id of finishedNow) {
          if (doneAnnounced.current.has(id)) continue
          doneAnnounced.current.add(id)
          chime = true
        }
        if (chime) playCompletionChime()
      }, [statuses])

      // The AudioContext can start suspended until the first user gesture.
      useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
        const unlock = () => {
          const ctx = ensureAudio()
          if (ctx === undefined) return
          try {
            if (ctx.state === 'suspended') ctx.resume()
          } catch {
            /* ignore */
          }
        }
        document.addEventListener('pointerdown', unlock, { passive: true })
        document.addEventListener('keydown', unlock)
        return () => {
          document.removeEventListener('pointerdown', unlock)
          document.removeEventListener('keydown', unlock)
        }
      }, [])
      return null
    }

    function HeaderAction(props) {
      const { t, useSessions, useSessionStatus, openSidebar } = props
      if (typeof useSessions !== 'function' || typeof useSessionStatus !== 'function') return null
      const sessions = useSessions(state => state)
      const statuses = useSessionStatus(state => state)
      const waiting = useMemo(
        () => buildRows(sessions, statuses, { byId: {} }).filter(row => row.waiting).length,
        [sessions, statuses],
      )
      return h('button', {
        style: S.headerChip,
        title: `${t('navLabel')} · ${waiting}`,
        onClick: () => openSidebar(),
      },
      h(BoardIcon, { size: 14 }),
      waiting > 0 ? h('span', { style: S.headerBadge }, String(waiting)) : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* Cross-window reminders: permissions, badge, webhook, daily digest  */
    /* ------------------------------------------------------------------ */

    const WEBHOOK_ROUTE = '/plugins/dsh-radar/webhook'
    const DAILY_LEDGER_KEY = 'dsh-radar:daily-ledger'
    const DIGEST_DAY_KEY = 'dsh-radar:digest-day'
    const WEBHOOK_PROVIDERS = [
      { id: 'wecom', labelKey: 'webhookProviderWecom', hosts: ['qyapi.weixin.qq.com'] },
      { id: 'feishu', labelKey: 'webhookProviderFeishu', hosts: ['open.feishu.cn', 'open.larksuite.com'] },
      { id: 'dingtalk', labelKey: 'webhookProviderDingtalk', hosts: ['oapi.dingtalk.com'] },
    ]

    function webhookProviderOf(raw) {
      try {
        const text = typeof raw === 'string' ? raw.trim() : ''
        if (text === '') return ''
        const url = new URL(text)
        if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return ''
        const host = url.hostname.toLowerCase()
        for (const provider of WEBHOOK_PROVIDERS) {
          if (provider.hosts.indexOf(host) !== -1) return provider.id
        }
        return ''
      } catch {
        return ''
      }
    }

    function webhookProviderLabelKey(id) {
      for (const provider of WEBHOOK_PROVIDERS) {
        if (provider.id === id) return provider.labelKey
      }
      return ''
    }

    async function postAlertWebhook(raw, text) {
      const url = typeof raw === 'string' ? raw.trim() : ''
      if (url === '') return { ok: false, error: 'webhook url is empty' }
      if (typeof fetch !== 'function') return { ok: false, error: 'webhook delivery unavailable' }
      try {
        const response = await fetch(WEBHOOK_ROUTE, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ url, text: String(text || '') }),
        })
        let data
        try {
          data = await response.json()
        } catch {
          data = undefined
        }
        if (response.ok && data !== undefined && data !== null && data.ok === true) return { ok: true, error: '' }
        const error = data !== undefined && data !== null && typeof data.error === 'string' && data.error !== ''
          ? data.error
          : `HTTP ${response.status}`
        return { ok: false, error }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }

    function notificationPermissionOf() {
      if (typeof Notification !== 'function' || Notification === null) return 'unsupported'
      try {
        const permission = Notification.permission
        return permission === 'granted' || permission === 'denied' || permission === 'default' ? permission : 'default'
      } catch {
        return 'unsupported'
      }
    }

    async function requestNotificationPermission() {
      if (typeof Notification !== 'function' || Notification === null) return 'unsupported'
      try {
        if (Notification.permission === 'granted' || Notification.permission === 'denied') return Notification.permission
        if (typeof Notification.requestPermission !== 'function') return notificationPermissionOf()
        const result = await Notification.requestPermission()
        return typeof result === 'string' ? result : notificationPermissionOf()
      } catch {
        return notificationPermissionOf()
      }
    }

    function syncAppBadge(count) {
      try {
        if (typeof navigator === 'undefined' || navigator === null) return
        const value = Math.max(0, Math.floor(Number(count) || 0))
        if (value > 0) {
          if (typeof navigator.setAppBadge !== 'function') return
          const pending = navigator.setAppBadge(value)
          if (pending !== undefined && pending !== null && typeof pending.catch === 'function') pending.catch(() => {})
        } else {
          if (typeof navigator.clearAppBadge !== 'function') return
          const pending = navigator.clearAppBadge()
          if (pending !== undefined && pending !== null && typeof pending.catch === 'function') pending.catch(() => {})
        }
      } catch {
        /* Badging API is optional; the title badge still works */
      }
    }

    function alertDayKey(date) {
      const value = date instanceof Date ? date : new Date(date)
      const year = value.getFullYear()
      const month = String(value.getMonth() + 1).padStart(2, '0')
      const day = String(value.getDate()).padStart(2, '0')
      return `${year}-${month}-${day}`
    }

    function alertTodayKey(now = Date.now()) {
      return alertDayKey(new Date(now))
    }

    function alertYesterdayKey(now = Date.now()) {
      const date = new Date(now)
      return alertDayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1))
    }

    function readDailyLedger() {
      try {
        const raw = window.localStorage.getItem(DAILY_LEDGER_KEY)
        if (typeof raw !== 'string') return {}
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
        const ledger = {}
        for (const key of Object.keys(parsed)) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue
          const value = parsed[key]
          if (typeof value === 'number' && Number.isFinite(value) && value > 0) ledger[key] = Math.floor(value)
        }
        return ledger
      } catch {
        return {}
      }
    }

    function recordDailyDone(count = 1, now = Date.now()) {
      const ledger = readDailyLedger()
      const increment = Math.max(0, Math.floor(Number(count) || 0))
      if (increment > 0) {
        const key = alertTodayKey(now)
        ledger[key] = (ledger[key] || 0) + increment
        const kept = Object.keys(ledger).sort().slice(-14)
        const pruned = {}
        for (const day of kept) pruned[day] = ledger[day]
        try {
          window.localStorage.setItem(DAILY_LEDGER_KEY, JSON.stringify(pruned))
        } catch {
          /* storage may be unavailable; the digest still has finished markers */
        }
        return pruned
      }
      return ledger
    }

    function dailyDoneOn(dayKey) {
      const value = readDailyLedger()[dayKey]
      return typeof value === 'number' ? value : 0
    }

    function finishedDoneOn(dayKey, finished) {
      if (finished === null || typeof finished !== 'object') return 0
      const parts = String(dayKey).split('-').map(Number)
      if (parts.length !== 3 || parts.some(part => !Number.isFinite(part))) return 0
      const start = new Date(parts[0], parts[1] - 1, parts[2]).getTime()
      const end = new Date(parts[0], parts[1] - 1, parts[2] + 1).getTime()
      let count = 0
      for (const value of Object.values(finished)) {
        if (typeof value === 'number' && value >= start && value < end) count += 1
      }
      return count
    }

    function yesterdayDoneCount(now, finished) {
      if (typeof now !== 'number' || !Number.isFinite(now)) return 0
      const key = alertYesterdayKey(now)
      return Math.max(dailyDoneOn(key), finishedDoneOn(key, finished))
    }

    function digestDeliveredOn(dayKey) {
      try {
        return window.localStorage.getItem(DIGEST_DAY_KEY) === dayKey
      } catch {
        return false
      }
    }

    function markDigestDelivered(dayKey) {
      try {
        window.localStorage.setItem(DIGEST_DAY_KEY, dayKey)
      } catch {
        /* ignore */
      }
    }

    const digestInFlight = new Set()
    function claimDigestDay(dayKey) {
      if (digestInFlight.has(dayKey)) return false
      digestInFlight.add(dayKey)
      return true
    }
    function releaseDigestDay(dayKey) {
      digestInFlight.delete(dayKey)
    }

    function alertWindowHidden() {
      return !(typeof document !== 'undefined' && document.hidden === false)
    }

    /* ---------------------------------------------------------------- */
    /* Plugin                                                           */
    /* ---------------------------------------------------------------- */

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const locale = ctx.get('locale')
        const bound = locale !== undefined && typeof locale.bind === 'function' ? locale.bind(NS) : key => key
        if (locale !== undefined && typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, DICTS), 'radar: dictionaries')
        }

        const openSession = sessionId => {
          try {
            const workspace = ctx.get('uiWorkspace')
            if (workspace !== undefined && typeof workspace.openSession === 'function') {
              workspace.openSession(sessionId)
              return
            }
          } catch {
            /* not mounted yet — fall through */
          }
          try {
            const sessions = ctx.get('sessions')
            if (sessions !== undefined && typeof sessions.open === 'function') {
              sessions.open(sessionId)
              return
            }
          } catch {
            /* no client session face */
          }
          if (ctx.layout !== undefined && typeof ctx.layout.selectPanel === 'function') {
            ctx.layout.selectPanel(null)
          }
        }

        const openPage = () => {
          try {
            const layout = ctx.get('layout')
            if (layout !== undefined && typeof layout.selectPanel === 'function') {
              layout.selectPanel(PANEL_ID)
              return true
            }
          } catch {
            /* layout service not mounted yet */
          }
          try {
            if (ctx.layout !== undefined && typeof ctx.layout.selectPanel === 'function') {
              ctx.layout.selectPanel(PANEL_ID)
              return true
            }
          } catch {
            /* no layout face */
          }
          return false
        }

        const readBoardOn = () => {
          try {
            if (typeof window === 'undefined' || window.localStorage === undefined) return null
            const raw = window.localStorage.getItem(BOARD_ON_KEY)
            return raw === '1' ? true : raw === '0' ? false : null
          } catch {
            return null
          }
        }
        const writeBoardOn = on => {
          try {
            if (typeof window === 'undefined' || window.localStorage === undefined) return
            window.localStorage.setItem(BOARD_ON_KEY, on ? '1' : '0')
          } catch {
            /* storage may be unavailable */
          }
        }

        const openSidebar = () => {
          writeBoardOn(true)
          try {
            const right = ctx.get('sidebarRight')
            if (right !== undefined && typeof right.openTab === 'function') {
              right.openTab(SIDEBAR_TAB_KIND)
              return true
            }
          } catch {
            /* sidebar-right bundle not loaded */
          }
          // Without a right Sidebar the same board is still reachable: fall back
          // to the full page rather than doing nothing.
          return openPage()
        }

        // The right Sidebar accepts one tab type per id/kind. Register lazily so a
        // profile without the sidebar-right bundle simply gets no tab.
        try {
          ctx.inject(['sidebarRightTabs'], scope => {
            const register = () => scope.sidebarRightTabs.register({
              id: SIDEBAR_TAB_ID,
              kind: SIDEBAR_TAB_KIND,
              priority: 'extension',
              title: () => bound('navLabel'),
              guide: [{
                id: 'radar.guide',
                order: 60,
                title: () => bound('title'),
                description: () => bound('guideHint'),
                icon: BoardIcon,
              }],
            })
            if (typeof scope.effect === 'function') scope.effect(register, 'radar: sidebar tab type')
            else register()
          })
        } catch {
          /* runtime without ctx.inject */
        }

        // DSH keeps each session's right-Sidebar layout separately, so a tab
        // opened in one session would be missing after switching sessions.
        // One global preference (`dsh-radar:board-on`) plus the sidebar's
        // `mounted` / `openTabs` observables keep the board in every session
        // once the user turned it on, and leave it off after they close it.
        try {
          ctx.inject(['sidebarRight'], scope => {
            const right = scope.sidebarRight !== undefined ? scope.sidebarRight : ctx.get('sidebarRight')
            if (right === undefined || right === null || right.mounted === undefined || typeof right.openTab !== 'function') return
            let knownSession
            let knownHad = false
            let ensureTimer = 0
            let attempts = 0

            const hasBoard = sessionId => {
              if (sessionId === undefined || sessionId === null) return false
              try {
                const list = right.openTabs !== undefined && typeof right.openTabs.getSnapshot === 'function'
                  ? right.openTabs.getSnapshot()
                  : []
                return (list || []).some(tab => tab.sessionId === sessionId && tab.kind === SIDEBAR_TAB_KIND)
              } catch {
                return false
              }
            }

            const stopEnsure = () => {
              if (ensureTimer) {
                try { window.clearTimeout(ensureTimer) } catch { /* no timers */ }
                ensureTimer = 0
              }
            }

            const ensure = () => {
              ensureTimer = 0
              const sessionId = right.mounted.getSnapshot()
              if (sessionId === undefined || sessionId === null) return
              if (readBoardOn() !== true || hasBoard(sessionId)) return
              attempts += 1
              try {
                right.openTab(SIDEBAR_TAB_KIND)
              } catch {
                // A freshly switched-to session's Seat may not have adopted its
                // store yet; retry briefly until it does (or the session changes).
                if (attempts < 40) {
                  try { ensureTimer = window.setTimeout(ensure, 60) } catch { /* no timers */ }
                }
              }
            }

            const sync = () => {
              const sessionId = right.mounted.getSnapshot()
              const had = hasBoard(sessionId)
              if (sessionId !== knownSession) {
                knownSession = sessionId
                knownHad = had
                attempts = 0
                stopEnsure()
                if (sessionId !== undefined && sessionId !== null) {
                  if (readBoardOn() === null && had) writeBoardOn(true)
                  if (readBoardOn() === true) ensure()
                }
                return
              }
              if (knownHad && !had) writeBoardOn(false)               // user closed the board
              else if (!knownHad && had) writeBoardOn(true)          // opened from the Sidebar guide page
              knownHad = had
            }

            if (typeof scope.effect === 'function') {
              scope.effect(() => {
                const offMounted = typeof right.mounted.subscribe === 'function' ? right.mounted.subscribe(sync) : null
                const offTabs = right.openTabs !== undefined && typeof right.openTabs.subscribe === 'function' ? right.openTabs.subscribe(sync) : null
                sync()
                return () => {
                  stopEnsure()
                  if (typeof offMounted === 'function') offMounted()
                  if (typeof offTabs === 'function') offTabs()
                }
              }, 'radar: sidebar session sync')
            } else {
              sync()
            }
          })
        } catch {
          /* runtime without sidebarRight or ctx.inject */
        }

        // The board lives in the right Sidebar as a tab, opened from the
        // Session header chip (or the Sidebar's guide page). Nothing floats and
        // nothing occupies the left sidebar; `main` stays as the full page the
        // chip falls back to when the right Sidebar is unavailable. A pending
        // approval request rings instead of showing a floating card.
        const mount = (slot, register) => {
          try {
            ctx.slots.inject(slot, register)
          } catch (error) {
            // A future DSH may rename slots; keep the rest of the plugin alive.
            console.warn('[dsh-radar] cannot mount into', slot, error)
          }
        }

        mount('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'radar',
          order: 90,
          locale: NS,
          inject: () => ({ openSidebar }),
        }, HeaderAction))
        mount('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ openSession }),
        }, BoardPage))
        mount('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: SIDEBAR_TAB_ID,
          locale: NS,
          inject: () => ({ openSession }),
        }, BoardPage))
        mount('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'radar-approval-menu',
          order: 55,
          locale: NS,
        }, ApprovalMenuOverlay))
        mount('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'radar-approval-alert',
          order: 80,
          locale: NS,
        }, ApprovalAlert))
      },
    }
  },
})
