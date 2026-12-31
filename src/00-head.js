/**
 * Browser half of dsh-radar — the cross-session dispatch board.
 *
 * Data comes from two places:
 *  - live UI status from the framework hook seats (`useSessions`,
 *    `useSessionStatus`): running state, the pending interaction awaiting the
 *    user (approval / question), and completion-unread;
 *  - persisted summaries and user-message outlines from the Host route
 *    `/plugins/dsh-radar/sessions` (a cross-session projection read is
 *    unsupported, so the Host folds the logs).
 *
 * The board is read-only. It never answers, approves or stops anything: it
 * tells you which conversation is waiting and opens it.
 */

window.__ModuleLoader__.load({
  id: 'dsh-radar-board',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState } = React
    // Optional on purpose: unit-test shims only provide React. In the app this
    // lets the alerts menu portal out of the right Sidebar's clipping layer.
    let ReactDOM = null
    try { ReactDOM = require('react-dom') } catch {}
    const createPortal = ReactDOM !== null && typeof ReactDOM.createPortal === 'function' ? ReactDOM.createPortal : null

    const NS = 'radar.board'
    const PANEL_ID = 'radar'
    const ROUTE = '/plugins/dsh-radar/sessions'

    // Injected by scripts/build.mjs from package.json — shown in the footer and prefilled into issue links.
    const RADAR_VERSION = '__RADAR_VERSION__'
    const ISSUE_BASE = 'https://github.com/y-Adrian/dsh-radar/issues/new'
    // Email-first feedback channel: GitHub is not reliably reachable from mainland China.
    const FEEDBACK_EMAIL = 'dsh_radar@163.com'

    const SIDEBAR_TAB_ID = 'radar'
    const SIDEBAR_TAB_KIND = 'radar'
    /** Global (cross-session) switch: should the board be in every session's right Sidebar? */
    const BOARD_ON_KEY = 'dsh-radar:board-on'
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
    const OUTLINE_ROUTE = '/plugins/dsh-radar/outline'
    const REPLY_PATH = '/plugins/dsh-radar/reply'
    /** On-demand Tool call lookup for the approval detail menu. */
    const TOOLCALL_ROUTE = '/plugins/dsh-radar/toolcall'
    /** Cross-session content search (host folds prompts + answers). */
    const SEARCH_ROUTE = '/plugins/dsh-radar/search'
    /** Today's token spend per workspace (host folds usage + price book). */
    const SPEND_ROUTE = '/plugins/dsh-radar/spend'
    /** Desktop app: hand the feedback mailto to the OS mail client (the shell blocks mailto navigation). */
    const OPEN_EMAIL_ROUTE = '/plugins/dsh-radar/open-email'
    /** Board -> root overlay: show this pending approval menu. */
    const MENU_EVENT = 'dsh-radar:approval-menu'
    /** Root overlay -> board: close the approval menu. */
    const MENU_CLOSE_EVENT = 'dsh-radar:approval-menu-close'
