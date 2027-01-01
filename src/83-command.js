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
    /** Entries with no activity in this rolling window are hidden. */
    const COMMAND_RECENT_WINDOW_MS = 5 * 24 * 60 * 60 * 1000
    const COMMAND_OPEN_KEY = 'dsh-radar:command-open'
    const COMMAND_MONITORED_KEY = 'dsh-radar:command-monitored-workspaces'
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

    /** null means every workspace (the default); an array is an explicit allow-list. */
    function loadCommandMonitoredWorkspaces() {
      try {
        const raw = window.localStorage.getItem(COMMAND_MONITORED_KEY)
        if (raw === null) return null
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return null
        const keys = []
        for (const key of parsed) {
          if (typeof key === 'string' && key !== '' && !keys.includes(key)) keys.push(key)
        }
        return keys
      } catch { return null }
    }

    function storeCommandMonitoredWorkspaces(keys) {
      try {
        if (keys === null || keys === undefined) {
          window.localStorage.removeItem(COMMAND_MONITORED_KEY)
          return
        }
        const clean = []
        for (const key of Array.isArray(keys) ? keys : []) {
          if (typeof key === 'string' && key !== '' && !clean.includes(key)) clean.push(key)
        }
        window.localStorage.setItem(COMMAND_MONITORED_KEY, JSON.stringify(clean))
      } catch { /* optional */ }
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
     * DSH archives a session and every subagent descendant, following only
     * subagent-origin parent links. Fold `archivedSessionIds` into that same
     * effective hidden set so the command view never renders archived cards.
     */
    function commandArchivedSessionIds(lineage, sessions, archivedSessionIds) {
      const archived = new Set()
      if (archivedSessionIds instanceof Set || Array.isArray(archivedSessionIds)) {
        for (const id of archivedSessionIds) if (typeof id === 'string' && id !== '') archived.add(id)
      }
      if (archived.size === 0) return archived
      const records = new Map()
      for (const summary of commandSessionMap(sessions).values()) {
        records.set(summary.id, { parentSession: summary.parentSession, origin: summary.origin })
      }
      for (const record of Array.isArray(lineage) ? lineage : []) {
        if (record === null || typeof record !== 'object' || typeof record.id !== 'string' || record.id === '') continue
        const previous = records.get(record.id) || {}
        records.set(record.id, {
          parentSession: typeof record.parentSession === 'string' && record.parentSession !== ''
            ? record.parentSession
            : previous.parentSession,
          origin: record.origin === 'subagent' ? 'subagent' : previous.origin,
        })
      }
      for (const id of records.keys()) {
        if (archived.has(id)) continue
        const visited = new Set()
        let current = id
        while (typeof current === 'string' && current !== '' && !visited.has(current)) {
          if (archived.has(current)) {
            archived.add(id)
            break
          }
          visited.add(current)
          const record = records.get(current)
          if (record === undefined || record.origin !== 'subagent' || typeof record.parentSession !== 'string' || record.parentSession === '') break
          current = record.parentSession
        }
      }
      return archived
    }

    function commandWorkspaceKey(cwd) {
      return cwdGroup(cwd) || '__unknown__'
    }

    function commandRootCwd(root) {
      const queue = [root]
      const seen = new Set()
      while (queue.length > 0) {
        const node = queue.shift()
        if (node === null || typeof node !== 'object' || seen.has(node.id)) continue
        seen.add(node.id)
        if (typeof node.cwd === 'string' && node.cwd !== '') return node.cwd
        for (const team of Array.isArray(node.teams) ? node.teams : []) {
          if (team !== null && typeof team === 'object' && typeof team.workspace === 'string' && team.workspace !== '') return team.workspace
        }
        for (const child of Array.isArray(node.children) ? node.children : []) queue.push(child)
      }
      return undefined
    }

    function commandNodesContain(root, id) {
      if (typeof id !== 'string' || id === '') return false
      const queue = [root]
      const seen = new Set()
      while (queue.length > 0) {
        const node = queue.shift()
        if (node === null || typeof node !== 'object' || seen.has(node.id)) continue
        seen.add(node.id)
        if (node.id === id) return true
        if (node.originalId === id) return true
        for (const team of Array.isArray(node.teams) ? node.teams : []) {
          if (team === null || typeof team !== 'object') continue
          if (team.captainSessionId === id) return true
          for (const member of Array.isArray(team.members) ? team.members : []) {
            if (member !== null && typeof member === 'object' && member.id === id) return true
          }
        }
        for (const child of Array.isArray(node.children) ? node.children : []) queue.push(child)
      }
      return false
    }

    /**
     * Latest observable activity for a team: its lifecycle timestamps, task
     * activity, and the captain/member session streams. AgentTeams state has
     * no single updatedAt, so use every trustworthy timestamp we already read.
     */
    function commandTeamLastActivity(team, sessionMap, activeSessionId, now) {
      let latest = 0
      const consider = (value) => {
        if (typeof value === 'number' && Number.isFinite(value) && value > latest) latest = value
      }
      if (team === null || typeof team !== 'object') return latest
      for (const key of ['createdAt', 'updatedAt', 'approvedAt', 'haltedAt']) consider(team[key])
      if (Array.isArray(team.tasks)) {
        for (const task of team.tasks) {
          if (task === null || typeof task !== 'object') continue
          consider(task.updatedAt)
          consider(task.createdAt)
        }
      }
      const considerSession = (id) => {
        if (typeof id !== 'string' || id === '') return
        const summary = sessionMap.get(id)
        if (summary !== undefined) consider(summary.updatedAt)
        if (id === activeSessionId) consider(now)
      }
      considerSession(team.captainSessionId)
      if (Array.isArray(team.members)) {
        for (const member of team.members) {
          if (member !== null && typeof member === 'object') considerSession(member.id)
        }
      }
      return latest
    }

    /**
     * Merge teams, session summaries and persisted lineage into root cards.
     * Team members shown inside a team card are removed from the generic
     * subagent branches (their own children are promoted, never lost).
     */
    function buildCommandRoots(teams, lineage, sessions, options) {
      const archivedSessionIds = options !== null && options !== undefined ? options.archivedSessionIds : undefined
      const requestedNow = options !== null && options !== undefined ? options.now : undefined
      const currentTime = typeof requestedNow === 'number' && Number.isFinite(requestedNow) ? requestedNow : Date.now()
      const recentCutoff = currentTime - COMMAND_RECENT_WINDOW_MS
      const activeSession = options !== null && options !== undefined && typeof options.activeSessionId === 'string'
        ? options.activeSessionId
        : ''
      const archived = commandArchivedSessionIds(lineage, sessions, archivedSessionIds)
      const teamList = (Array.isArray(teams) ? teams : []).filter(team => {
        if (team === null || typeof team !== 'object') return false
        return !(typeof team.captainSessionId === 'string' && archived.has(team.captainSessionId))
      })
      const sessionMap = commandSessionMap(sessions)
      const includeSessionIds = options !== null && options !== undefined && options.includeSessionIds instanceof Set
        ? options.includeSessionIds
        : null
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
        if (archived.has(record.id)) continue
        const node = ensure(record.id)
        if (typeof record.parentSession === 'string' && record.parentSession !== '') node.parentSession = record.parentSession
        if (record.origin === 'subagent') node.origin = 'subagent'
        if (typeof record.delegationDepth === 'number' && Number.isFinite(record.delegationDepth)) node.delegationDepth = record.delegationDepth
        if (typeof record.createdAt === 'number') node.createdAt = record.createdAt
        if (typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)) node.updatedAt = record.updatedAt
        if (typeof record.cwd === 'string' && record.cwd !== '') node.cwd = record.cwd
      }
      for (const summary of sessionMap.values()) {
        if (archived.has(summary.id)) continue
        const linked = summary.origin === 'subagent'
          || (summary.delegationDepth !== undefined && summary.delegationDepth > 0)
          || summary.parentSession !== undefined
        const requested = includeSessionIds !== null && includeSessionIds.has(summary.id)
        if (!nodes.has(summary.id) && !linked && !requested) continue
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
          if (archived.has(parentId)) break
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
      const teamLatest = new Map()
      for (const team of teamList) teamLatest.set(team, commandTeamLastActivity(team, sessionMap, activeSession, currentTime))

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
        const allChildren = []
        for (const childId of childIds) allChildren.push(...buildVisible(childId, next))
        const selfAt = Math.max(
          node.updatedAt || 0,
          node.createdAt || 0,
          node.id === activeSession ? currentTime : 0,
        )
        let latestAt = selfAt
        for (const child of allChildren) {
          latestAt = Math.max(latestAt, child.latestAt)
        }
        for (const team of teamForNode) {
          latestAt = Math.max(latestAt, teamLatest.get(team) || 0)
        }
        const teamsVisible = teamForNode.filter(team => Math.max(selfAt, teamLatest.get(team) || 0) >= recentCutoff)
        const children = allChildren.filter(child => child.latestAt >= recentCutoff)
        let teamCount = teamsVisible.length
        for (const child of children) teamCount += child.teamCount
        return [{
          id: node.id, title: node.title, cwd: node.cwd, updatedAt: node.updatedAt,
          origin: node.origin, parentSession: node.parentSession, isCaptain: node.isCaptain,
          synthetic: typeof node.id === 'string' && node.id.startsWith('__team__:'),
          teams: teamsVisible, children, latestAt, teamCount,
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
      return roots.filter(root => root.latestAt >= recentCutoff)
    }

    /**
     * Group every non-archived session page by workspace and keep every known
     * workspace header, including the current active workspace.
     */
    function buildCommandWorkspaces(teams, lineage, sessions, statuses, activeSessionId, archivedSessionIds, now) {
      const requestedNow = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
      const archived = commandArchivedSessionIds(lineage, sessions, archivedSessionIds)
      const sessionMap = commandSessionMap(sessions)
      const activeArchived = typeof activeSessionId === 'string' && archived.has(activeSessionId)
      const currentActive = typeof activeSessionId === 'string' && !activeArchived ? activeSessionId : ''
      // archivedSessionIds is applied inside buildCommandRoots as well, so
      // every remaining summary (idle and completed included) yields a page.
      const includedIds = new Set(sessionMap.keys())
      const roots = buildCommandRoots(teams, lineage, sessions, {
        includeSessionIds: includedIds,
        archivedSessionIds: archived,
        activeSessionId: currentActive,
        now: requestedNow,
      })
      const workspaces = new Map()
      const ensure = (cwd) => {
        const key = commandWorkspaceKey(cwd)
        if (!workspaces.has(key)) {
          workspaces.set(key, {
            key,
            label: cwdGroup(cwd) || '',
            cwd: typeof cwd === 'string' ? cwd : '',
            active: false,
            sessionIds: new Set(),
            sessionCount: 0,
            roots: [],
            teamCount: 0,
            agentCount: 0,
            latestAt: 0,
          })
        }
        const workspace = workspaces.get(key)
        if (typeof cwd === 'string' && cwd !== '' && workspace.cwd === '') workspace.cwd = cwd
        return workspace
      }
      for (const summary of sessionMap.values()) {
        if (archived.has(summary.id)) continue
        ensure(summary.cwd)
      }
      for (const record of Array.isArray(lineage) ? lineage : []) {
        if (record === null || typeof record !== 'object') continue
        if (typeof record.id === 'string' && archived.has(record.id)) continue
        if (typeof record.cwd === 'string' && record.cwd !== '') ensure(record.cwd)
      }
      for (const team of Array.isArray(teams) ? teams : []) {
        if (team === null || typeof team !== 'object') continue
        if (typeof team.captainSessionId === 'string' && archived.has(team.captainSessionId)) continue
        if (typeof team.workspace === 'string' && team.workspace !== '') ensure(team.workspace)
      }
      for (const root of roots) {
        const workspace = ensure(commandRootCwd(root))
        workspace.roots.push(root)
        if (root.origin !== 'subagent' && root.synthetic !== true && (root.parentSession === undefined || root.parentSession === '')) {
          workspace.sessionIds.add(root.id)
          workspace.sessionCount += 1
        }
      }

      const activeSummary = typeof activeSessionId === 'string' && !activeArchived ? sessionMap.get(activeSessionId) : undefined
      const activeRecord = typeof activeSessionId === 'string' && !activeArchived && Array.isArray(lineage)
        ? lineage.find(record => record !== null && typeof record === 'object' && record.id === activeSessionId)
        : undefined
      const activeCwd = activeSummary !== undefined && typeof activeSummary.cwd === 'string' && activeSummary.cwd !== ''
        ? activeSummary.cwd
        : activeRecord !== undefined && typeof activeRecord.cwd === 'string' ? activeRecord.cwd : undefined

      for (const workspace of workspaces.values()) {
        if (activeCwd !== undefined && commandWorkspaceKey(activeCwd) === workspace.key) workspace.active = true
        if (workspace.roots.some(root => commandNodesContain(root, activeSessionId))) workspace.active = true
        const agents = new Set()
        let teamCount = 0
        const visit = (node) => {
          if (node.origin === 'subagent') agents.add(node.id)
          for (const team of Array.isArray(node.teams) ? node.teams : []) {
            teamCount += 1
            for (const member of Array.isArray(team.members) ? team.members : []) {
              if (member !== null && typeof member === 'object' && typeof member.id === 'string' && member.id !== '') agents.add(member.id)
            }
          }
          for (const child of Array.isArray(node.children) ? node.children : []) visit(child)
        }
        for (const root of workspace.roots) {
          visit(root)
          workspace.latestAt = Math.max(workspace.latestAt, root.latestAt || 0)
        }
        workspace.teamCount = teamCount
        workspace.agentCount = agents.size
      }
      const list = [...workspaces.values()].filter(workspace => workspace.roots.length > 0).sort((a, b) =>
        Number(b.active) - Number(a.active)
        || b.latestAt - a.latestAt
        || String(a.label).localeCompare(String(b.label)))
      const counts = { teams: 0, agents: 0 }
      for (const workspace of list) {
        counts.teams += workspace.teamCount || 0
        counts.agents += workspace.agentCount || 0
      }
      return {
        workspaces: list,
        roots,
        counts,
        activeKey: (list.find(workspace => workspace.active) || {}).key || '',
      }
    }

    /**
     * Apply the user's workspace allow-list without touching the underlying
     * sources. null/undefined means monitor every workspace.
     */
    function filterCommandWorkspaces(view, monitoredKeys) {
      const all = Array.isArray(view && view.workspaces) ? view.workspaces : []
      const selected = monitoredKeys === null || monitoredKeys === undefined
        ? null
        : new Set(Array.isArray(monitoredKeys) || monitoredKeys instanceof Set ? monitoredKeys : [])
      if (selected === null) return view
      const workspaces = all.filter(workspace => selected.has(workspace.key))
      const counts = { teams: 0, agents: 0 }
      for (const workspace of workspaces) {
        counts.teams += workspace.teamCount || 0
        counts.agents += workspace.agentCount || 0
      }
      return {
        workspaces,
        roots: workspaces.flatMap(workspace => workspace.roots),
        counts,
        activeKey: (workspaces.find(workspace => workspace.active) || {}).key || '',
      }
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
      const { node, t, statuses, openRow, root, activeSessionId } = props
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
        node.id === activeSessionId ? h('span', { key: 'current', style: S.commandCurrentChip, 'data-command-current': '1' }, t('commandCurrentSession')) : null,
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
      const { node, t, statuses, openRow, root, depth, activeSessionId } = props
      return h('div', { style: root === true ? (node.id === activeSessionId ? S.commandRootCurrent : S.commandRoot) : S.commandBranch, 'data-command-root': root === true ? node.id : undefined },
        h(CommandNodeRow, { node, t, statuses, openRow, root, activeSessionId }),
        node.teams.length > 0 || node.children.length > 0
          ? h('div', { style: root === true ? S.commandRootBody : S.commandBranchBody },
            node.teams.map(team => h(CommandTeamCard, { key: commandTeamKey(team), team, t, statuses, openRow })),
            node.children.length > 0
              ? h('div', { style: S.commandChildren }, node.children.map(child => h(CommandNodeView, { key: child.id, node: child, t, statuses, openRow, root: false, depth: depth + 1, activeSessionId })))
              : null,
          )
          : null,
      )
    }

    function CommandWorkspaceSection(props) {
      const { workspace, t, statuses, openRow, activeSessionId, collapsed, onToggle } = props
      const label = workspace.label || t('commandUnknownWorkspace')
      const stats = [
        t('commandWorkspaceTeams').replace('{n}', String(workspace.teamCount)),
        t('commandWorkspaceAgents').replace('{n}', String(workspace.agentCount)),
        t('commandWorkspaceSessions').replace('{n}', String(workspace.sessionCount)),
      ].join(' · ')
      return h('div', {
        style: { ...S.commandWorkspace, ...(workspace.active === true ? S.commandWorkspaceActive : null) },
        'data-command-workspace': workspace.key,
        'data-workspace-active': workspace.active === true ? '1' : '0',
      },
        h('button', {
          type: 'button',
          style: S.commandWorkspaceHead,
          onClick: onToggle,
          'aria-expanded': collapsed !== true,
          'data-command-workspace-toggle': workspace.key,
          title: workspace.cwd || label,
        },
          h('span', { style: S.commandChevron }, collapsed === true ? '▸' : '▾'),
          h('span', { style: S.commandWorkspaceTitle }, label),
          workspace.active === true
            ? h('span', { style: S.commandCurrentChip, 'data-active-workspace-chip': '1' }, t('commandActiveWorkspace'))
            : null,
          h('span', { style: S.commandWorkspaceMeta }, stats),
        ),
        collapsed === true
          ? null
          : h('div', { style: S.commandWorkspaceBody },
            workspace.roots.length === 0
              ? h('div', { style: S.commandEmptyLine }, t('commandWorkspaceEmpty'))
              : workspace.roots.map(root => h(CommandNodeView, {
                key: root.id,
                node: root,
                t,
                statuses,
                openRow,
                activeSessionId,
                root: true,
                depth: 0,
              })),
          ),
      )
    }

    function CommandWorkspacePicker(props) {
      const { t, workspaces, monitored, onToggle, onSelectAll, onClear } = props
      const selected = monitored === null || monitored === undefined ? null : new Set(monitored)
      const checkedCount = selected === null ? workspaces.length : workspaces.filter(workspace => selected.has(workspace.key)).length
      return h('div', { style: S.commandScopePanel, 'data-command-scope-panel': '1' },
        h('div', { style: S.commandScopeTop },
          h('span', { style: S.commandScopeHeading }, t('commandScopeTitle')),
          h('div', { style: S.commandScopeActions },
            h('button', {
              type: 'button',
              style: S.commandScopeAction,
              disabled: checkedCount === workspaces.length,
              onClick: onSelectAll,
              'data-command-scope-action': 'all',
            }, t('commandScopeSelectAll')),
            h('button', {
              type: 'button',
              style: S.commandScopeAction,
              disabled: checkedCount === 0,
              onClick: onClear,
              'data-command-scope-action': 'clear',
            }, t('commandScopeClear')),
          ),
        ),
        h('div', { style: S.commandScopeList }, workspaces.map(workspace => {
          const checked = selected === null || selected.has(workspace.key)
          const label = workspace.label || t('commandUnknownWorkspace')
          const meta = [
            t('commandWorkspaceTeams').replace('{n}', String(workspace.teamCount)),
            t('commandWorkspaceAgents').replace('{n}', String(workspace.agentCount)),
          ].join(' · ')
          return h('label', {
            key: workspace.key,
            style: S.commandScopeItem,
            'data-command-scope-workspace': workspace.key,
          },
            h('input', {
              type: 'checkbox',
              checked,
              onChange: () => { if (typeof onToggle === 'function') onToggle(workspace.key, !checked) },
              'data-command-scope-checkbox': workspace.key,
            }),
            h('span', { style: S.commandScopeItemName, title: workspace.cwd || label }, label),
            workspace.active === true ? h('span', { style: S.commandCurrentChip }, t('commandActiveWorkspace')) : null,
            h('span', { style: S.commandScopeItemMeta }, meta),
          )
        })),
      )
    }

    function CommandPanel(props) {
      const { t, teams, lineage, sessions, statuses, open, setOpen, reload, teamsError, lineageError, updatedAt, activeSessionId, archivedSessionIds, now } = props
      const clock = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
      const source = useMemo(
        () => buildCommandWorkspaces(teams, lineage, sessions, statuses, activeSessionId, archivedSessionIds, clock),
        [teams, lineage, sessions, statuses, activeSessionId, archivedSessionIds, clock],
      )
      const [monitored, setMonitored] = useState(() => loadCommandMonitoredWorkspaces())
      const monitoredList = Array.isArray(monitored) ? monitored : null
      const view = useMemo(
        () => filterCommandWorkspaces(source, monitoredList),
        [source, monitoredList],
      )
      const [collapsedWorkspaces, setCollapsedWorkspaces] = useState({})
      const [scopeOpen, setScopeOpen] = useState(false)
      // Keep hook order stable while team/lineage/session sources load.
      if (source.workspaces.length === 0) return null
      const counts = view.counts
      const totalWorkspaces = source.workspaces.length
      const monitoredSet = monitoredList === null ? null : new Set(monitoredList)
      const activeWorkspace = source.workspaces.find(workspace => workspace.active === true)
      const activeHidden = activeWorkspace !== undefined && monitoredSet !== null && !monitoredSet.has(activeWorkspace.key)
      const toggle = () => {
        if (typeof setOpen === 'function') setOpen(open !== true)
      }
      const toggleWorkspace = (key) => setCollapsedWorkspaces(previous => ({ ...previous, [key]: previous[key] !== true }))
      const updateMonitored = (keys) => {
        setMonitored(keys)
        storeCommandMonitoredWorkspaces(keys)
      }
      const toggleMonitored = (key, checked) => {
        const known = source.workspaces.map(workspace => workspace.key)
        const next = new Set(monitoredSet === null ? known : monitoredSet)
        if (checked) next.add(key)
        else next.delete(key)
        const selectedKeys = known.filter(item => next.has(item))
        updateMonitored(selectedKeys.length === known.length ? null : selectedKeys)
      }
      const scopeValue = monitoredSet === null
        ? t('commandScopeAll').replace('{n}', String(totalWorkspaces))
        : t('commandScopeCount').replace('{selected}', String(view.workspaces.length)).replace('{total}', String(totalWorkspaces))
      const summary = t('commandSummary')
        .replace('{teams}', String(counts.teams))
        .replace('{agents}', String(counts.agents))
        .replace('{workspaces}', String(view.workspaces.length))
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
            h('div', { style: S.commandScopeBar, 'data-command-scope-bar': '1' },
              h('button', {
                type: 'button',
                style: S.commandScopeToggle,
                onClick: () => setScopeOpen(previous => !previous),
                'aria-expanded': scopeOpen === true,
                'data-command-scope-toggle': '1',
                title: t('commandScopeTitle'),
              },
                h('span', { style: S.commandScopeLabel }, t('commandScopeLabel')),
                h('span', { style: S.commandScopeValue }, scopeValue),
                h('span', { style: S.commandChevron }, scopeOpen === true ? '▴' : '▾'),
              ),
              activeHidden
                ? h('span', { style: commandChipStyle('warn'), 'data-command-active-hidden': '1' }, t('commandScopeActiveHidden'))
                : null,
            ),
            scopeOpen === true
              ? h(CommandWorkspacePicker, {
                t,
                workspaces: source.workspaces,
                monitored: monitoredList,
                onToggle: toggleMonitored,
                onSelectAll: () => updateMonitored(null),
                onClear: () => updateMonitored([]),
              })
              : null,
            view.workspaces.length === 0
              ? h('div', { style: S.commandEmptyLine, 'data-command-scope-empty': '1' }, t('commandScopeNone'))
              : view.workspaces.map(workspace => h(CommandWorkspaceSection, {
                key: workspace.key,
                workspace,
                t,
                statuses,
                openRow: props.openRow,
                activeSessionId,
                collapsed: collapsedWorkspaces[workspace.key] === true,
                onToggle: () => toggleWorkspace(workspace.key),
              })),
          )
          : null,
      )
    }
