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
