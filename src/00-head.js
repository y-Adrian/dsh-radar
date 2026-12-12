/**
 * Browser half of dsh-session-board — the cross-session dispatch board.
 *
 * Data comes from two places:
 *  - live UI status from the framework hook seats (`useSessions`,
 *    `useSessionStatus`): running state, the pending interaction awaiting the
 *    user (approval / question), and completion-unread;
 *  - persisted summaries and user-message outlines from the Host route
 *    `/plugins/dsh-session-board/sessions` (a cross-session projection read is
 *    unsupported, so the Host folds the logs).
 *
 * The board is read-only. It never answers, approves or stops anything: it
 * tells you which conversation is waiting and opens it.
 */

window.__ModuleLoader__.load({
  id: 'dsh-session-board',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState } = React

    const NS = 'session-board.board'
    const PANEL_ID = 'session-board'
    const ROUTE = '/plugins/dsh-session-board/sessions'

    const SIDEBAR_TAB_ID = 'session-board'
    const SIDEBAR_TAB_KIND = 'sessionBoard'
    /**
     * The board refreshes from pushes, not from a timer: session activity
     * arrives through the client session list (updatedAt/running), and one
     * coalesced fetch lands shortly after the burst. The safety poll only
     * covers missed pushes (reconnects, dropped events).
     */
    const ACTIVITY_DEBOUNCE_MS = 700
    const ACTIVITY_PENDING_RETRY_MS = 300
    const SAFETY_POLL_MS = 60_000
    /** Same safety net while anything runs: a dropped push must not stall the board. */
    const SAFETY_POLL_ACTIVE_MS = 30_000
    /** On-demand turn outline for one expanded card. */
    const OUTLINE_ROUTE = '/plugins/dsh-session-board/outline'
    /** On-demand Tool call lookup for the approval detail menu. */
    const TOOLCALL_ROUTE = '/plugins/dsh-session-board/toolcall'
    /** Board -> root overlay: show this pending approval menu. */
    const MENU_EVENT = 'dsh-session-board:approval-menu'
    /** Root overlay -> board: close the approval menu. */
    const MENU_CLOSE_EVENT = 'dsh-session-board:approval-menu-close'
