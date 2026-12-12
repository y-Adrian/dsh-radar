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
