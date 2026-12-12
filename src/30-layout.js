    /* ---------------------------------------------------------------- */
    /* CFS-inspired ordering                                            */
    /* ---------------------------------------------------------------- */

    const SCHED_KEY = 'dsh-session-board:sched'
    const ZOOM_KEY = 'dsh-session-board:zoom'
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

    /* ---------------------------------------------------------------- */
    /* Kanban view (borrowed from Vibe Kanban's session board)          */
    /* ---------------------------------------------------------------- */

    const KANBAN_KEY = 'dsh-session-board:kanban'
    const COLLAPSE_KEY = 'dsh-session-board:collapsed'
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
