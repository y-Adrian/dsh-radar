    /**
     * One pending `ask_user_question` batch as a queue entry. The options are
     * the asker's own labels, so answering here sends exactly what the
     * composer would send: one structured batch covering every question.
     */
    function QuestionEntry(props) {
      const { t, row, pending, onOpen } = props
      const questions = Array.isArray(pending.questions) ? pending.questions : []
      const [answers, setAnswers] = useState({})
      const [drafts, setDrafts] = useState({})
      const [busy, setBusy] = useState(false)
      const [failure, setFailure] = useState('')
      const [hovered, setHovered] = useState(false)
      if (questions.length === 0) return null
      const selectedOf = id => (Array.isArray(answers[id]) ? answers[id] : [])
      const customOf = id => (typeof drafts[id] === 'string' ? drafts[id] : '')
      const ready = questions.every(question => selectedOf(question.id).length > 0 || customOf(question.id).trim() !== '')
      const toggle = (question, label) => setAnswers(current => {
        const picked = Array.isArray(current[question.id]) ? current[question.id] : []
        const next = question.multiSelect === true
          ? (picked.includes(label) ? picked.filter(item => item !== label) : [...picked, label])
          : [label]
        return { ...current, [question.id]: next }
      })
      const submit = () => {
        if (busy === true || ready !== true) return
        const payload = { answers: questions.map(question => {
          const entry = { id: question.id, selected: selectedOf(question.id) }
          const custom = customOf(question.id).trim()
          if (custom !== '') entry.custom = custom
          return entry
        }) }
        setBusy(true)
        setFailure('')
        Promise.resolve(pending.answer(payload)).catch(error => {
          setBusy(false)
          setFailure(error instanceof Error ? error.message : String(error))
        })
      }
      return h('div', {
        style: { ...S.questionEntry, ...(hovered ? S.approvalHover : null) },
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
      },
      h('div', { style: S.questionTop },
        h('span', { style: { ...S.statusPill, ...STATUS_STYLE.warn }, title: t('statusQuestionTitle') }, t('statusQuestion')),
        h('span', { style: S.questionCount }, String(questions.length)),
        onOpen !== undefined
          ? h('button', {
            style: S.questionOpen,
            onClick: event => { event.stopPropagation(); onOpen() },
            title: t('statusQuestionTitle'),
          }, t('questionOpen'))
          : null,
      ),
      questions.map((question, index) => h('div', { key: question.id, style: S.questionBlock },
        question.header !== undefined && question.header !== ''
          ? h('div', { style: S.questionHeader }, question.header)
          : null,
        h('div', { style: S.questionText, title: question.question }, question.question),
        question.detail !== undefined && question.detail !== ''
          ? h('div', { style: S.questionDetail, title: question.detail }, question.detail)
          : null,
        Array.isArray(question.options) && question.options.length > 0
          ? h('div', { style: S.questionOptions },
            question.options.map(option => {
              const on = selectedOf(question.id).includes(option.label)
              return h('button', {
                key: option.label,
                type: 'button',
                style: { ...S.questionOption, ...(on ? S.questionOptionOn : null) },
                title: option.description !== undefined ? option.description : option.label,
                onClick: event => { event.stopPropagation(); toggle(question, option.label) },
              }, option.label)
            }),
          )
          : null,
        h('input', {
          type: 'text',
          style: S.questionInput,
          placeholder: t('questionCustomPlaceholder'),
          value: customOf(question.id),
          onChange: event => setDrafts(current => ({ ...current, [question.id]: event.target.value })),
          onKeyDown: event => { if (event.key === 'Enter') submit() },
          onClick: event => event.stopPropagation(),
          'aria-label': `${t('questionCustomPlaceholder')} ${index + 1}`,
        }),
      )),
      failure !== '' ? h('div', { style: S.approvalFailure }, `${t('questionFailed')} ${failure}`) : null,
      h('div', { style: S.questionActions },
        h('button', {
          type: 'button',
          style: { ...S.questionSubmit, ...(ready === false || busy === true ? S.questionSubmitOff : null) },
          disabled: ready === false || busy === true,
          onClick: event => { event.stopPropagation(); submit() },
        }, busy === true ? t('questionSubmitting') : t('questionSubmit')),
      ),
      )
    }
