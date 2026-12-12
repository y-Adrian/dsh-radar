    function openApprovalMenu(approval, row, target) {
      const rect = target !== null && target !== undefined && typeof target.getBoundingClientRect === 'function'
        ? target.getBoundingClientRect()
        : { left: 0, top: 0, right: 0, bottom: 0, width: 0 }
      window.dispatchEvent(new CustomEvent(MENU_EVENT, {
        detail: {
          approval,
          sessionId: row.id,
          sessionTitle: row.title,
          anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
          anchorElement: target,
        },
      }))
    }

    /**
     * One pending approval as a queue entry. It renders right after its
     * Session, so the blocking request sits where that Session sits in the
     * schedule; clicking it opens the detail menu.
     */
    function ApprovalEntry(props) {
      const { t, row, approval } = props
      const [busy, setBusy] = useState('')
      const [failure, setFailure] = useState('')
      const [hovered, setHovered] = useState(false)
      const [described, setDescribed] = useState(null)
      const reason = approvalReason(t, approval)
      const rawReason = typeof approval.reason === 'string' ? approval.reason : ''
      const escalation = escalationMode(rawReason) !== '' ? escalationMode(rawReason) : (described !== null ? described.escalation : '')
      const toolName = approval.toolName || ''
      const sessionId = approval.sessionId !== undefined ? approval.sessionId : row.id
      useEffect(() => {
        const callId = approval.callId
        if (typeof callId !== 'string' || callId === '') return undefined
        let alive = true
        setDescribed(null)
        void cachedToolCall(String(sessionId), callId).then(detail => {
          if (!alive || detail === null) return
          setDescribed(describeToolCall(t, toolName, detail.arguments))
        })
        return () => { alive = false }
      }, [approval.callId, sessionId, toolName])
      const open = event => openApprovalMenu(approval, row, event.currentTarget)
      const answer = async (outcome, event) => {
        if (event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
        if (busy !== '') return
        setBusy(outcome)
        setFailure('')
        try {
          await approval.answer(outcome)
        } catch (error) {
          setFailure(error instanceof Error ? error.message : String(error))
          setBusy('')
        }
      }
      const noteField = described !== null
        ? described.fields.find(field => field.label === t('approvalFieldDescription'))
        : undefined
      const leftoverResources = described !== null
        ? described.resources.filter(value => !described.summary.includes(value))
        : []
      const resourcesLine = described !== null && leftoverResources.length > 0
        ? h('div', { style: S.approvalNote, title: leftoverResources.join('\n') }, `${t('approvalResourceLabel')}${t('labelSeparator')}${clipText(leftoverResources.join('、'), 120)}`)
        : null
      const permissionWithMode = escalation !== ''
        ? `${t('permSandbox')} → ${escalationModeLabel(t, escalation)}`
        : (described !== null && (described.capability !== '' || described.permission !== '') ? (described.capability !== '' ? described.capability : described.permission) : '')
      const escalationPath = escalation !== '' ? escalationTarget(rawReason) : ''
      const permissionLine = permissionWithMode !== '' ? permissionWithMode : t('permOther')
      const action = (outcome, label, style) => h('button', {
        style: { ...S.approvalAction, ...style },
        disabled: busy !== '',
        title: label,
        onClick: event => { void answer(outcome, event) },
        onKeyDown: event => event.stopPropagation(),
      }, busy === outcome ? t('approvalBusy') : label)
      return h('div', {
        style: { ...S.approvalEntry, ...(hovered ? S.approvalHover : null) },
        title: t('approvalOpenHint'),
        onClick: open,
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
      },
      h('div', { style: S.approvalTop },
        h('span', { style: { ...S.statusPill, ...STATUS_STYLE.danger }, title: t('statusApprovalTitle') }, t('statusApproval')),
        h('span', { style: S.approvalTool, title: approval.toolName || t('approvalFallbackTool') }, approval.toolName || t('approvalFallbackTool')),
        h('div', { style: S.approvalActions },
          action('rejected', t('approvalReject'), S.approvalRejectButton),
          action('allowed-once', t('approvalAllow'), S.approvalAllowButton),
        ),
      ),
      described !== null && described.summary !== ''
        ? h('div', { style: S.approvalRequest, title: described.summary }, described.summary)
        : (reason !== '' ? h('div', { style: S.approvalReason }, reason) : null),
      described !== null || escalation !== ''
        ? h('div', { style: S.approvalNote }, `${t('approvalFieldPermission')}${t('labelSeparator')}${permissionLine}`)
        : null,
      resourcesLine,
      escalationPath !== ''
        ? h('div', { style: S.approvalNote, title: escalationPath }, `${t('escalationTarget')}${t('labelSeparator')}${escalationPath}`)
        : null,
      escalation !== ''
        ? h('div', { style: S.approvalNote }, t('escalationExplain'))
        : null,
      described !== null && described.summary !== '' && reason !== '' && reason !== toolName && !described.summary.includes(reason)
        ? h('div', { style: S.approvalReason, title: reason }, `${t('approvalReasonLabel')}${t('labelSeparator')}${reason}`)
        : null,
      noteField !== undefined ? h('div', { style: S.approvalNote }, noteField.value) : null,
      failure !== '' ? h('div', { style: S.approvalFailure }, `${t('approvalFailed')} ${failure}`) : null,
      )
    }

    /**
     * Floating approval menu: details plus the single decision this request
     * accepts. Root-scoped overlay so the narrow right Sidebar cannot clip it.
     */
    function ApprovalMenuOverlay(props) {
      const { t } = props
      const [menu, setMenu] = useState(null)
      const [detail, setDetail] = useState({ phase: 'idle' })
      const [busy, setBusy] = useState(false)
      const [failure, setFailure] = useState('')
      const [showRaw, setShowRaw] = useState(false)
      const panelRef = useRef(null)
      const menuRef = useRef(null)

      useEffect(() => {
        const show = event => {
          if (event === null || typeof event !== 'object' || event.detail === undefined) return
          const next = event.detail
          // Re-clicking the same entry keeps the open menu (and its detail).
          if (menuRef.current !== null && menuRef.current.approval === next.approval) return
          menuRef.current = next
          setFailure('')
          setBusy(false)
          setShowRaw(false)
          setDetail({ phase: 'idle' })
          setMenu(next)
        }
        const close = () => {
          menuRef.current = null
          setMenu(null)
        }
        window.addEventListener(MENU_EVENT, show)
        window.addEventListener(MENU_CLOSE_EVENT, close)
        return () => {
          window.removeEventListener(MENU_EVENT, show)
          window.removeEventListener(MENU_CLOSE_EVENT, close)
        }
      }, [])

      useEffect(() => {
        if (menu === null) return undefined
        const callId = menu.approval.callId
        if (typeof callId !== 'string' || callId === '') {
          setDetail({ phase: 'none' })
          return undefined
        }
        let cancelled = false
        setDetail({ phase: 'loading' })
        requestToolCall(menu.sessionId, callId)
          .then(value => {
            if (cancelled) return
            setDetail(value === null ? { phase: 'none' } : { phase: 'ready', value })
          })
          .catch(error => {
            if (!cancelled) {
              setDetail({ phase: 'error', error: error instanceof Error ? error.message : String(error) })
            }
          })
        return () => { cancelled = true }
      }, [menu])

      // Answering elsewhere settles the request; drop the menu with it.
      useEffect(() => {
        if (menu === null) return undefined
        const timer = setInterval(() => {
          if (menu.approval.answerable !== true) {
            menuRef.current = null
            setMenu(null)
          }
        }, 1_000)
        return () => clearInterval(timer)
      }, [menu])

      useEffect(() => {
        if (menu === null) return undefined
        const outside = event => {
          const panel = panelRef.current
          if (panel !== null && event.target instanceof Node && panel.contains(event.target)) return
          const anchorElement = menu.anchorElement
          if (anchorElement instanceof Node && anchorElement.contains(event.target)) return
          menuRef.current = null
          setMenu(null)
        }
        const escape = event => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          menuRef.current = null
          setMenu(null)
        }
        // Keep Tab inside the dialog: the menu floats over the whole shell, so
        // focus escaping behind it would be a keyboard dead end.
        const trapTab = event => {
          if (event.key !== 'Tab') return
          const panel = panelRef.current
          if (panel === null || typeof panel.querySelectorAll !== 'function') return
          const nodes = Array.from(panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
            .filter(node => node.disabled !== true && node.tabIndex !== -1)
          if (nodes.length === 0) { event.preventDefault(); return }
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          const active = typeof document !== 'undefined' ? document.activeElement : null
          if (event.shiftKey && (active === first || active === panel)) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus() }
        }
        document.addEventListener('pointerdown', outside, true)
        document.addEventListener('keydown', escape, true)
        document.addEventListener('keydown', trapTab, true)
        return () => {
          document.removeEventListener('pointerdown', outside, true)
          document.removeEventListener('keydown', escape, true)
          document.removeEventListener('keydown', trapTab, true)
        }
      }, [menu])

      // Move focus into the dialog once it is on screen.
      useEffect(() => {
        if (menu === null) return
        const panel = panelRef.current
        if (panel !== null && typeof panel.focus === 'function') {
          try { panel.focus() } catch { /* detached */ }
        }
      }, [menu])

      if (menu === null) return null

      const answer = async outcome => {
        if (busy) return
        setBusy(true)
        setFailure('')
        try {
          await menu.approval.answer(outcome)
          menuRef.current = null
          setMenu(null)
        } catch (error) {
          setFailure(error instanceof Error ? error.message : String(error))
          if (menu.approval.answerable !== true) {
            menuRef.current = null
            setMenu(null)
          }
        } finally {
          setBusy(false)
        }
      }

      const anchor = menu.anchor
      const width = Math.min(320, Math.max(220, window.innerWidth - 24))
      const estimate = 300
      const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))
      const top = anchor.bottom + estimate < window.innerHeight
        ? anchor.bottom + 8
        : Math.max(8, anchor.top - estimate - 8)
      const toolName = menu.approval.toolName || (detail.phase === 'ready' ? detail.value.name : '')
      const described = detail.phase === 'ready'
        ? describeToolCall(t, toolName, detail.value.arguments)
        : { summary: '', fields: [], permission: '', capability: '', resources: [], escalation: '' }
      const menuReasonRaw = menu !== null && typeof menu.approval.reason === 'string' ? menu.approval.reason : ''
      const menuEscalation = escalationMode(menuReasonRaw) !== '' ? escalationMode(menuReasonRaw) : described.escalation
      const menuEscalationPath = menuEscalation !== '' ? escalationTarget(menuReasonRaw) : ''
      const rawText = detail.phase === 'ready' ? clipText(formatToolArguments(detail.value.arguments), 1_600) : ''
      const reason = approvalReason(t, menu.approval)

      return h('div', {
        ref: panelRef,
        tabIndex: -1,
        style: { ...S.menu, left: `${left}px`, top: `${top}px`, width: `${width}px` },
        role: 'dialog',
        'aria-label': t('approvalTitle'),
      },
      h('div', { style: S.menuHead },
        h('span', { style: { ...S.statusPill, ...STATUS_STYLE.danger }, title: t('statusApprovalTitle') }, t('statusApproval')),
        h('span', { style: S.menuTool }, menu.approval.toolName || t('approvalFallbackTool')),
      ),
      h('div', { style: S.menuBody },
        h('div', { style: S.menuSession }, `${t('approvalSession')} · ${menu.sessionTitle}`),
        reason !== '' ? h('div', { style: S.menuReason }, reason) : null,
        detail.phase === 'loading'
          ? h('div', { style: S.menuMuted }, t('approvalLoading'))
          : detail.phase === 'none'
            ? h('div', { style: S.menuMuted }, t('approvalNoArgs'))
            : detail.phase === 'error'
              ? h('div', { style: S.menuMuted }, `${t('approvalArgsError')} ${detail.error}`)
              : h(React.Fragment, null,
                described.summary !== '' ? h('div', { style: S.menuSummary }, described.summary) : null,
                described.permission !== '' || described.capability !== '' || menuEscalation !== ''
                  ? h('div', { style: S.menuPermission }, `${t('approvalFieldPermission')}${t('labelSeparator')}${menuEscalation !== '' ? `${t('permSandbox')} → ${escalationModeLabel(t, menuEscalation)}` : (described.capability !== '' ? described.capability : described.permission)}`)
                  : null,
                menuEscalationPath !== ''
                  ? h('div', { style: S.menuMuted }, `${t('escalationTarget')}${t('labelSeparator')}${menuEscalationPath}`)
                  : null,
                menuEscalation !== ''
                  ? h('div', { style: S.menuMuted }, t('escalationExplain'))
                  : null,
                described.resources.length > 0
                  ? h('div', { style: S.menuFields }, described.resources.map((value, index) => h('div', {
                    key: `resource:${index}`,
                    style: S.menuField,
                  },
                  h('span', { style: S.menuFieldLabel }, t('approvalResourceLabel')),
                  h('span', { style: { ...S.menuFieldValue, ...S.menuFieldMono } }, value),
                  )))
                  : null,
                described.fields.length > 0
                  ? h('div', { style: S.menuFields }, described.fields.map((field, index) => h('div', {
                    key: `${index}:${field.label}`,
                    style: S.menuField,
                  },
                  h('span', { style: S.menuFieldLabel }, field.label),
                  h('span', { style: field.mono ? { ...S.menuFieldValue, ...S.menuFieldMono } : S.menuFieldValue }, field.value),
                  )))
                  : detail.phase === 'ready' && rawText !== ''
                    ? h('pre', { style: S.menuArgs }, clipText(rawText, 600))
                    : h('div', { style: S.menuMuted }, t('approvalNoArgs')),
                detail.phase === 'ready' && rawText !== '' && showRaw === true
                  ? h('pre', { style: S.menuArgs }, rawText)
                  : null,
                ),
      ),
      failure !== '' ? h('div', { style: S.menuFailure }, `${t('approvalFailed')} ${failure}`) : null,
      h('div', { style: S.menuActions },
        detail.phase === 'ready' && rawText !== ''
          ? h('button', { style: S.subtleButton, disabled: busy, onClick: () => setShowRaw(value => !value) }, showRaw ? t('approvalRawHide') : t('approvalRawToggle'))
          : null,
        h('button', { style: S.subtleButton, disabled: busy, onClick: () => {
          menuRef.current = null
          setMenu(null)
        } }, t('approvalLater')),
        h('button', { style: S.subtleButton, disabled: busy, onClick: () => { void answer('rejected') } }, t('approvalReject')),
        h('button', { style: S.buttonPrimary, disabled: busy, onClick: () => { void answer('allowed-once') } }, busy ? t('approvalBusy') : t('approvalAllow')),
      ),
      )
    }
