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
