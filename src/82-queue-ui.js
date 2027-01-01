    const QUEUE_STATUS_COLOR = { running: '#4150B8', waiting: '#A9540E', done: '#1D7A3C', failed: '#B73535' }

    function QueuePanel(props) {
      const { t, queue, active, open, setOpen, text, setText, target, setTarget, cwd, setCwd, defaultCwd, thenText, setThenText, thenOpen, setThenOpen, onAdd, onToggleActive, onPatch, onRemove, onClear, sessions, openRow } = props
      const sorted = sortQueueItems(queue)
      const thenCount = parseChainSteps(thenText).length
      const finishedCount = sorted.filter(item => item.status === 'done').length
      const activeItem = sorted.find(item => item.status === 'running' || item.status === 'waiting')
      const queuedCount = sorted.filter(item => item.status === 'queued').length
      const badge = activeItem !== undefined
        ? `${t('queueRunning')}${queuedCount > 0 ? ` +${queuedCount}` : ''}`
        : queuedCount > 0 ? `${t('queueQueued')} ${queuedCount}` : ''
      const ids = sessions !== undefined && Array.isArray(sessions.ids) ? sessions.ids : []
      const statusLabelOf = status => (status === 'queued' ? t('queueQueued')
        : status === 'running' ? t('queueRunning')
          : status === 'waiting' ? t('queueWaiting')
            : status === 'done' ? t('queueDone') : t('queueFailed'))
      return h('div', { style: S.queueSection, 'data-queue': '1' },
        h('div', { style: S.queueHead },
          h('button', {
            style: S.queueToggle,
            'aria-expanded': open === true,
            onClick: () => setOpen(!open),
          }, `${open === true ? '▾' : '▸'} ⚡ ${t('queueTitle')}${queue.length > 0 ? ` · ${queue.length}` : ''}${badge !== '' ? ` · ${badge}` : ''}`),
          h('span', { style: { flex: 1 } }),
          active === true
            ? h('button', { style: S.queueButton, onClick: onToggleActive }, t('queuePause'))
            : h('button', { style: { ...S.queueButton, ...S.queueButtonPrimary }, onClick: onToggleActive }, t('queueStart')),
        ),
        open === true
          ? h('div', null,
            h('div', { style: S.queueHintText }, t('queueHint')),
            h('div', { style: S.queueFormRow },
              h('select', {
                style: S.queueSelect,
                value: target,
                title: t('queueTarget'),
                onChange: event => setTarget(event.target.value),
              },
                h('option', { value: '' }, t('queueNewSession')),
                ids.map(id => {
                  const row = sessions.byId !== undefined ? sessions.byId[id] : undefined
                  const label = row !== undefined && typeof row.displayTitle === 'string' && row.displayTitle !== '' ? row.displayTitle : id.replace(/^session-/, '').slice(0, 8)
                  return h('option', { key: id, value: id }, label)
                }),
              ),
              target === ''
                ? h('input', {
                  style: S.queueInput,
                  value: cwd,
                  placeholder: cwd === '' && typeof defaultCwd === 'string' && defaultCwd !== ''
                    ? t('queueCwdDefault').replace('{path}', shortPath(defaultCwd) || defaultCwd)
                    : t('queueCwd'),
                  onChange: event => setCwd(event.target.value),
                })
                : null,
            ),
            h('textarea', {
              style: S.queueText,
              value: text,
              rows: 2,
              placeholder: t('queuePlaceholder'),
              onChange: event => setText(event.target.value),
            }),
            h('button', {
              style: S.queueThenToggle,
              'aria-expanded': thenOpen === true,
              onClick: () => setThenOpen(!thenOpen),
            }, `${thenOpen === true ? '▾' : '▸'} ${t('queueThenToggle')}${thenCount > 0 ? ` · ${thenCount}` : ''}`),
            thenOpen === true
              ? h('div', { style: S.queueThenBox },
                h('div', { style: S.queueHintText }, t('queueThenHint')),
                h('textarea', {
                  style: S.queueThenText,
                  value: thenText,
                  rows: 3,
                  placeholder: t('queueThenPlaceholder'),
                  onChange: event => setThenText(event.target.value),
                }),
              )
              : null,
            h('div', { style: S.queueFormRow },
              h('button', {
                style: { ...S.queueButton, ...S.queueButtonPrimary, opacity: text.trim() === '' ? 0.5 : 1 },
                disabled: text.trim() === '',
                onClick: onAdd,
              }, t('queueAdd')),
              finishedCount > 0 ? h('button', { style: S.queueButton, onClick: onClear }, t('queueClear')) : null,
            ),
            sorted.length === 0 && active !== true ? h('div', { style: S.queueHintText }, t('queueEmpty')) : null,
            active === true && activeItem === undefined && queuedCount === 0
              ? h('div', { style: S.queueHintText, 'data-queue-idle': '1' }, t('queueIdleActive'))
              : null,
            sorted.map(item => {
              const chain = queueChainOf(item)
              return h('div', { key: item.id, style: S.queueRow, 'data-queue-item': item.status },
              h('select', {
                style: S.queuePrioritySelect,
                value: String(item.priority),
                title: t('queuePriority'),
                onChange: event => onPatch(item.id, { priority: Number(event.target.value) }),
              }, [1, 2, 3, 4, 5].map(p => h('option', { key: p, value: String(p) }, `P${p}`))),
              h('span', { style: { ...S.queueStatusChip, color: QUEUE_STATUS_COLOR[item.status] || 'var(--dsw-alias-label-secondary)' } }, statusLabelOf(item.status)),
              chain.total > 1
                ? h('span', {
                  style: S.queueChainChip,
                  'data-queue-step': `${chain.step}/${chain.total}`,
                  title: t('queueChainTitle').replace('{step}', String(chain.step)).replace('{total}', String(chain.total)),
                }, t('queueChain').replace('{step}', String(chain.step)).replace('{total}', String(chain.total)))
                : null,
              h('span', { style: S.queuePrompt, title: item.prompt }, item.prompt),
              item.status === 'failed' && item.error !== '' ? h('span', { style: S.queueError, title: item.error }, item.error) : null,
              item.sessionId !== '' && item.status !== 'queued' && item.status !== 'failed'
                ? h('button', { style: S.queueButton, onClick: () => openRow(item.sessionId) }, t('queueOpen'))
                : null,
              item.status === 'failed' || item.status === 'done'
                ? h('button', {
                  style: S.queueButton,
                  onClick: () => onPatch(item.id, { status: 'queued', error: '', seenRunning: false, startedAt: 0, endedAt: 0 }),
                }, t('queueRetry'))
                : null,
              item.status !== 'running' && item.status !== 'waiting'
                ? h('button', { style: S.queueButton, onClick: () => onRemove(item.id) }, t('queueRemove'))
                : null,
              )
            }),
            active === true && sorted.some(item => item.status === 'waiting')
              ? h('div', { style: S.queueHintText }, t('queueWaitingHint'))
              : null,
          )
          : null,
      )
    }
