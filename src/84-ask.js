    /* ---------------------------------------------------------------- */
    /* Cross-session Q&A                                                */
    /* ---------------------------------------------------------------- */

    const ASK_ROUTE = '/plugins/dsh-radar/ask'
    const ASK_OPEN_KEY = 'dsh-radar:ask-open'

    function loadAskOpen() {
      try { return window.localStorage.getItem(ASK_OPEN_KEY) === '1' } catch { return false }
    }

    function storeAskOpen(open) {
      try { window.localStorage.setItem(ASK_OPEN_KEY, open ? '1' : '0') } catch { /* optional */ }
    }

    /** Map the host's stable error codes to localized, actionable copy. */
    function askErrorText(t, code) {
      if (code === 'question_required') return t('askEmptyQuestion')
      if (code === 'question_too_long') return t('askErrTooLong')
      if (code === 'model_unavailable') return t('askErrModelUnavailable')
      if (code === 'model_timeout') return t('askErrModelTimeout')
      if (code === 'model_failed') return t('askErrModelFailed')
      if (code === 'session_query_unavailable') return t('askErrUnavailable')
      return t('askErrFailed')
    }

    function askSourceNumber(source, index) {
      return source !== null && typeof source === 'object' && typeof source.n === 'number' && Number.isFinite(source.n) ? source.n : index + 1
    }

    function askSourceList(result) {
      if (result === null || typeof result !== 'object' || !Array.isArray(result.sources)) return []
      return result.sources.filter(source => source !== null && typeof source === 'object' && typeof source.sessionId === 'string' && source.sessionId !== '')
    }

    /**
     * Split answer text on [n] markers. Markers that resolve to a returned
     * session become buttons back to that session; everything else stays text.
     */
    function askAnswerNodes(answer, sources, t, openRow) {
      const byNumber = new Map()
      sources.forEach((source, index) => {
        const number = askSourceNumber(source, index)
        if (!byNumber.has(number)) byNumber.set(number, source)
      })
      const text = typeof answer === 'string' ? answer : ''
      const nodes = []
      const pattern = /\[(\d+)\]/g
      let last = 0
      let match
      let key = 0
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) {
          nodes.push(h('span', { key: `ask-text:${key++}` }, text.slice(last, match.index)))
        }
        const source = byNumber.get(Number(match[1]))
        if (source !== undefined) {
          const sessionId = source.sessionId
          const label = t('askOpenSource').replace('{id}', shortSessionId(sessionId))
          nodes.push(h('button', {
            key: `ask-cite:${key++}`,
            type: 'button',
            style: S.askCite,
            title: label,
            'aria-label': label,
            'data-ask-citation': match[1],
            onClick: () => { if (typeof openRow === 'function') openRow(sessionId) },
          }, `[${match[1]}]`))
        } else {
          nodes.push(h('span', { key: `ask-text:${key++}` }, match[0]))
        }
        last = pattern.lastIndex
      }
      if (last < text.length) nodes.push(h('span', { key: `ask-text:${key++}` }, text.slice(last)))
      return nodes
    }

    function AskSourceCard(props) {
      const { source, index, t, openRow } = props
      const number = askSourceNumber(source, index)
      const title = typeof source.title === 'string' && source.title.trim() !== '' ? source.title.trim() : shortSessionId(source.sessionId)
      const cwd = typeof source.cwd === 'string' && source.cwd !== '' ? shortPath(source.cwd) : ''
      const excerpts = Array.isArray(source.excerpts) ? source.excerpts.filter(excerpt => excerpt !== null && typeof excerpt === 'object') : []
      const openLabel = t('open')
      return h('div', { style: S.askSource, 'data-ask-source': String(number) },
        h('div', { style: S.askSourceHead },
          h('span', { style: S.askSourceIndex }, `[${number}]`),
          h('span', { style: S.askSourceTitle, title }, title),
          cwd !== '' ? h('span', { style: S.askSourceMeta, title: source.cwd }, cwd) : null,
          h('button', {
            type: 'button',
            style: S.askSourceOpen,
            onClick: () => { if (typeof openRow === 'function') openRow(source.sessionId) },
            title: t('askOpenSource').replace('{id}', shortSessionId(source.sessionId)),
            'data-ask-open-source': source.sessionId,
          }, openLabel),
        ),
        excerpts.map((excerpt, at) => {
          const role = excerpt.role === 'user' ? t('contentSearchRoleUser') : t('contentSearchRoleAssistant')
          const turn = typeof excerpt.turn === 'number' && Number.isFinite(excerpt.turn) ? ` · ${t('askTurn').replace('{n}', String(excerpt.turn))}` : ''
          return h('div', { key: `ask-excerpt:${at}`, style: S.askExcerpt, 'data-ask-excerpt': String(at) },
            h('span', { style: S.askExcerptMeta }, `${role}${turn}`),
            h('span', null, typeof excerpt.text === 'string' ? excerpt.text : ''),
          )
        }),
      )
    }

    function AskPanel(props) {
      const { t, openRow } = props
      const [open, setOpen] = useState(loadAskOpen)
      const [question, setQuestion] = useState('')
      const [asking, setAsking] = useState(false)
      const [result, setResult] = useState(null)
      const [error, setError] = useState('')
      const abortRef = useRef(null)
      const aliveRef = useRef(true)

      useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          const controller = abortRef.current
          abortRef.current = null
          try { if (controller !== null) controller.abort() } catch { /* optional */ }
        }
      }, [])

      const toggle = () => {
        const next = !open
        setOpen(next)
        storeAskOpen(next)
      }

      const cancelAsk = () => {
        const controller = abortRef.current
        abortRef.current = null
        try { if (controller !== null) controller.abort() } catch { /* optional */ }
        if (aliveRef.current) setAsking(false)
      }

      const askQuestion = async () => {
        const trimmed = question.trim()
        if (trimmed === '' || asking) return
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        abortRef.current = controller
        setAsking(true)
        setError('')
        setResult(null)
        try {
          const options = {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ question: trimmed }),
          }
          if (controller !== null) options.signal = controller.signal
          const response = await fetch(ASK_ROUTE, options)
          let data = null
          try { data = await response.json() } catch { data = null }
          if (!aliveRef.current) return
          if (controller !== null && controller.signal.aborted) return
          if (!response.ok) {
            const code = data !== null && typeof data.code === 'string' ? data.code : ''
            const partial = askSourceList(data)
            if (partial.length > 0) setResult({ status: 'error', answer: '', sources: partial })
            setError(askErrorText(t, code))
            return
          }
          setResult(data !== null && typeof data === 'object' ? data : { status: 'no_sources', answer: '', sources: [] })
        } catch (failure) {
          if (!aliveRef.current) return
          if (controller !== null && controller.signal.aborted) return
          setError(t('askErrFailed'))
        } finally {
          if (aliveRef.current && abortRef.current === controller) {
            abortRef.current = null
            setAsking(false)
          }
        }
      }

      const onKeyDown = event => {
        if (event.key !== 'Enter' || event.shiftKey) return
        if (event.isComposing || (event.nativeEvent !== undefined && event.nativeEvent !== null && event.nativeEvent.isComposing)) return
        event.preventDefault()
        if (!asking && question.trim() !== '') void askQuestion()
      }

      const sources = askSourceList(result)
      const answer = result !== null && typeof result.answer === 'string' ? result.answer : ''
      const hasAnswer = result !== null && result.status === 'ok' && answer.trim() !== ''
      const noSources = result !== null && result.status === 'no_sources' && error === ''

      return h('div', { style: S.askSection, 'data-ask-panel': '1', 'aria-busy': asking },
        h('div', { style: S.askHead },
          h('button', {
            type: 'button',
            style: S.askToggle,
            onClick: toggle,
            'aria-expanded': open,
            title: open ? t('askToggle') : t('askToggleShow'),
            'data-ask-toggle': '1',
          },
            h('span', null, open ? '▾' : '▸'),
            h('span', null, `💬 ${t('askTitle')}`),
          ),
          h('span', { style: S.askSummary }, t('askSummary')),
        ),
        open
          ? h('div', { style: S.askBody },
            h('div', { style: S.askRow },
              h('textarea', {
                style: S.askInput,
                rows: 2,
                maxLength: 1200,
                placeholder: t('askPlaceholder'),
                'aria-label': t('askTitle'),
                value: question,
                disabled: asking,
                onChange: event => setQuestion(event.target.value),
                onKeyDown,
                'data-ask-input': '1',
              }),
              h('button', {
                type: 'button',
                style: asking || question.trim() === '' ? { ...S.askSubmit, ...S.askSubmitDisabled } : S.askSubmit,
                disabled: asking || question.trim() === '',
                onClick: () => { void askQuestion() },
                'data-ask-submit': '1',
              }, asking ? t('askAsking') : t('askSubmit')),
              asking
                ? h('button', { type: 'button', style: S.askCancel, onClick: cancelAsk, 'data-ask-cancel': '1' }, t('askCancel'))
                : null,
            ),
            h('div', { style: S.askHint }, `${t('askHint')} ${t('askShortcut')}`),
            error !== '' ? h('div', { style: S.askError, role: 'alert', 'data-ask-error': '1' }, error) : null,
            noSources ? h('div', { style: S.askEmpty, 'data-ask-empty': '1' }, t('askNoSources')) : null,
            hasAnswer
              ? h('div', { style: S.askResult, 'data-ask-result': 'ok' },
                h('div', { style: S.askResultMeta },
                  h('span', null, t('askResultMeta').replace('{n}', String(sources.length))),
                  result.provider && result.model ? h('span', null, `· ${result.provider}/${result.model}`) : null,
                ),
                h('div', { style: S.askAnswer, 'data-ask-answer': '1' }, askAnswerNodes(answer, sources, t, openRow)),
              )
              : null,
            sources.length > 0
              ? h('div', { style: S.askSources, 'data-ask-sources': '1' },
                h('div', { style: S.askSourcesTitle }, t('askSourcesTitle').replace('{n}', String(sources.length))),
                sources.map((source, index) => h(AskSourceCard, { key: `ask-source:${index}`, source, index, t, openRow })),
              )
              : null,
          )
          : null,
      )
    }
