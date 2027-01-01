![右侧边栏里的 dsh-radar：三列分组、状态色标、优先级与就绪队列](preview.svg)

## 反馈与建议

遇到问题或有功能建议，中英文都欢迎。国内用户可直接发邮件到 **dsh_radar@163.com**，无需 GitHub 账号：

- 面板底部用低调的「邮件反馈」文字链接提供入口，与版本号和 GitHub 链接排在同一行；邮箱 `dsh_radar@163.com` 显示在悬停提示与失败兜底里。点一下打开系统默认邮件客户端并生成主题和正文模板。模板同时包含「Bug / 问题反馈」和「功能建议」两项，由用户自行保留需要的那一项；已带好反馈内容、复现步骤、期望结果、可选联系方式和可删除的运行信息（仅插件 / DSH 版本、浏览器语言、系统和视口，不读取或上传任何会话内容）。浏览器使用原生 `mailto:`；DSH 桌面应用会拦截 `mailto:`，因此由本机 Host 的 `POST /plugins/dsh-radar/open-email` 路由调用邮件客户端。
- 未配置邮件客户端或打开失败时，面板会就地显示「复制邮箱」「复制反馈模板」按钮，并提示复制结果，再手动发送到上述邮箱。习惯 GitHub 的开发者也可以使用 [Bug 表单](https://github.com/y-Adrian/dsh-radar/issues/new?template=bug_report.yml) 或 [功能建议表单](https://github.com/y-Adrian/dsh-radar/issues/new?template=feature_request.yml)。
