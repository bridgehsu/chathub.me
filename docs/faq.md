# 常见问题

## 登录态会丢失吗？

不会。每个账号使用独立的持久化 partition，cookie 与本地存储保存在 `~/Library/Application Support/chathub.me/Partitions/` 下，重启应用后保持登录。

## 多个账号会互相影响吗？

不会。每个账号是独立的浏览器会话（等同于独立用户配置文件），包括 Cookie、Cache、IndexedDB、代理配置均完全隔离。

## 配置了代理但连不上？

1. 在账号编辑对话框中点击「测试连接」，确认代理本身可用
2. 确认协议选择正确（SOCKS5 / HTTP / HTTPS）
3. 若代理需要账密认证，确认用户名密码填写完整
4. 注意：代理不可用时 ChatHub **不会**自动改走本机网络，避免真实 IP 泄漏——页面会显示连接错误并提供「修改代理」「重试」入口

## WhatsApp 提示浏览器不受支持？

ChatHub 已将 User-Agent 统一为标准 Chrome 格式。如果仍出现提示，请在 webview 中手动刷新，或确认代理出口 IP 所在地区支持 WhatsApp Web。

## 数据存在哪里？

- 账号、分组、代理配置：`userData/chathub.db`（SQLite，代理密码经 safeStorage 加密）
- 各账号的网页会话：`userData/Partitions/persist-*`
- 界面偏好（打开的标签、折叠状态）：`userData` 下的偏好存储

所有数据均在本机，不会上传到任何服务器。

## 支持哪些操作系统？

当前主要在 macOS 上开发与测试。Electron 跨平台，Windows / Linux 理论上可运行，但未做专项适配。

## 如何反馈问题或贡献代码？

项目托管于 GitHub，欢迎提交 Issue 与 Pull Request。
