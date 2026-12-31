    /* ---------------------------------------------------------------- */
    /* Feedback dialog: email-first, GitHub forms as a secondary route  */
    /* ---------------------------------------------------------------- */

    const FEEDBACK_COPY_MS = 1800

    function feedbackMailto(subject, body, email) {
      const to = typeof email === 'string' && email !== '' ? email : FEEDBACK_EMAIL
      const normalized = String(body === undefined || body === null ? '' : body).replace(/\r?\n/g, '\r\n')
      return `mailto:${to}?subject=${encodeURIComponent(String(subject === undefined || subject === null ? '' : subject))}&body=${encodeURIComponent(normalized)}`
    }

    function feedbackSubjectFor(kind, t, version) {
      const key = kind === 'idea' ? 'feedbackSubjectIdea' : 'feedbackSubjectBug'
      return String(t(key)).replace('{version}', String(version === undefined ? RADAR_VERSION : version))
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
      const kind = source.kind === 'idea' ? 'idea' : 'bug'
      const t = source.t
      const lines = [`[${t(kind === 'idea' ? 'feedbackKindIdea' : 'feedbackKindBug')}]`]
      const message = String(source.message === undefined || source.message === null ? '' : source.message).trim()
      if (message !== '') lines.push('', message)
      const contact = String(source.contact === undefined || source.contact === null ? '' : source.contact).trim()
      if (contact !== '') lines.push('', `${t('feedbackContactField')}: ${contact}`)
      if (source.includeDiagnostics !== false) {
        const diagnostics = String(source.diagnostics === undefined || source.diagnostics === null ? '' : source.diagnostics)
        if (diagnostics !== '') lines.push('', `--- ${t('feedbackDiagnostics')} ---`, diagnostics)
      }
      return lines.join('\n')
    }

    async function copyFeedbackText(text) {
      try {
        if (typeof navigator !== 'undefined' && navigator !== null && navigator.clipboard !== undefined && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch {
        /* fall through to the legacy path below */
      }
      try {
        if (typeof document !== 'undefined' && document !== null && document.body !== undefined && document.body !== null && typeof document.createElement === 'function') {
          const area = document.createElement('textarea')
          area.value = text
          if (typeof area.setAttribute === 'function') area.setAttribute('readonly', '')
          if (area.style !== undefined) {
            area.style.position = 'fixed'
            area.style.top = '-9999px'
            area.style.opacity = '0'
          }
          document.body.appendChild(area)
          if (typeof area.select === 'function') area.select()
          const ok = typeof document.execCommand === 'function' && document.execCommand('copy') === true
          document.body.removeChild(area)
          if (ok) return true
        }
      } catch {
        /* clipboard unavailable */
      }
      return false
    }

    function FeedbackDialog(props) {
      const { t, onClose } = props
      const activeKind = props.kind === 'idea' ? 'idea' : 'bug'
      const [message, setMessage] = useState('')
      const [contact, setContact] = useState('')
      const [includeDiagnostics, setIncludeDiagnostics] = useState(true)
      const [copied, setCopied] = useState('')
      const [env] = useState(readFeedbackEnvironment)
      const areaRef = useRef(null)
      const timerRef = useRef(0)

      const diagnostics = feedbackDiagnosticsText(t, env)
      const subject = feedbackSubjectFor(activeKind, t, RADAR_VERSION)
      const body = buildFeedbackBody({ kind: activeKind, message, contact, includeDiagnostics, diagnostics, t })
      const mailto = feedbackMailto(subject, body)
      const canSend = message.trim() !== ''
      const bugUrl = `${ISSUE_BASE}?template=bug_report.yml&version=${encodeURIComponent(RADAR_VERSION)}`
      const ideaUrl = `${ISSUE_BASE}?template=feature_request.yml&version=${encodeURIComponent(RADAR_VERSION)}`

      useEffect(() => {
        try {
          if (areaRef.current !== null && typeof areaRef.current.focus === 'function') areaRef.current.focus()
        } catch {
          /* focus is best-effort */
        }
        const onKey = event => {
          if (event !== null && event !== undefined && event.key === 'Escape') {
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
            if (typeof onClose === 'function') onClose()
          }
        }
        if (typeof window !== 'undefined' && window !== null && typeof window.addEventListener === 'function') window.addEventListener('keydown', onKey)
        return () => {
          if (typeof window !== 'undefined' && window !== null && typeof window.removeEventListener === 'function') window.removeEventListener('keydown', onKey)
          if (timerRef.current !== 0) {
            clearTimeout(timerRef.current)
            timerRef.current = 0
          }
        }
      }, [])

      const copy = value => {
        const finish = success => {
          setCopied(success ? (value === FEEDBACK_EMAIL ? 'email' : 'body') : 'failed')
          if (!success) {
            try {
              if (typeof window !== 'undefined' && window !== null && typeof window.prompt === 'function') window.prompt(t('feedbackCopy'), value)
            } catch {
              /* no prompt available */
            }
          }
          if (timerRef.current !== 0) clearTimeout(timerRef.current)
          timerRef.current = setTimeout(() => {
            setCopied('')
            timerRef.current = 0
          }, FEEDBACK_COPY_MS)
        }
        copyFeedbackText(value).then(finish).catch(() => finish(false))
      }

      const switchKind = next => {
        if (next === activeKind) return
        setCopied('')
        if (typeof props.onKind === 'function') props.onKind(next)
      }

      const node = h('div', {
        style: S.feedbackOverlay,
        onClick: () => {
          if (typeof onClose === 'function') onClose()
        },
      },
        h('div', {
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': t('feedbackTitle'),
          'data-feedback-dialog': 'true',
          'data-feedback-kind': activeKind,
          style: S.feedbackDialog,
          onClick: event => {
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
          },
        },
          h('div', { style: S.feedbackHead },
            h('h3', { style: S.feedbackTitle }, t('feedbackTitle')),
            h('button', {
              type: 'button',
              style: S.feedbackClose,
              title: t('feedbackClose'),
              'aria-label': t('feedbackClose'),
              onClick: onClose,
            }, '\u00d7'),
          ),
          h('p', { style: S.feedbackIntro }, t('feedbackIntro')),
          h('div', { style: S.feedbackEmailRow },
            h('span', { style: S.feedbackEmailLabel }, t('feedbackEmailLabel')),
            h('a', { href: `mailto:${FEEDBACK_EMAIL}`, style: S.feedbackEmailLink }, FEEDBACK_EMAIL),
            h('button', {
              type: 'button',
              style: S.feedbackMiniButton,
              onClick: () => copy(FEEDBACK_EMAIL),
            }, t('feedbackCopyEmail')),
          ),
          h('div', { style: S.feedbackKinds, role: 'group', 'aria-label': t('feedbackTitle') },
            h('button', {
              type: 'button',
              'aria-pressed': activeKind === 'bug' ? 'true' : 'false',
              style: { ...S.feedbackKind, ...(activeKind === 'bug' ? S.feedbackKindActive : null) },
              onClick: () => switchKind('bug'),
            }, t('feedbackKindBug')),
            h('button', {
              type: 'button',
              'aria-pressed': activeKind === 'idea' ? 'true' : 'false',
              style: { ...S.feedbackKind, ...(activeKind === 'idea' ? S.feedbackKindActive : null) },
              onClick: () => switchKind('idea'),
            }, t('feedbackKindIdea')),
          ),
          h('div', { style: S.feedbackLabel }, t('feedbackDescriptionLabel')),
          h('textarea', {
            ref: areaRef,
            rows: 5,
            value: message,
            placeholder: t(activeKind === 'idea' ? 'feedbackPlaceholderIdea' : 'feedbackPlaceholderBug'),
            'aria-label': t('feedbackDescriptionLabel'),
            style: S.feedbackTextarea,
            onChange: event => {
              setMessage(event.target.value)
              if (copied !== '') setCopied('')
            },
          }),
          h('div', { style: S.feedbackLabel }, t('feedbackContactLabel')),
          h('input', {
            type: 'text',
            value: contact,
            placeholder: t('feedbackContactPlaceholder'),
            'aria-label': t('feedbackContactLabel'),
            style: S.feedbackInput,
            onChange: event => setContact(event.target.value),
          }),
          h('label', { style: S.feedbackCheckRow },
            h('input', {
              type: 'checkbox',
              checked: includeDiagnostics,
              onChange: event => setIncludeDiagnostics(event.target.checked === true),
            }),
            h('span', null, t('feedbackDiagnostics')),
          ),
          h('div', { style: S.feedbackHint }, t('feedbackDiagnosticsHint')),
          includeDiagnostics ? h('pre', { style: S.feedbackDiagnosticsBox }, diagnostics) : null,
          h('div', { style: S.feedbackActions },
            canSend
              ? h('a', { href: mailto, style: S.feedbackPrimary, title: t('feedbackMailHint') }, t('feedbackSendEmail'))
              : h('span', { 'aria-disabled': 'true', style: { ...S.feedbackPrimary, ...S.feedbackDisabled } }, t('feedbackSendEmail')),
            h('button', {
              type: 'button',
              disabled: !canSend,
              style: { ...S.feedbackButton, ...(canSend ? null : S.feedbackDisabled) },
              onClick: () => copy(body),
            }, t('feedbackCopy')),
          ),
          copied === '' ? null : h('div', {
            role: 'status',
            style: copied === 'failed' ? S.feedbackError : S.feedbackStatus,
          }, copied === 'body' ? t('feedbackCopied') : copied === 'email' ? t('feedbackEmailCopied') : t('feedbackCopyFailed')),
          canSend ? null : h('div', { style: S.feedbackHint }, t('feedbackEmptyHint')),
          h('div', { style: S.feedbackHint }, t('feedbackMailHint')),
          h('div', { style: S.feedbackGithub },
            h('span', null, t('feedbackGithubHint')),
            h('a', { href: bugUrl, target: '_blank', rel: 'noopener noreferrer', style: S.feedbackLink }, t('feedbackGithubBug')),
            h('span', null, '\u00b7'),
            h('a', { href: ideaUrl, target: '_blank', rel: 'noopener noreferrer', style: S.feedbackLink }, t('feedbackGithubIdea')),
          ),
        ),
      )
      if (createPortal !== null && typeof document !== 'undefined' && document !== null && document.body !== null && document.body !== undefined) {
        return createPortal(node, document.body)
      }
      return node
    }
