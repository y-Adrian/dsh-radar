    /* ---------------------------------------------------------------- */
    /* Plugin                                                           */
    /* ---------------------------------------------------------------- */

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const locale = ctx.get('locale')
        const bound = locale !== undefined && typeof locale.bind === 'function' ? locale.bind(NS) : key => key
        if (locale !== undefined && typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, DICTS), 'radar: dictionaries')
        }

        const openSession = sessionId => {
          try {
            const workspace = ctx.get('uiWorkspace')
            if (workspace !== undefined && typeof workspace.openSession === 'function') {
              workspace.openSession(sessionId)
              return
            }
          } catch {
            /* not mounted yet — fall through */
          }
          try {
            const sessions = ctx.get('sessions')
            if (sessions !== undefined && typeof sessions.open === 'function') {
              sessions.open(sessionId)
              return
            }
          } catch {
            /* no client session face */
          }
          if (ctx.layout !== undefined && typeof ctx.layout.selectPanel === 'function') {
            ctx.layout.selectPanel(null)
          }
        }

        const openPage = () => {
          try {
            const layout = ctx.get('layout')
            if (layout !== undefined && typeof layout.selectPanel === 'function') {
              layout.selectPanel(PANEL_ID)
              return true
            }
          } catch {
            /* layout service not mounted yet */
          }
          try {
            if (ctx.layout !== undefined && typeof ctx.layout.selectPanel === 'function') {
              ctx.layout.selectPanel(PANEL_ID)
              return true
            }
          } catch {
            /* no layout face */
          }
          return false
        }

        const readBoardOn = () => {
          try {
            if (typeof window === 'undefined' || window.localStorage === undefined) return null
            const raw = window.localStorage.getItem(BOARD_ON_KEY)
            return raw === '1' ? true : raw === '0' ? false : null
          } catch {
            return null
          }
        }
        const writeBoardOn = on => {
          try {
            if (typeof window === 'undefined' || window.localStorage === undefined) return
            window.localStorage.setItem(BOARD_ON_KEY, on ? '1' : '0')
          } catch {
            /* storage may be unavailable */
          }
        }

        const openSidebar = () => {
          writeBoardOn(true)
          try {
            const right = ctx.get('sidebarRight')
            if (right !== undefined && typeof right.openTab === 'function') {
              right.openTab(SIDEBAR_TAB_KIND)
              return true
            }
          } catch {
            /* sidebar-right bundle not loaded */
          }
          // Without a right Sidebar the same board is still reachable: fall back
          // to the full page rather than doing nothing.
          return openPage()
        }

        // The right Sidebar accepts one tab type per id/kind. Register lazily so a
        // profile without the sidebar-right bundle simply gets no tab.
        try {
          ctx.inject(['sidebarRightTabs'], scope => {
            const register = () => scope.sidebarRightTabs.register({
              id: SIDEBAR_TAB_ID,
              kind: SIDEBAR_TAB_KIND,
              priority: 'extension',
              title: () => bound('navLabel'),
              guide: [{
                id: 'radar.guide',
                order: 60,
                title: () => bound('title'),
                description: () => bound('guideHint'),
                icon: BoardIcon,
              }],
            })
            if (typeof scope.effect === 'function') scope.effect(register, 'radar: sidebar tab type')
            else register()
          })
        } catch {
          /* runtime without ctx.inject */
        }

        // DSH keeps each session's right-Sidebar layout separately, so a tab
        // opened in one session would be missing after switching sessions.
        // One global preference (`dsh-radar:board-on`) plus the sidebar's
        // `mounted` / `openTabs` observables keep the board in every session
        // once the user turned it on, and leave it off after they close it.
        try {
          ctx.inject(['sidebarRight'], scope => {
            const right = scope.sidebarRight !== undefined ? scope.sidebarRight : ctx.get('sidebarRight')
            if (right === undefined || right === null || right.mounted === undefined || typeof right.openTab !== 'function') return
            let knownSession
            let knownHad = false
            let ensureTimer = 0
            let attempts = 0

            const hasBoard = sessionId => {
              if (sessionId === undefined || sessionId === null) return false
              try {
                const list = right.openTabs !== undefined && typeof right.openTabs.getSnapshot === 'function'
                  ? right.openTabs.getSnapshot()
                  : []
                return (list || []).some(tab => tab.sessionId === sessionId && tab.kind === SIDEBAR_TAB_KIND)
              } catch {
                return false
              }
            }

            const stopEnsure = () => {
              if (ensureTimer) {
                try { window.clearTimeout(ensureTimer) } catch { /* no timers */ }
                ensureTimer = 0
              }
            }

            const ensure = () => {
              ensureTimer = 0
              const sessionId = right.mounted.getSnapshot()
              if (sessionId === undefined || sessionId === null) return
              if (readBoardOn() !== true || hasBoard(sessionId)) return
              attempts += 1
              try {
                right.openTab(SIDEBAR_TAB_KIND)
              } catch {
                // A freshly switched-to session's Seat may not have adopted its
                // store yet; retry briefly until it does (or the session changes).
                if (attempts < 40) {
                  try { ensureTimer = window.setTimeout(ensure, 60) } catch { /* no timers */ }
                }
              }
            }

            const sync = () => {
              const sessionId = right.mounted.getSnapshot()
              const had = hasBoard(sessionId)
              if (sessionId !== knownSession) {
                knownSession = sessionId
                knownHad = had
                attempts = 0
                stopEnsure()
                if (sessionId !== undefined && sessionId !== null) {
                  if (readBoardOn() === null && had) writeBoardOn(true)
                  if (readBoardOn() === true) ensure()
                }
                return
              }
              if (knownHad && !had) writeBoardOn(false)               // user closed the board
              else if (!knownHad && had) writeBoardOn(true)          // opened from the Sidebar guide page
              knownHad = had
            }

            if (typeof scope.effect === 'function') {
              scope.effect(() => {
                const offMounted = typeof right.mounted.subscribe === 'function' ? right.mounted.subscribe(sync) : null
                const offTabs = right.openTabs !== undefined && typeof right.openTabs.subscribe === 'function' ? right.openTabs.subscribe(sync) : null
                sync()
                return () => {
                  stopEnsure()
                  if (typeof offMounted === 'function') offMounted()
                  if (typeof offTabs === 'function') offTabs()
                }
              }, 'radar: sidebar session sync')
            } else {
              sync()
            }
          })
        } catch {
          /* runtime without sidebarRight or ctx.inject */
        }

        // The board lives in the right Sidebar as a tab, opened from the
        // Session header chip (or the Sidebar's guide page). Nothing floats and
        // nothing occupies the left sidebar; `main` stays as the full page the
        // chip falls back to when the right Sidebar is unavailable. A pending
        // approval request rings instead of showing a floating card.
        const mount = (slot, register) => {
          try {
            ctx.slots.inject(slot, register)
          } catch (error) {
            // A future DSH may rename slots; keep the rest of the plugin alive.
            console.warn('[dsh-radar] cannot mount into', slot, error)
          }
        }

        mount('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'radar',
          order: 90,
          locale: NS,
          inject: () => ({ openSidebar }),
        }, HeaderAction))
        mount('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ openSession }),
        }, BoardPage))
        mount('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: SIDEBAR_TAB_ID,
          locale: NS,
          inject: () => ({ openSession }),
        }, BoardPage))
        mount('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'radar-approval-menu',
          order: 55,
          locale: NS,
        }, ApprovalMenuOverlay))
        mount('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'radar-approval-alert',
          order: 80,
          locale: NS,
        }, ApprovalAlert))
      },
    }
  },
})
