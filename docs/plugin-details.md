![dsh-radar in the right sidebar: columns, status colors, priority and ready queue](preview.svg)

## Feedback & suggestions

Found a bug or have an idea? English and Chinese are both welcome. Email **dsh_radar@163.com** directly — no GitHub account needed:

- The board footer has a quiet "Email feedback" text link in the same line as the version and GitHub links; the address `dsh_radar@163.com` appears in its tooltip and fallback. Clicking it opens your default mail client with a prefilled subject and body template. The template offers both "Bug report" and "Feature idea" options for you to keep whichever applies, and already includes fields for details, steps to reproduce, expected behaviour, an optional contact and removable runtime info (plugin / DSH versions, browser language, OS / browser and viewport only — no session content is read or uploaded). Browsers use a native `mailto:` link; since the DSH Desktop shell blocks `mailto:`, the link there calls the local host's `POST /plugins/dsh-radar/open-email` route to open your mail client.
- If no mail client is configured or launch fails, the footer shows "Copy email" and "Copy template" buttons with inline result feedback, so you can send the report to the address manually. Developers who prefer GitHub can still use the [bug form](https://github.com/y-Adrian/dsh-radar/issues/new?template=bug_report.yml) or [feature request form](https://github.com/y-Adrian/dsh-radar/issues/new?template=feature_request.yml).
