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

推送 `v*` tag 后，[`.github/workflows/release.yml`](../.github/workflows/release.yml) 会：安装依赖 → 语法检查 → 跑全部测试 → `npm publish --access public --provenance`。

要点：

- **Provenance** 要求仓库公开、workflow 有 `id-token: write`；发布记录会带构建来源徽标。
- CI 用 Automation token 发布，**不触发 2FA**；手动 `npm publish` 才需要动态码。
- 验证：`npm view dsh-radar-board version dist-tags`；
  还没升级的用户可用 `dsh plugin update dsh-radar-board`。
- 新版本发布后 24 小时内 `dsh plugin add` 需要显式写版本号（如 `dsh-radar-board@0.5.0`）。
