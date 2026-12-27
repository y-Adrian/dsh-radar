# 发布流程

## 一次性准备

1. 在 npm 建一个 **Automation**（或 granular、仅限本包）token：<https://www.npmjs.com/settings/~/tokens>；
2. GitHub 仓库 → **Settings → Secrets and variables → Actions** → 新建 `NPM_TOKEN`，值粘贴该 token；
3. 确认 `package.json` 的 `repository`、`homepage`、`version` 已更新。

## 每次发版

```bash
npm version patch   # 或 minor / major，会改 package.json 并打本地 tag
git push origin main --tags
```

推送 `v*` tag 后，[`.github/workflows/release.yml`](../.github/workflows/release.yml) 会：安装依赖 → 语法检查 → 跑全部测试 → `npm publish --access public --provenance` → 用 CHANGELOG 第一个版本的条目 **自动创建 GitHub Release**（`Latest` 自动指向最新版本）。

> 若某个版本当初没打 tag（例如 0.4.6 是手动发布），可以补一个 tag 再手动建 release：`gh release create v0.4.6 --title "dsh-radar 0.4.6" --notes-file <(...)`；用 GitHub API 创建 tag（而不是 `git push`）不会触发发布流水线，避免重复发布。

要点：

- **Provenance** 要求仓库公开、workflow 有 `id-token: write`；发布记录会带构建来源徽标。
- CI 用 Automation token 发布，**不触发 2FA**；手动 `npm publish` 才需要动态码。
- 验证：`npm view dsh-radar-board version dist-tags`；
  还没升级的用户可用 `dsh plugin update dsh-radar-board`。
- 新版本发布后 24 小时内 `dsh plugin add` 需要显式写版本号（如 `dsh-radar-board@0.5.0`）。

## 发布前顺手更新官网

官网是 `docs/index.html`（GitHub Pages，单文件 + `docs/screenshots/` 十二张图）：

1. 改 `docs/index.html` 里 **中文面板** 与 **英文面板** 两处：功能卡片、`最近更新` 列表、`vX.Y.Z` 版本徽标（两处）；
   以及安装说明里「锁定版本」示例 `dsh-radar-board@X.Y.Z`（中英两处，`site:check` 会校验它等于当前版本）；
2. 新功能涉及界面变化时，重新生成中英截图：`npm run shots`（Playwright 渲染真实 `client.js`，输出 `docs/screenshots/{zh,en}-{overview,queue,reminders,command,cost,ask}.png`）；
3. `npm run site:check` 会校验：页面版本 = `package.json` = `CHANGELOG` 顶部版本、中英两个面板都有内容、十二张截图存在且被引用、`最近更新` 列出了最新 4 个版本、没有本地路径或旧包名。CI 的 `ci.yml` 也会跑这项检查，忘改官网会直接标红。
4. 推 `main` 后 GitHub Pages 自动重建（源：`main` 分支 `/docs`）。
