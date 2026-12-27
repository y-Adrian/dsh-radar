    /* ---------------------------------------------------------------- */
    /* Components                                                       */
    /* ---------------------------------------------------------------- */

    function StatusPill(props) {
      const { label } = props
      const palette = STATUS_STYLE[label.tone] || STATUS_STYLE.muted
      return h('span', {
        style: { ...S.statusPill, ...palette },
        title: label.title !== undefined ? label.title : label.text,
        'data-tone': label.tone,
      }, label.text)
    }

    function PriorityPicker(props) {
      const { row, sched, t } = props
      const current = levelOf(sched.niceOf(row.id))
      return h('span', { style: S.prioGroup, title: t('prioHint'), 'aria-label': t('prioOrder') },
        h('span', { style: S.prioLabel, title: t('priority') }, t('priority')),
        PRIORITY_LEVELS.map(level => {
          const active = level.nice === current.nice
          return h('button', {
            key: level.key,
            style: S.prioSlot,
            title: `${t(level.key)}（${level.nice > 0 ? '+' : ''}${level.nice}）`,
            'aria-pressed': active,
            'data-prio': level.key,
            'data-active': active ? 'true' : 'false',
            onClick: event => {
              event.stopPropagation()
              sched.set(row.id, level.nice)
            },
          },
            h('span', {
              style: {
                ...S.prioDot,
                background: level.color,
                opacity: active ? 1 : 0.35,
                transform: active ? 'scale(1.25)' : 'none',
                // Selected: white gap + coloured halo, so the choice is
                // unmistakable without moving any of the five slots.
                boxShadow: active
                  ? `0 0 0 2px var(--dsw-alias-bg-layer-1), 0 0 0 3.5px ${level.color}`
                  : 'none',
              },
            }),
          )
        }),
        h('span', { style: { ...S.prioLevel, color: current.color }, title: t(current.key) }, t(current.key)),
      )
    }

    function SessionRow(props) {
      const { row, rank, current, expanded, onToggle, onOpen, sched, t, query, narrow, draggable, onDragStart, onDragEnd, manual, column, onMove, now, selected, checkable, checked, onCheck, burnTokens, overBudget } = props
      const [hovered, setHovered] = useState(false)
      const [focused, setFocused] = useState(false)
      const [replyOpen, setReplyOpen] = useState(false)
      const [replyText, setReplyText] = useState('')
      const [replyState, setReplyState] = useState('idle')
      const moveByKey = event => {
        if (event.altKey !== true) return
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        if (typeof onMove !== 'function') return
        const index = KANBAN_IDS.indexOf(column)
        if (index === -1) return
        const next = KANBAN_IDS[index + (event.key === 'ArrowRight' ? 1 : -1)]
        if (next === undefined) return
        event.preventDefault()
        event.stopPropagation()
        onMove(row.id, next)
      }
      const label = statusLabel(t, row.status, row.finished === true)
      const extras = row.extras
      // The list reply is lean: it only says how many outline turns exist, and
      // the full outline is fetched the first time this card is expanded.
      const [outline, setOutline] = useState(() => (extras !== undefined && Array.isArray(extras.outline) ? extras.outline : null))
      const [outlineError, setOutlineError] = useState(undefined)
      const [timeline, setTimeline] = useState(null)
      const outlineCount = outline !== null
        ? outline.length
        : (extras !== undefined && typeof extras.outlineCount === 'number' ? extras.outlineCount : 0)
      const loadedOutline = outline !== null ? outline : []
      const displayed = query !== ''
        ? loadedOutline.filter(entry => `${entry.prompt} ${entry.response || ''}`.toLowerCase().includes(query.toLowerCase()))
        : loadedOutline
      useEffect(() => {
        if (expanded !== true || outline !== null) return undefined
        let cancelled = false
        const load = async () => {
          try {
            const response = await fetch(`${OUTLINE_ROUTE}?session=${encodeURIComponent(row.id)}`, { credentials: 'same-origin' })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            const data = await response.json()
            if (!cancelled) {
              setOutline(data !== null && Array.isArray(data.outline) ? data.outline : [])
              setTimeline(data !== null && Array.isArray(data.messages) ? data.messages : [])
            }
          } catch (error) {
            if (!cancelled) setOutlineError(error instanceof Error ? error.message : String(error))
          }
        }
        void load()
        return () => { cancelled = true }
      }, [expanded, outline])
      const stalled = row.running === true && typeof row.updatedAt === 'number' && typeof now === 'number' && now - row.updatedAt > stallMs()
      const burning = burnStalled(row, burnTokens, now)
      const costUsd = extras !== undefined && extras.usage !== undefined && typeof extras.usage.costUsd === 'number'
        ? extras.usage.costUsd
        : undefined
      const usagePriced = extras !== undefined && extras.usage !== undefined && typeof extras.usage.priced === 'number'
        ? extras.usage.priced
        : 0
      const usageUnpriced = extras !== undefined && extras.usage !== undefined && typeof extras.usage.unpriced === 'number'
        ? extras.usage.unpriced
        : 0
      const summary = extras !== undefined && extras.summary !== '' ? extras.summary : t('emptySummary')
      const sendReply = async () => {
        const text = replyText.trim()
        if (text === '' || replyState === 'busy') return
        setReplyState('busy')
        try {
          const response = await fetch(REPLY_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ session: row.id, text }),
          })
          if (!response.ok) {
            setReplyState('error')
            return
          }
          setReplyText('')
          setReplyState('sent')
        } catch {
          setReplyState('error')
        }
      }

      const metaParts = []
      if (row.cwd) metaParts.push(shortPath(row.cwd))
      if (extras !== undefined && extras.messageCount > 0) metaParts.push(`${extras.messageCount} ${t('turnsPrefix')}`)
      if (row.updatedAt !== undefined) metaParts.push(`${t('updatedPrefix')} ${compactAge(row.updatedAt)}`)
      if (row.origin === 'subagent') metaParts.push(t('subagent'))
      return h('div', {
        style: {
          ...S.card,
          ...(hovered ? S.cardHover : null),
          background: current || hovered ? 'var(--dsw-alias-bg-layer-2)' : S.card.background,
          borderColor: row.priority <= 1 ? TONE[row.priority === 0 ? 'danger' : 'warn'] : undefined,
          cursor: draggable === true ? 'grab' : undefined,
          outline: focused || selected ? '2px solid var(--dsw-alias-border-accent, #4150B8)' : 'none',
          outlineOffset: focused || selected ? '2px' : undefined,
        },
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
        tabIndex: 0,
        onKeyDown: moveByKey,
        'data-column': column,
        'aria-label': `${label.text} · ${row.title}`,
        draggable: draggable === true,
        onDragStart: draggable === true ? event => onDragStart(event, row.id) : undefined,
        onDragEnd: draggable === true ? event => onDragEnd(event, row.id) : undefined,
      },
      h('div', { style: narrow === true ? { ...S.rowHead, flexWrap: 'wrap', rowGap: '6px' } : S.rowHead },
        checkable === true
          ? h('button', {
            style: { ...S.check, ...(checked === true ? { background: TONE.info, borderColor: TONE.info, color: '#fff' } : null) },
            title: t('selectHint'),
            onClick: event => { event.stopPropagation(); if (typeof onCheck === 'function') onCheck() },
          }, checked === true ? '✓' : '')
          : null,
        h(StatusPill, { label, tone: label.tone }),
        narrow === true ? null : h('span', { style: S.rank }, `#${rank}`),
        h('span', { style: S.rowTitle, title: row.title }, row.title),
        manual !== undefined ? h('span', { style: S.manualTag, title: t('manualTagTitle') }, t('manualTag')) : null,
        narrow === true ? null : h('span', { style: S.meta, title: metaParts.join(' · ') }, metaParts.join(' · ')),
        narrow === true ? null : h('span', {
          style: S.runTime,
          title: t('runTimeTitle'),
          'data-runtime': formatRunTime(sched.runMsOf(row.id)),
          ref: node => registerRunClock(row.id, node),
        }, `⏱ ${formatRunTime(sched.runMsOf(row.id))}`),
        extras !== undefined && extras.usage !== undefined
          ? h('span', {
            style: S.usage,
            title: `${t('usageTitle')} · ${formatTokens(extras.usage.input)} in · ${formatTokens(extras.usage.output)} out · ${formatTokens(extras.usage.total)} total`,
          }, `${formatTokens(extras.usage.total)} tok`)
          : null,
        costUsd !== undefined
          ? h('span', {
            style: S.costChip,
            title: usagePriced > 0
              ? `${t('costTitle')} · ${formatUsd(costUsd)}${usageUnpriced > 0 ? ` · ${t('costPartial').replace('{n}', String(usageUnpriced))}` : ''}`
              : t('costUnpricedTitle'),
          }, usagePriced > 0 ? formatUsd(costUsd) : t('costUnpriced'))
          : null,
        stalled ? h('span', { style: S.stallTag, title: t('stallTitle') }, t('stallTag')) : null,
        burning ? h('span', { style: S.burnTag, title: t('burnTitle') }, t('burnTag')) : null,
        overBudget === true ? h('span', { style: S.budgetTag, title: t('budgetTagTitle') }, t('budgetTag')) : null,
        h(PriorityPicker, { row, sched, t }),
      ),
      h('div', {
        style: {
          display: 'flex',
          alignItems: 'flex-end',
          gap: '10px',
          flexWrap: narrow === true ? 'wrap' : 'nowrap',
          minWidth: 0,
        },
      },
        // Actions anchor to the card's left edge so the button column is the
        // same x in every card; the summary fills whatever width is left.
        h('div', {
          style: {
            display: 'flex',
            gap: '6px',
            alignItems: 'center',
            flex: '0 0 auto',
            order: narrow === true ? 2 : 0,
          },
        },
          h('button', {
            style: { ...S.buttonPrimary, padding: '3px 9px', fontSize: '12px' },
            onClick: () => onOpen(row.id),
          }, t('open')),
          replyOpen || row.running === true || row.status !== undefined && pendingKind(row.status) !== undefined
            ? h('button', {
              style: { ...S.subtleButton, padding: '3px 9px', fontSize: '12px' },
              title: t('replyTitle'),
              onClick: () => setReplyOpen(open => !open),
            }, '↩')
            : null,
          typeof onSnooze === 'function'
            ? h('button', {
              style: { ...S.subtleButton, padding: '3px 7px', fontSize: '12px' },
              title: t('snoozeTitle'),
              onClick: () => onSnooze(row.id),
            }, '⏸')
            : null,
          outlineCount > 0
            ? h('button', {
              style: { ...S.subtleButton, padding: '3px 9px', fontSize: '12px' },
              onClick: () => onToggle(row.id),
            }, `${t('outline')} · ${outlineCount}${expanded ? ' ▾' : ' ▸'}`)
            : h('span', {
              style: { display: 'inline-block', width: '78px' },
              'aria-hidden': true,
            }),
        ),
        h('div', {
          style: { ...S.summary, flex: '1 1 auto', minWidth: 0, order: narrow === true ? 1 : 0 },
          title: summary,
        }, summary),
      ),
      replyOpen
        ? h('div', { style: S.replyBox },
          h('textarea', {
            style: S.replyInput,
            value: replyText,
            rows: 2,
            placeholder: t('replyPlaceholder'),
            onChange: event => { setReplyText(event.target.value); setReplyState('idle') },
            onKeyDown: event => {
              if (event.key === 'Enter' && (event.metaKey === true || event.ctrlKey === true)) {
                event.preventDefault()
                void sendReply()
              }
            },
          }),
          h('div', { style: S.replyActions },
            h('span', { style: S.replyHint }, replyState === 'error'
              ? t('replyFailed')
              : replyState === 'sent'
                ? t('replySent')
                : replyState === 'busy'
                  ? t('replySending')
                  : t('replyHint')),
            h('button', {
              style: { ...S.buttonPrimary, padding: '3px 9px', fontSize: '12px' },
              disabled: replyState === 'busy' || replyText.trim() === '',
              onClick: () => void sendReply(),
            }, t('replySend')),
          ))
        : null,
      row.extrasError !== undefined
        ? h('div', { style: S.error }, `read error: ${row.extrasError}`)
        : null,
      expanded
        ? h('div', null,
          h('div', { style: S.outlineBox },
            outlineError !== undefined
              ? h('div', { style: S.error }, `${t('outlineFailed')}: ${outlineError}`)
              : outline === null
                ? h('div', { style: S.outlineItem }, t('outlineLoading'))
                : displayed.map(entry => h('div', {
                  key: String(entry.seq !== undefined ? entry.seq : entry.turn),
                  style: S.outlineItem,
                  onClick: () => onOpen(row.id),
                },
                h('span', { style: S.outlineSeq }, `#${entry.turn}`),
                h('span', null, entry.prompt),
                ))),
          timeline !== null && timeline.length > 0
            ? h('div', { style: S.timeline },
              h('div', { style: S.timelineTitle }, t('timelineTitle')),
              timeline.map((message, index) => h('div', {
                key: `${index}:${message.time || 0}`,
                style: S.timelineRow,
              },
              h('span', { style: S.timelineIcon }, message.role === 'user' ? '👤' : '🤖'),
              typeof message.time === 'number' ? h('span', { style: S.timelineTime }, compactAge(message.time)) : null,
              h('span', { style: S.timelineText }, message.text),
              )))
            : null,
        )
        : null,
      )
    }
