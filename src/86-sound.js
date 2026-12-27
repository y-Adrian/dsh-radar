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
