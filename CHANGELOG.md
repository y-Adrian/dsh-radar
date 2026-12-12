# Changelog

## 0.2.0 — 2026-12-12

- 发布就绪：MIT LICENSE、GitHub Actions CI、CHANGELOG、详情页预览图（docs/preview.svg）。
- 测试基建：本地 `react` devDependency 优先、profile 回退；新增字典 parity 测试；`npm test` 在干净环境可跑。
- 可维护性：`client.js` 由 `src/` 拆分后经 `scripts/build.mjs` 打包，产物仍为单文件。
- 体验：卡片支持键盘换列（Tab 聚焦后 Alt+←/→），批准菜单焦点陷阱与 Esc 关闭，会话执行完成时可选提示音。

## 0.1.0 — 2026-12-12

- 首个可用版本：右侧边栏调度台、CFS 优先级队列、待批准/待回答/待计划卡片与就地批准、中文转译与沙箱提权解释、三列看板（拖拽归类，30 分钟过期）、完成保留、声音与弹窗提醒、窄屏适配、5% 缩放。
