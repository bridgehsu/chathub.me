# 支持的平台

ChatHub 通过内嵌 `<webview>` 加载各平台的官方网页版，账号会话相互独立。

| 平台 | 网页版 | 多账号 | 备注 |
|---|---|---|---|
| Telegram | [web.telegram.org](https://web.telegram.org) | ✅ | Web K / Web Z 版均可登录 |
| Discord | [discord.com/app](https://discord.com/app) | ✅ | 支持多账号同时在线 |
| WhatsApp | [web.whatsapp.com](https://web.whatsapp.com) | ✅ | 扫码登录，支持代理环境扫码 |

## 接入新平台

平台配置存储在本地数据库 `platforms` 表中，内置三平台。如需接入新平台（如 Signal、Messenger、LINE 等），只需在 `electron/db.js` 的 `DEFAULT_PLATFORMS` 中添加一条记录：

```js
{ key: 'signal', name: 'Signal', color: '#3A76F0', url: 'https://signal.org' }
```

`key` 用于匹配左侧图标与 partition 命名，重启应用后新平台即出现在菜单栏。

::: warning 提示
各平台网页版的功能以官方网页版为准。部分平台（如 WhatsApp）对自动化工具有限制，请遵守平台服务条款。
:::
