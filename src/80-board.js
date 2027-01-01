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
