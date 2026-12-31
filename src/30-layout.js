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
