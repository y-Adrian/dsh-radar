    /* ---------------------------------------------------------------- */
    /* Command view: AgentTeams + subagent lineage                      */
    /* ---------------------------------------------------------------- */

    /** Compact parent/child links; the host returns only linked sessions. */
    const COMMAND_LINEAGE_ROUTE = '/plugins/dsh-radar/lineage'
    /** AgentTeams' own read-only cross-workspace console endpoint. */
    const COMMAND_TEAMS_ROUTE = '/plugins/dsh-agent-teams/state?summary=1'
    /** Radar host fallback for DSH hosts where AgentTeams' state route fails. */
    const COMMAND_TEAMS_FALLBACK_ROUTE = '/plugins/dsh-radar/teams'
    const COMMAND_POLL_MS = 8_000
    const COMMAND_OPEN_KEY = 'dsh-radar:command-open'
    const COMMAND_ACTIVITY_STYLE = {
      danger: STATUS_STYLE.danger,
      plan: STATUS_STYLE.plan,
      warn: STATUS_STYLE.warn,
      info: STATUS_STYLE.info,
      ok: STATUS_STYLE.ok,
      muted: STATUS_STYLE.muted,
    }

    function loadCommandOpen() {
      try { return window.localStorage.getItem(COMMAND_OPEN_KEY) !== '0' } catch { return true }
    }

    function storeCommandOpen(open) {
      try { window.localStorage.setItem(COMMAND_OPEN_KEY, open ? '1' : '0') } catch { /* optional */ }
    }

    function commandTeamKey(team) {
      return [team && team.workspace, team && team.teamId, team && team.captainSessionId].map(value => value || '').join('\u0000')
    }

    function commandTaskLabel(task) {
      if (task === null || task === undefined) return ''
      const subject = typeof task.subject === 'string' && task.subject.trim() !== '' ? task.subject.trim() : ''
      return subject !== '' ? subject : `#${task.id}`
    }

    function commandTaskVisual(task, blocked) {
      if (task.status === 'completed') return { key: 'teamTaskDone', symbol: '✓', tone: 'ok' }
      if (task.status === 'failed') return { key: 'teamTaskFailed', symbol: '✗', tone: 'danger' }
      if (task.status === 'cancelled') return { key: 'teamTaskCancelled', symbol: '–', tone: 'muted' }
      if (blocked) return { key: 'teamBlocked', symbol: '!', tone: 'warn' }
      if (task.status === 'in_progress') return { key: 'teamTaskRunning', symbol: '●', tone: 'info' }
      return { key: 'teamTaskPending', symbol: '○', tone: 'muted' }
    }

    function commandMemberActivity(member, status) {
      const kind = pendingKind(status)
      if (kind === 'approval') return { key: 'teamWaitingUserApproval', tone: 'danger' }
      if (kind === 'plan' || kind === 'plan-review') return { key: 'teamWaitingUserPlan', tone: 'plan' }
      if (kind !== undefined) return { key: 'teamWaitingUserQuestion', tone: 'warn' }
      if (member !== undefined && member.activity === 'working') return { key: 'teamActivityWorking', tone: 'info' }
      if (member !== undefined && member.activity === 'idle') return { key: 'teamActivityIdle', tone: 'muted' }
      return { key: 'teamActivityUnknown', tone: 'warn' }
    }

    /**
     * Read one AgentTeams snapshot without assuming any optional field exists.
     * "waiting" is derived from unfinished dependencies, never from the display
     * state alone: it tells the operator who is waiting for whose task.
     */
    function teamCommandInfo(team) {
      const tasks = Array.isArray(team && team.tasks) ? team.tasks.filter(task => task !== null && typeof task === 'object') : []
      const members = Array.isArray(team && team.members) ? team.members.filter(member => member !== null && typeof member === 'object') : []
      const byId = new Map()
      for (const task of tasks) byId.set(String(task.id), task)
      const memberByName = new Map()
      for (const member of members) if (typeof member.name === 'string') memberByName.set(member.name, member)

      const waiting = []
      const waitingById = new Map()
      for (const task of tasks) {
        if (task.status === 'completed' || task.status === 'cancelled' || task.status === 'failed') continue
        const dependencies = Array.isArray(task.dependencies) ? task.dependencies : []
        const unresolved = []
        for (const dependencyId of dependencies) {
          const key = String(dependencyId)
          const dependency = byId.get(key)
          if (dependency !== undefined && (dependency.status === 'completed' || dependency.status === 'cancelled')) continue
          unresolved.push(dependency !== undefined ? { id: dependency.id, task: dependency } : { id: dependencyId, task: undefined })
        }
        if (unresolved.length === 0) continue
        waiting.push({ task, dependencies: unresolved })
        waitingById.set(String(task.id), unresolved)
      }

      const active = tasks.filter(task => task.status === 'in_progress')
      const stalled = active.filter(task => {
        const member = memberByName.get(task.assignee)
        return member === undefined || member.activity !== 'working'
      })
      const failed = tasks.filter(task => task.status === 'failed')
      const pending = tasks.filter(task => task.status === 'pending')
      const done = tasks.filter(task => task.status === 'completed').length
      let unread = 0
      for (const member of members) if (typeof member.unread === 'number' && member.unread > 0) unread += member.unread
      if (Array.isArray(team && team.captainInbox)) unread += team.captainInbox.length

      let bottleneck
      if (team && team.halted === true) bottleneck = { kind: 'halted' }
      else if (team && team.phase === 'staged') bottleneck = { kind: 'plan', task: pending[0] }
      else if (waiting.length > 0) bottleneck = { kind: 'blocked', task: waiting[0].task, dependencies: waiting[0].dependencies }
      else if (stalled.length > 0) bottleneck = { kind: 'stalled', task: stalled[0], member: memberByName.get(stalled[0].assignee) }
      else if (failed.length > 0) bottleneck = { kind: 'failed', task: failed[0] }
      else if (active.length > 0) bottleneck = { kind: 'progress', task: active[0], member: memberByName.get(active[0].assignee) }
      else if (pending.length > 0) bottleneck = { kind: 'pending', task: pending[0], member: memberByName.get(pending[0].assignee) }
      else if (tasks.length === 0) bottleneck = { kind: 'empty' }
      else bottleneck = { kind: 'done' }

      return { tasks, members, byId, memberByName, waiting, waitingById, active, stalled, failed, pending, done, unread, bottleneck }
    }

    function commandDependencyLabel(dependency, t) {
      if (dependency.task === undefined) return t('teamDependencyMissing').replace('{id}', String(dependency.id))
      const who = dependency.task.assignee ? `@${dependency.task.assignee}` : t('teamUnassigned')
      return `${who} · ${commandTaskLabel(dependency.task)}`
    }

    function commandBottleneckText(team, info, t) {
      const bottleneck = info.bottleneck
      if (bottleneck.kind === 'halted') return t('teamStatusHalted')
      if (bottleneck.kind === 'plan') return t('teamStatusPlan').replace('{task}', commandTaskLabel(bottleneck.task))
      if (bottleneck.kind === 'blocked') {
        return t('teamStatusBlocked')
          .replace('{task}', commandTaskLabel(bottleneck.task))
          .replace('{deps}', bottleneck.dependencies.map(dependency => commandDependencyLabel(dependency, t)).join(', '))
      }
      if (bottleneck.kind === 'stalled') {
        return t('teamStatusStalled')
          .replace('{task}', commandTaskLabel(bottleneck.task))
          .replace('{who}', bottleneck.task.assignee ? `@${bottleneck.task.assignee}` : t('teamUnassigned'))
      }
      if (bottleneck.kind === 'failed') return t('teamStatusFailed').replace('{task}', commandTaskLabel(bottleneck.task))
      if (bottleneck.kind === 'progress') return t('teamStatusProgress').replace('{task}', commandTaskLabel(bottleneck.task))
      if (bottleneck.kind === 'pending') return t('teamStatusPending').replace('{task}', commandTaskLabel(bottleneck.task))
      if (bottleneck.kind === 'empty') return t('teamStatusEmpty')
      return t('teamStatusDone')
    }

    function commandTeamStats(info, t) {
      const parts = [`${t('teamTaskRunning')} ${info.active.length}`]
      if (info.waiting.length > 0) parts.push(`${t('teamBlocked')} ${info.waiting.length}`)
      parts.push(`${t('teamTaskDone')} ${info.done}/${info.tasks.length}`)
      if (info.unread > 0) parts.push(t('teamUnread').replace('{n}', String(info.unread)))
      return parts.join(' · ')
    }

    function commandMemberTask(member, info) {
      if (member === null || member === undefined) return undefined
      if (member.currentTask !== undefined && member.currentTask !== null && member.currentTask !== '') {
        const current = info.byId.get(String(member.currentTask))
        if (current !== undefined) return current
      }
      return info.tasks.find(task => task.assignee === member.name && task.status === 'in_progress')
    }

    function commandCounts(teams, lineage) {
      const teamList = Array.isArray(teams) ? teams : []
      const agents = new Set()
      for (const record of Array.isArray(lineage) ? lineage : []) {
        if (record === null || typeof record !== 'object' || typeof record.id !== 'string') continue
        if (record.origin === 'subagent' || (typeof record.parentSession === 'string' && record.parentSession !== '')) agents.add(record.id)
      }
      for (const team of teamList) {
        if (team === null || typeof team !== 'object' || !Array.isArray(team.members)) continue
        for (const member of team.members) if (member && typeof member.id === 'string' && member.id !== '') agents.add(member.id)
      }
      return { teams: teamList.length, agents: agents.size }
    }

    function commandSessionMap(sessions) {
      const map = new Map()
      if (sessions === undefined || sessions === null || typeof sessions !== 'object') return map
      const byId = sessions.byId !== null && typeof sessions.byId === 'object' ? sessions.byId : {}
      for (const id of Array.isArray(sessions.ids) ? sessions.ids : []) {
        const summary = byId[id]
        if (summary === null || typeof summary !== 'object') continue
        map.set(id, {
          id,
          title: summary.displayTitle || summary.title || '',
          cwd: typeof summary.cwd === 'string' ? summary.cwd : undefined,
          updatedAt: typeof summary.updatedAt === 'number' ? summary.updatedAt : undefined,
          origin: summary.origin === 'subagent' ? 'subagent' : undefined,
          parentSession: typeof summary.parentSession === 'string' && summary.parentSession !== '' ? summary.parentSession : undefined,
          delegationDepth: typeof summary.delegationDepth === 'number' && Number.isFinite(summary.delegationDepth) ? summary.delegationDepth : undefined,
        })
      }
      return map
    }

    /**
     * Merge teams, session summaries and persisted lineage into root cards.
     * Team members shown inside a team card are removed from the generic
     * subagent branches (their own children are promoted, never lost).
     */
    function buildCommandRoots(teams, lineage, sessions) {
      const teamList = (Array.isArray(teams) ? teams : []).filter(team => team !== null && typeof team === 'object')
      const sessionMap = commandSessionMap(sessions)
      const nodes = new Map()
      const ensure = (id) => {
        if (!nodes.has(id)) {
          nodes.set(id, {
            id, parentSession: undefined, origin: undefined, delegationDepth: undefined,
            createdAt: undefined, cwd: undefined, title: undefined, updatedAt: undefined,
            isCaptain: false, synthetic: false,
          })
        }
        return nodes.get(id)
      }
      for (const record of Array.isArray(lineage) ? lineage : []) {
        if (record === null || typeof record !== 'object' || typeof record.id !== 'string' || record.id === '') continue
        const node = ensure(record.id)
        if (typeof record.parentSession === 'string' && record.parentSession !== '') node.parentSession = record.parentSession
        if (record.origin === 'subagent') node.origin = 'subagent'
        if (typeof record.delegationDepth === 'number' && Number.isFinite(record.delegationDepth)) node.delegationDepth = record.delegationDepth
        if (typeof record.createdAt === 'number') node.createdAt = record.createdAt
        if (typeof record.cwd === 'string' && record.cwd !== '') node.cwd = record.cwd
      }
      for (const summary of sessionMap.values()) {
        if (!nodes.has(summary.id) && summary.origin !== 'subagent' && (summary.delegationDepth === undefined || summary.delegationDepth <= 0) && summary.parentSession === undefined) continue
        const node = ensure(summary.id)
        if (summary.title) node.title = summary.title
        if (summary.cwd) node.cwd = summary.cwd
        if (typeof summary.updatedAt === 'number') node.updatedAt = summary.updatedAt
        if (summary.origin === 'subagent') node.origin = 'subagent'
        if (summary.parentSession) node.parentSession = summary.parentSession
        if (typeof summary.delegationDepth === 'number') node.delegationDepth = summary.delegationDepth
      }
      // If the lineage route is unavailable, summaries can still supply parents.
      for (const snapshot of [...nodes.values()]) {
        let parentId = snapshot.parentSession
        for (let guard = 0; typeof parentId === 'string' && parentId !== '' && guard < 64; guard += 1) {
          const parentSummary = sessionMap.get(parentId)
          if (parentSummary === undefined) break
          const parentNode = ensure(parentId)
          if (parentSummary.title) parentNode.title = parentSummary.title
          if (parentSummary.cwd) parentNode.cwd = parentSummary.cwd
          if (typeof parentSummary.updatedAt === 'number') parentNode.updatedAt = parentSummary.updatedAt
          if (parentSummary.origin === 'subagent') parentNode.origin = 'subagent'
          if (parentSummary.parentSession) parentNode.parentSession = parentSummary.parentSession
          parentId = parentNode.parentSession
        }
      }

      const teamsByCaptain = new Map()
      const excluded = new Set()
      for (const team of teamList) {
        const captainId = typeof team.captainSessionId === 'string' && team.captainSessionId !== ''
          ? team.captainSessionId
          : `__team__:${commandTeamKey(team)}`
        const captain = ensure(captainId)
        captain.isCaptain = true
        if (!captain.title && sessionMap.has(captainId)) captain.title = sessionMap.get(captainId).title
        if (!captain.cwd && sessionMap.has(captainId)) captain.cwd = sessionMap.get(captainId).cwd
        if (captain.updatedAt === undefined && sessionMap.has(captainId)) captain.updatedAt = sessionMap.get(captainId).updatedAt
        if (!Array.isArray(teamsByCaptain.get(captainId))) teamsByCaptain.set(captainId, [])
        teamsByCaptain.get(captainId).push(team)
        if (Array.isArray(team.members)) {
          for (const member of team.members) if (member && typeof member.id === 'string' && member.id !== '') excluded.add(member.id)
        }
      }
      for (const captainId of teamsByCaptain.keys()) excluded.delete(captainId)

      const childrenByParent = new Map()
      for (const node of nodes.values()) {
        if (typeof node.parentSession === 'string' && node.parentSession !== '' && node.parentSession !== node.id && nodes.has(node.parentSession)) {
          if (!Array.isArray(childrenByParent.get(node.parentSession))) childrenByParent.set(node.parentSession, [])
          childrenByParent.get(node.parentSession).push(node.id)
        }
      }
      const byBirth = (a, b) => {
        const ac = nodes.get(a).createdAt || 0
        const bc = nodes.get(b).createdAt || 0
        return ac - bc || String(a).localeCompare(String(b))
      }
      for (const children of childrenByParent.values()) children.sort(byBirth)

      const covered = new Set()
      const buildVisible = (id, ancestors) => {
        if (ancestors.has(id)) return []
        const node = nodes.get(id)
        if (node === undefined) return []
        const next = new Set(ancestors)
        next.add(id)
        covered.add(id)
        const teamForNode = teamsByCaptain.get(id) || []
        const childIds = childrenByParent.get(id) || []
        if (excluded.has(id) && teamForNode.length === 0) {
          const promoted = []
          for (const childId of childIds) promoted.push(...buildVisible(childId, next))
          return promoted
        }
        const children = []
        for (const childId of childIds) children.push(...buildVisible(childId, next))
        let latestAt = Math.max(node.updatedAt || 0, node.createdAt || 0)
        let teamCount = teamForNode.length
        for (const child of children) {
          latestAt = Math.max(latestAt, child.latestAt)
          teamCount += child.teamCount
        }
        for (const team of teamForNode) {
          const info = teamCommandInfo(team)
          for (const task of info.tasks) if (typeof task.updatedAt === 'number') latestAt = Math.max(latestAt, task.updatedAt)
        }
        return [{
          id: node.id, title: node.title, cwd: node.cwd, updatedAt: node.updatedAt,
          origin: node.origin, parentSession: node.parentSession, isCaptain: node.isCaptain,
          synthetic: typeof node.id === 'string' && node.id.startsWith('__team__:'),
          teams: teamForNode, children, latestAt, teamCount,
        }]
      }

      const roots = []
      const rootIds = []
      for (const node of nodes.values()) {
        if (typeof node.parentSession === 'string' && node.parentSession !== '' && node.parentSession !== node.id && nodes.has(node.parentSession)) continue
        rootIds.push(node.id)
      }
      for (const id of rootIds) for (const view of buildVisible(id, new Set())) roots.push(view)
      // Parent cycles or dangling parents must never hide a team or subagent.
      for (const id of nodes.keys()) {
        if (covered.has(id)) continue
        for (const view of buildVisible(id, new Set())) roots.push(view)
      }
      roots.sort((a, b) => (b.teamCount > 0 ? 1 : 0) - (a.teamCount > 0 ? 1 : 0) || b.latestAt - a.latestAt || String(a.id).localeCompare(String(b.id)))
      return roots
    }

    async function commandFetchJson(url, fetchImpl) {
      try {
        const response = await fetchImpl(url, { credentials: 'same-origin' })
        if (!response || typeof response !== 'object') return { ok: false, absent: true, error: '' }
        if (response.status === 404 || response.status === 405 || response.status === 501) return { ok: false, absent: true, error: '' }
        if (response.ok !== true) return { ok: false, absent: false, error: `HTTP ${response.status}` }
        const data = await response.json()
        if (data === null || typeof data !== 'object') return { ok: false, absent: true, error: '' }
        return { ok: true, data }
      } catch (error) {
        return { ok: false, absent: false, error: error instanceof Error ? error.message : String(error) }
      }
    }

    /** Poll the two read-only sources; each degrades independently. */
    function useCommandData() {
      const [state, setState] = useState({ phase: 'idle', teams: [], lineage: [], teamsError: '', lineageError: '', updatedAt: 0 })
      const aliveRef = useRef(true)
      const seqRef = useRef(0)

      const load = async () => {
        if (typeof fetch !== 'function') return
        if (typeof document !== 'undefined' && document.hidden === true) return
        const seq = ++seqRef.current
        let [teamReply, lineageReply] = await Promise.all([
          commandFetchJson(COMMAND_TEAMS_ROUTE, fetch),
          commandFetchJson(COMMAND_LINEAGE_ROUTE, fetch),
        ])
        if (!teamReply.ok && !teamReply.absent) {
          const fallback = await commandFetchJson(COMMAND_TEAMS_FALLBACK_ROUTE, fetch)
          if (fallback.ok) teamReply = fallback
        }
        if (!aliveRef.current || seq !== seqRef.current) return
        const next = { updatedAt: Date.now() }
        if (teamReply.ok) {
          if (Array.isArray(teamReply.data.teams)) {
            next.teams = teamReply.data.teams.filter(team => team !== null && typeof team === 'object')
            next.teamsError = ''
          } else {
            next.teams = []
            next.teamsError = ''
          }
        } else if (teamReply.absent) {
          next.teams = []
          next.teamsError = ''
        } else {
          next.teamsError = teamReply.error || 'unavailable'
        }
        if (lineageReply.ok) {
          if (Array.isArray(lineageReply.data.sessions)) {
            next.lineage = lineageReply.data.sessions.filter(record => record !== null && typeof record === 'object')
            next.lineageError = ''
          } else {
            next.lineage = []
            next.lineageError = ''
          }
        } else if (lineageReply.absent) {
          next.lineage = []
          next.lineageError = ''
        } else {
          next.lineageError = lineageReply.error || 'unavailable'
        }
        setState(previous => ({ ...previous, ...next, phase: 'ready' }))
      }

      useEffect(() => {
        aliveRef.current = true
        void load()
        const timer = setInterval(() => { void load() }, COMMAND_POLL_MS)
        const onVisibility = () => { if (typeof document === 'undefined' || document.hidden !== true) void load() }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', onVisibility)
        return () => {
          aliveRef.current = false
          clearInterval(timer)
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') document.removeEventListener('visibilitychange', onVisibility)
        }
      }, [])

      return { ...state, reload: load }
    }

    function commandChipStyle(tone) {
      return { ...S.commandChip, ...(COMMAND_ACTIVITY_STYLE[tone] || COMMAND_ACTIVITY_STYLE.muted) }
    }

    function commandNodeTitle(node, t) {
      if (typeof node.title === 'string' && node.title !== '') return node.title
      if (node.synthetic === true) return t('teamCaptain')
      if (node.isCaptain === true) return `${t('teamCaptain')} · ${shortSessionId(node.id)}`
      if (node.origin === 'subagent') return `${t('subagent')} · ${shortSessionId(node.id)}`
      return shortSessionId(node.id) || String(node.id)
    }

    function CommandNodeRow(props) {
      const { node, t, statuses, openRow, root } = props
      const status = statuses !== undefined && statuses !== null && typeof statuses.get === 'function' ? statuses.get(node.id) : undefined
      const label = status !== undefined ? statusLabel(t, status, false) : undefined
      const meta = []
      if (node.cwd) meta.push(shortPath(node.cwd))
      if (typeof node.updatedAt === 'number' && node.updatedAt > 0 && root !== true) meta.push(compactAge(node.updatedAt))
      const canOpen = typeof openRow === 'function' && !node.synthetic
      const title = commandNodeTitle(node, t)
      const content = [
        h('span', { key: 'icon', style: S.commandNodeIcon }, root === true ? '▸' : '↳'),
        h('span', { key: 'title', style: S.commandNodeTitle }, title),
        node.isCaptain === true ? h('span', { key: 'captain', style: S.commandCaptainChip }, t('teamCaptain')) : null,
        label !== undefined
          ? h(StatusPill, { key: 'status', label })
          : node.origin === 'subagent'
            ? h('span', { key: 'subagent', style: S.commandMiniChip }, t('subagent'))
            : null,
      ]
      if (meta.length > 0) content.push(h('span', { key: 'meta', style: S.commandNodeMeta }, meta.join(' · ')))
      content.push(h('span', { key: 'id', style: S.commandNodeId }, shortSessionId(node.id)))
      const nodeProps = {
        style: root === true ? S.commandRootHead : S.commandNestedHead,
        title: canOpen ? t('open') : title,
        'data-command-node': node.id,
      }
      if (canOpen) {
        nodeProps.type = 'button'
        nodeProps.onClick = () => openRow(node.id)
      }
      return h(canOpen ? 'button' : 'div', nodeProps, ...content)
    }

    function CommandMemberRow(props) {
      const { member, t, status, info, openRow } = props
      const activity = commandMemberActivity(member, status)
      const canOpen = typeof openRow === 'function' && typeof member.id === 'string' && member.id !== ''
      const task = commandMemberTask(member, info)
      const waitingDependencies = task !== undefined ? info.waitingById.get(String(task.id)) || [] : []
      const waiting = waitingDependencies.length > 0
      const current = task !== undefined ? `${t('teamCurrentTask')} ${commandTaskLabel(task)}` : ''
      const done = typeof member.done === 'number' && typeof member.total === 'number' ? `${member.done}/${member.total}` : ''
      const unread = typeof member.unread === 'number' && member.unread > 0 ? t('teamUnread').replace('{n}', String(member.unread)) : ''
      const meta = [done, unread].filter(Boolean).join(' · ')
      const handle = canOpen ? { type: 'button', onClick: () => openRow(member.id) } : {}
      return h('div', { key: `member:${member.id || member.name}`, style: S.commandMember, 'data-command-member': member.name || member.id },
        h(canOpen ? 'button' : 'div', {
          ...handle,
          style: S.commandMemberMain,
          title: canOpen ? t('teamOpenMember') : undefined,
        },
          h('span', { style: S.commandMemberName }, `@${member.name || member.id}`),
          member.role ? h('span', { style: S.commandMemberRole }, member.role) : null,
          h('span', { style: commandChipStyle(activity.tone), 'data-member-activity': activity.key }, t(activity.key)),
          waiting ? h('span', { style: commandChipStyle('warn'), 'data-member-blocked': '1' }, t('teamWaitingDependency')) : null,
          meta !== '' ? h('span', { style: S.commandMemberMeta }, meta) : null,
        ),
        current !== '' ? h('div', { style: S.commandMemberCurrent }, current) : null,
      )
    }

    function CommandTaskRow(props) {
      const { task, t, info } = props
      const dependencies = info.waitingById.get(String(task.id)) || []
      const blocked = dependencies.length > 0
      const visual = commandTaskVisual(task, blocked)
      const depth = typeof task.depth === 'number' && Number.isFinite(task.depth) && task.depth > 0 ? Math.min(task.depth, 10) : 0
      const extra = [task.kind, task.round !== undefined ? `r${task.round}` : '', task.verdict].filter(part => part !== undefined && part !== null && part !== '')
      return h('div', {
        key: `task:${task.id}`,
        style: { ...S.commandTask, marginLeft: `${Math.min(depth, 10) * 12}px` },
        'data-command-task': task.id,
        'data-task-status': visual.key,
      },
        h('div', { style: S.commandTaskHead },
          h('span', { style: { ...S.commandTaskSymbol, color: TONE[visual.tone] || TONE.muted } }, visual.symbol),
          h('span', { style: S.commandTaskId }, `#${task.id}`),
          h('span', { style: S.commandTaskSubject }, commandTaskLabel(task)),
          h('span', { style: commandChipStyle(visual.tone) }, t(visual.key)),
          task.assignee
            ? h('span', { style: S.commandAssignee }, `@${task.assignee}`)
            : h('span', { style: S.commandAssigneeMuted }, t('teamUnassigned')),
          h('span', { style: S.commandTaskSpacer }),
          extra.length > 0 ? h('span', { style: S.commandTaskKind }, extra.join(' · ')) : null,
        ),
        blocked
          ? h('div', { style: S.commandWaitLine },
            t('teamWaitingOn').replace('{deps}', dependencies.map(dependency => commandDependencyLabel(dependency, t)).join(', ')),
          )
          : null,
      )
    }

    function CommandTeamCard(props) {
      const { team, t, statuses, openRow } = props
      const info = teamCommandInfo(team)
      const phase = team.halted === true
        ? { key: 'teamHalted', tone: 'danger' }
        : team.phase === 'staged'
          ? { key: 'teamPhaseStaged', tone: 'plan' }
          : { key: 'teamPhaseRunning', tone: 'info' }
      return h('div', {
        style: S.commandTeam,
        key: commandTeamKey(team),
        'data-command-team': team.teamId || team.name || '',
      },
        h('div', { style: S.commandTeamHead },
          h('span', { style: S.commandTeamName, title: team.description || team.name || '' }, team.name || t('teamFallback')),
          h('span', { style: commandChipStyle(phase.tone), 'data-team-phase': phase.key }, t(phase.key)),
          team.workspace ? h('span', { style: S.commandTeamWorkspace, title: team.workspace }, shortPath(team.workspace)) : null,
        ),
        h('div', { style: S.commandBottleneck, 'data-team-bottleneck': info.bottleneck.kind }, commandBottleneckText(team, info, t)),
        h('div', { style: S.commandTeamStats }, commandTeamStats(info, t)),
        h('div', { style: S.commandSectionLabel }, `${t('teamMembers')} · ${info.members.length}`),
        info.members.length === 0
          ? h('div', { style: S.commandEmptyLine }, t('teamNoMembers'))
          : info.members.map(member => {
            const status = statuses !== undefined && statuses !== null && typeof statuses.get === 'function' ? statuses.get(member.id) : undefined
            return h(CommandMemberRow, { key: `member:${member.id || member.name}`, member, t, status, info, openRow })
          }),
        h('div', { style: S.commandSectionLabel }, `${t('teamTasks')} · ${info.tasks.length}`),
        info.tasks.length === 0
          ? h('div', { style: S.commandEmptyLine }, t('teamNoTasks'))
          : info.tasks.map(task => h(CommandTaskRow, { key: `task:${task.id}`, task, t, info })),
      )
    }

    function CommandNodeView(props) {
      const { node, t, statuses, openRow, root, depth } = props
      return h('div', { style: root === true ? S.commandRoot : S.commandBranch, 'data-command-root': root === true ? node.id : undefined },
        h(CommandNodeRow, { node, t, statuses, openRow, root }),
        node.teams.length > 0 || node.children.length > 0
          ? h('div', { style: root === true ? S.commandRootBody : S.commandBranchBody },
            node.teams.map(team => h(CommandTeamCard, { key: commandTeamKey(team), team, t, statuses, openRow })),
            node.children.length > 0
              ? h('div', { style: S.commandChildren }, node.children.map(child => h(CommandNodeView, { key: child.id, node: child, t, statuses, openRow, root: false, depth: depth + 1 })))
              : null,
          )
          : null,
      )
    }

    function CommandPanel(props) {
      const { t, teams, lineage, sessions, statuses, open, setOpen, reload, teamsError, lineageError, updatedAt } = props
      const roots = useMemo(() => buildCommandRoots(teams, lineage, sessions), [teams, lineage, sessions])
      const counts = useMemo(() => commandCounts(teams, lineage), [teams, lineage])
      if (roots.length === 0) return null
      const toggle = () => {
        if (typeof setOpen === 'function') setOpen(open !== true)
      }
      const summary = t('commandSummary').replace('{teams}', String(counts.teams)).replace('{agents}', String(counts.agents))
      return h('div', { style: S.commandWrap, 'data-command-panel': '1' },
        h('div', { style: S.commandHead },
          h('button', {
            type: 'button',
            style: S.commandHeadMain,
            onClick: toggle,
            'aria-expanded': open === true,
            title: open === true ? t('commandHide') : t('commandShow'),
          },
            h('span', { style: S.commandChevron }, open === true ? '▾' : '▸'),
            h('span', { style: S.commandTitle }, t('commandTitle')),
            h('span', { style: S.commandSummary }, summary),
          ),
          typeof updatedAt === 'number' && updatedAt > 0 ? h('span', { style: S.commandUpdated }, compactAge(updatedAt)) : null,
          h('button', {
            type: 'button',
            style: S.commandRefresh,
            onClick: () => { if (typeof reload === 'function') void reload() },
            title: t('commandRefresh'),
          }, '↻'),
        ),
        open === true
          ? h('div', { style: S.commandBody },
            teamsError ? h('div', { style: S.commandError }, `${t('commandTeamsError')} · ${teamsError}`) : null,
            lineageError ? h('div', { style: S.commandError }, `${t('commandLineageError')} · ${lineageError}`) : null,
            roots.map(root => h(CommandNodeView, { key: root.id, node: root, t, statuses, openRow: props.openRow, root: true, depth: 0 })),
          )
          : null,
      )
    }
