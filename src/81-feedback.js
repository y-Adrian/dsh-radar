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
