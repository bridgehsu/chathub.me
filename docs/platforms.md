# 支持的平台

ChatHub 通过内嵌页面加载各平台的官方网页版。每个账号使用独立会话。

| 平台 | 网页版 | 多账号 | 备注 |
|---|---|---|---|
| Telegram | [web.telegram.org](https://web.telegram.org) | 支持 | 按网页版流程登录 |
| Discord | [discord.com/app](https://discord.com/app) | 支持 | 需要较新的内置浏览器，否则可能被拦截 |
| WhatsApp | [web.whatsapp.com](https://web.whatsapp.com) | 支持 | 使用手机扫码登录 |

网页版能做什么，以各平台官方页面为准。

## 接入新平台

内置平台在首次启动时写入本地数据库的 `platforms` 表。之后再修改 `electron/db.js` 里的 `DEFAULT_PLATFORMS`，不会自动出现在已经使用过的安装中。

新增平台还需要在 `renderer/src/components/platform-icon.tsx` 中补充对应图标，否则会显示默认图标。平台的 `key` 会用于会话命名。

::: warning 提示
部分平台限制自动化工具。请遵守对应平台的服务条款，不要用 ChatHub 做网页版本身不允许的操作。
:::
