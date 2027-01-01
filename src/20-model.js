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
