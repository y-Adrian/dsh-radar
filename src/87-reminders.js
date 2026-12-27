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
