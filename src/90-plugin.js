    /* ---------------------------------------------------------------- */
    /* Plugin                                                           */
    /* ---------------------------------------------------------------- */

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const locale = ctx.get('locale')
        const bound = locale !== undefined && typeof locale.bind === 'function' ? locale.bind(NS) : key => key
        if (locale !== undefined && typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, DICTS), 'session-board: dictionaries')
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

        const openSidebar = () => {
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
                id: 'session-board.guide',
                order: 60,
                title: () => bound('title'),
                description: () => bound('guideHint'),
                icon: BoardIcon,
              }],
            })
            if (typeof scope.effect === 'function') scope.effect(register, 'session-board: sidebar tab type')
            else register()
          })
        } catch {
          /* runtime without ctx.inject */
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
            console.warn('[dsh-session-board] cannot mount into', slot, error)
          }
        }

        mount('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'session-board',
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
          id: 'session-board-approval-menu',
          order: 55,
          locale: NS,
        }, ApprovalMenuOverlay))
        mount('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'session-board-approval-alert',
          order: 80,
          locale: NS,
        }, ApprovalAlert))
      },
    }
  },
})
