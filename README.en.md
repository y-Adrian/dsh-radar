# dsh-radar

**dsh-radar** (npm package: `dsh-radar-board`) is a DeepSeek Harness plugin that turns the right sidebar into a cross-session dispatch board — one queue for every session. The session-header button, right-sidebar tab and panel title all read `dsh-radar`; "cross-session dispatch board" describes what it does.

![dsh-radar demo](docs/demo.gif)

Storefront screenshots are declared in `screenshots.json` at the repo root (`assets/screenshot-1.png` to `screenshot-3.png`, 1120×1600), generated together with the demo GIF by `npm run demo:gif`.

*Demo: running / waiting-approval / finished states, the two-step confirmation for a read-only approval, and the card moving to "Finished" after approval.*

- **Queue sections** — Doing / Waiting for you / Finished. Cards sort by CFS virtual runtime and priority, with five priority levels, a live run clock, and finished cards that stay until you look at them.
- **Approve in place** — sessions waiting for approval, answers or plan review show up as cards; approve or reject from the panel. New requests ring a chime and raise a toast, and are handled in arrival order.
- **Understand before approving** — approval cards and the detail menu translate tool names, commands, paths and diffs into a readable summary, tinting risky fields (delete / overwrite / write).
- **Manual columns** — drag a card into another column to override its state for 30 minutes; the card is tagged "manual".
- **Collapsed groups keep alerts** — a collapsed group still shows a ⚠ count when it holds waiting sessions; question / plan-review cards get an "open to handle" hint.
- **In-card actions** — answer questions and plan reviews directly in the card; running sessions expand to a ↩ reply box so you never leave the panel.
- **Usage and timeline** — the token count sits on each card; expanding shows the last 12 messages as one-line summaries with relative timestamps.
- **Desktop notifications** — while the tab is hidden, new waiting requests and finished runs raise a system notification (after permission); clicking it jumps back to the session.
- **Alert settings** — the 🔔 menu holds chime toggles, the stall threshold, and a quiet section: Do not disturb (mutes desktop alerts, Webhook push and sounds), muted workspaces, and a priority threshold (All / P1–2 / P1 only). Multiple events in one pass merge into one system notification; the tab title shows the pending count (`⚠N`).
- **Cross-window reminder centre** — the 🔔 menu shows the live desktop-notification permission state (not enabled / allowed / blocked by the browser / unsupported), with one click to request or re-request it. A "notify even while the window is focused" switch covers the case where you are looking at another tab or app; the Badging API sets the Dock / taskbar app badge where supported and falls back to the `⚠N` title badge. Clicking a system notification jumps back to that session. The menu also adapts to narrow sidebars and viewport edges, so its bottom buttons are no longer clipped.
- **Webhook push** — configure a WeCom, Feishu / Lark or DingTalk official bot Webhook from the same menu (https on the default port, host whitelist), then save, enable and send a test with a visible delivery or failure reason. Finished or needs-you events in one pass merge into a single group message; Do not disturb, muted workspaces and the priority threshold apply here too. The URL stays in local `localStorage`; the local DSH host performs the send and never logs the URL or its key.
- **Daily digest** — optionally push one "finished yesterday / pending now" digest per day over desktop notification or Webhook. It is sent at most once per day, recorded as "sent today" only after a channel succeeds, and otherwise retries when you reopen the panel or on the next day. Finished counts stay local; finished markers from older versions are included.
- **Spend guard** — the local host reads DSH's price book (default `~/.dsh/storages/dsh-context/price-book.v1.json`, override with `DSH_RADAR_PRICE_BOOK`, cached in-process for 5 minutes) and converts each run's input, output and cache-read / cache-write tokens to US dollars; unpriced calls are counted separately and never folded into the estimate. Every task card shows its run cost with an itemised tooltip; the "Today's spend" bar groups spend by workspace against optional daily budgets and turns an over-budget workspace red. The 🔔 menu sets per-workspace budgets and a "Burning?" token threshold (50k by default; a running session with no new activity for 10 minutes whose cumulative usage reaches the threshold gets the tag). Missing prices or budgets never stop the board.
- **Multi-agent command view** — the top of the panel merges AgentTeams teams, members, tasks and dependencies, names the current blocking bottleneck (for example "blocked on Review, waiting on @worker's implementation task"), shows each member's current task and pending-approval state (a member whose task is held up by a dependency gets a "Waiting on dependency" tag), and folds subagent sessions into a parent/child lineage tree using persisted session links. Click a captain, member, subagent or ordinary session node to open that session; when AgentTeams is not installed or one source fails, the view degrades silently without affecting the rest of the board. On DSH 0.4+ hosts where AgentTeams' own state route fails (older releases read the removed `workspace.path`), radar falls back to a local read-only compatibility reader of `.agent-teams` team state, so the command view keeps working.
- **Stalled detection** — a running session with no new events for 15 minutes gets a "stalled?" tag; the threshold is configurable (10/15/30 min) from the 🔔 menu.
- **Task queue** — the collapsible "⚡ Task queue" section takes prompts; Start runs them one by one in priority order (P1 first, then FIFO), either in a new session or in the chosen one. Each row can change priority, retry or remove; a run that needs approval or an answer waits as "Waiting for you" until you handle it. Open "Relay steps" to chain follow-ups: one per line, each is sent back to the same session automatically when the previous step finishes (rows show "Relay x/y"); if a send fails, Retry sends the failed step again rather than repeating a finished one.
- **Keyboard** — `/` focuses search, `j`/`k` (or arrows) move the selection, `Enter` opens the session, `Alt+←/→` switches columns; the approval menu traps Tab and closes on Esc.
- **Workspace filter** — header chips group sessions by working-directory basename; clicking one narrows the queue and the choice is remembered locally.
- **Snooze** — ⏸ hides a card for 30 minutes; "restore snoozed" brings them all back. Hidden cards don't consume quota and return on their own.
- **Batch approve** — read-only tools (read / glob / grep / list / search) waiting for approval surface a "approve read-only (n)" chip: the first click arms, the second confirms. Writes, commands and network requests are never batch-approved.
- **Batch operations** — "Select" puts checkboxes on cards; snooze or reprioritize the whole selection at once.
- **Finished archive** — toggle finished cards on/off (persisted) or clear every marker. Sessions DSH reports as finished but not yet viewed are also counted and shown, and `status:done` matches them; clearing local markers never hides a session that is still running or waiting for you.
- **Queue export** — copy the filtered queue as a Markdown checklist.
- **Search syntax** — `@workspace`, `status:running|approval|question|plan|done|stalled`, `p:1-5`, combined with free text.
- **Cross-session content search** — free words are also matched against every session's prompts and answers (host-cached corpus, up to 80 sessions, 3 snippet hits per session) with highlighted snippets that jump to the session; `@workspace` / `status:` / `p:` filters stay out of the content query.
- **Cross-session answers** — the "Ask all sessions" section at the top of the panel takes a natural-language question, first probes DSH's `sessionSearch` index (falling back to locally folded recent sessions when the index is unavailable), ranks prompt / answer excerpts and sends a bounded set of them to the current DSH default model for a grounded answer with `[n]` citations. Citations and the source cards below (title, workspace, turn and excerpt) jump back to the original session. Missing sources, no default model, model timeouts or failures are reported explicitly while retrieved sources are kept; nothing is ever written to any session.
- **Email feedback** — the board footer has a prominent pill-shaped "✉️ Email feedback" button showing `dsh_radar@163.com`. Clicking it opens your default mail client with a prefilled subject and body template: the template lists both `[ ] Bug report` and `[ ] Feature idea` so you keep whichever one you need, and already contains fields for details, steps to reproduce, expected behaviour, an optional contact and removable runtime info (only plugin / DSH versions, browser language, OS / browser and viewport — no session content is read or uploaded). Browsers use a native `mailto:` link; the DSH Desktop shell blocks `mailto:`, so there the button calls the local host's `POST /plugins/dsh-radar/open-email` route to open your mail client. If it cannot be opened, the footer offers "Copy email" and "Copy template" fallbacks; GitHub issue forms remain a secondary route.
- **Cross-session memory** — once you open dsh-radar in any session, switching to a session without it opens it in that session's right sidebar too; closing it turns the choice off so new sessions stay clean, until you open it again from the `dsh-radar` header button or the Sidebar guide page (stored in `localStorage['dsh-radar:board-on']`).
- **Completion chime** — a softer tone plays when a run finishes unread; the 🔔 menu can mute it.
- **Privacy** — the list only shows the first prompt, last answer, turn count and token usage of each session. Timelines are fetched on demand (last 12 summaries) and folded locally by `sessionQuery`. Cost estimates read only the local price book and local session usage; budgets and burn thresholds stay in local `localStorage`. Except when you configure and enable a Webhook, the plugin only requests same-origin routes on the local DSH host (relative `/plugins/dsh-radar/...` paths) plus the local AgentTeams plugin's own read-only state route (`/plugins/dsh-agent-teams/state?summary=1`), and connects to no third-party service — that is the Network capability the market's static scan reports. When the AgentTeams state route fails, the local host falls back to a read-only parse of the workspace's `.agent-teams` state directory to build the same command-view snapshot; mailboxes contribute unread counts only and message bodies are never returned to the browser. With a Webhook enabled, the host posts to the bot URL you configured; the payload contains only reminder event titles, session titles or digest counts (no conversation body) and never your API key; URLs are never logged. Your messaging provider's own terms apply.
- **Cross-session answers** — only when you ask a question are the question and the bounded matching session excerpts sent to the current DSH default model through DSH's existing model channel; if there are no sources or no model the request is not sent, and logs never record the question text.

## Install

Requires DSH ≥ 0.2.2-rc.5 and Node ≥ 22.15; unit tests and the Playwright e2e have been verified on DSH 0.2.2-rc.5 and 0.4.0-rc.1.

```bash
dsh plugin add dsh-radar-board
# or from source
dsh plugin --profile desktop add github:y-Adrian/dsh-radar
```

## Usage

After installing and refreshing the DSH web interface, open **dsh-radar** from either entry point:

- **Session header** — open any session and click the `dsh-radar` button (radar icon) in the top-right header.
- **Right sidebar** — open the sidebar tab menu and choose `dsh-radar`.

The panel title also reads `dsh-radar`. It shows every session in one cross-session queue:

1. **Read the queue** — sessions are grouped into Doing / Needs you / Done. Search, workspace filters and priorities sit at the top; cards carry a summary, an outline index, token usage and a recent-message timeline.
2. **Act in place** — approvals, plan reviews and questions appear under "Needs you"; approve, reject or answer without opening the session. Use "Open" when you need the full conversation.
3. **Run prompts in bulk** — expand "⚡ Task queue", write a prompt, pick a priority and target session (empty creates a new session), then press Start to run them in P1 → P5 order. For multi-step work, open "Relay steps" and put one follow-up prompt per line; each next line goes to the same session when the current step finishes.
4. **Clean up** — use the header to batch actions, snooze a session for 30 minutes, hide or clear "Done" cards, and export the filtered queue.
5. **Cross-session questions** — expand "Ask all sessions" at the top of the panel and ask a natural-language question (for example "What did the last research conclude?"), then press Enter or click "Ask". While waiting, "Asking…" appears with a Cancel button. Citations `[n]` and the source cards below open the matching session; missing sources or an unavailable model are explained in place.

See the [plugin site](https://y-adrian.github.io/dsh-radar/) for the full feature tour and screenshots.

## Feedback

Found a bug or have an idea? English and Chinese are both welcome. **Email is the primary route** and needs no GitHub account:

- 📮 **Feedback email: [dsh_radar@163.com](mailto:dsh_radar@163.com)** — describe what happened or what you would like to see. The email template already includes the plugin version, DSH version, OS / browser, viewport and repro-step fields to help us track it down faster.
- The board footer has a prominent **"✉️ Email feedback" button** and shows the feedback email directly. Clicking it opens your **default mail client** with a generated subject and body template — no dialog first, and nothing is auto-sent or uploaded; you can keep editing in your mail app before sending. Browsers use a native `mailto:` link; in DSH Desktop (whose shell blocks `mailto:`) the button asks the local host route to open the client instead, and if no client is configured or launch fails the board explains why and offers one-click "Copy email" and "Copy template" actions.
- The template lists both "`[ ] Bug report`" and "`[ ] Feature idea`" so **you keep whichever one applies** (the subject does not preselect a type). It also has sections for details, steps to reproduce, expected behaviour, an optional contact and default removable runtime info — only plugin / DSH versions, browser language, OS / browser and viewport, **with no session content read at all**.
- If no default mail client is configured, copy the template or address and send it from any mailbox; the fallback copy buttons report their result in place. Developers who prefer GitHub can still use the [bug form](https://github.com/y-Adrian/dsh-radar/issues/new?template=bug_report.yml) / [feature request form](https://github.com/y-Adrian/dsh-radar/issues/new?template=feature_request.yml); those links stay as a secondary route in the board footer and the [website feedback section](https://y-adrian.github.io/dsh-radar/#feedback-en). Please search existing issues first.

## Website

📄 <https://y-adrian.github.io/dsh-radar/> — bilingual (switch in the top bar, or `?lang=zh` / `?lang=en`), with a separate introduction and screenshot set in each language:

- `docs/index.html` is a single static page (no build, no external fonts or scripts); `docs/screenshots/{zh,en}-{overview,queue,reminders,command,cost,ask}.png` are the twelve captures (overview, task queue, reminder centre, multi-agent command view, spend guard and cross-session answers in both languages);
- `npm run shots` regenerates the screenshots by rendering the real `client.js` with Playwright (`scripts/site-shots.mjs`); the hero badge shows live npm downloads (this month + all time) from npm's official API — the page's only external request, dashes on failure;
- each release updates both panels and the "What's new" list; `npm run site:check` (also run by CI) enforces page version = `package.json` = `CHANGELOG` and that both panels and all screenshots exist. See [the publish flow](docs/publish.md).
- The older hand-drawn `docs/demo.gif` and `assets/screenshot-*.png` remain for the dsh-market storefront.

## Docs

- [Market entry](docs/market-entry.yml), [plugin details](docs/plugin-details.en.md)
- [Publish flow](docs/publish.md)

## License

MIT
