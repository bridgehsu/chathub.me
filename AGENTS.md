# ChatHub

聚合 Telegram / Discord / WhatsApp 的 Electron 桌面客户端。Electron 主进程 + React 渲染层。

## 结构

- `electron/main.js` — 主进程（ESM）：BrowserWindow、IPC、dev URL 加载（`CHATHUB_DEV_URL`）、session 分区管理
- `electron/db.js` — `sql.js`（WASM SQLite）封装，DB 在 `app.getPath('userData')/chathub.db`
- `electron/proxy.js` — 账号级代理（HTTP/HTTPS/SOCKS5），在 webview 加载前应用到对应 session；密码用 `safeStorage` 加密且不传给渲染层
- `electron/preload.cjs` — contextBridge，暴露 `window.chathub` API（类型见 `renderer/src/lib/chathub.ts`）
- `renderer/` — React 19 + TS + Vite 6 + Tailwind v4 + shadcn/ui（组件在 `renderer/src/components/ui/`，`@` 别名指向 `src/`）

## 多账号原理

每个账号独立 webview partition：`persist:{platform_key}-{account_id}`，登录态互相隔离；删除账号时 `session.fromPartition(p).clearData()` 清会话。`<webview>` 在 `chat-webview.tsx` 中渲染、由 `renderer/src/lib/use-webview.ts` 控制，partition 必须先于 src 设置。每个打开的标签常驻一个 `<webview>`，切换时只隐藏，关闭标签才销毁。

## 常用命令

- `npm run dev` — concurrently 启动 Vite(5188) + Electron（HMR）
- `npm run build` — 构建 renderer 到 `renderer/dist/`（含 tsc 类型检查）
- `npm start` — 生产模式跑已构建产物
- `npm run pack` — 构建 renderer 并生成未打包的应用目录（`release/`）
- `npm run dist` — 构建当前系统的安装包（macOS dmg / Windows nsis / Linux AppImage）
- `npm run lint` — 主进程语法检查

推送到 `main` 或打开 PR 时，GitHub Actions 会编译 renderer 和文档。推送 `v*` 标签后，会分别打包三个平台的安装包并发布到 GitHub Release。当前安装包未做代码签名。

文档站由 `.github/workflows/pages.yml` 构建 `docs/` 并发布到 GitHub Pages。仓库 Settings → Pages 的发布来源需要选 GitHub Actions，不能直接发布仓库根目录，否则只会看到 Jekyll 生成的空白页。

## 环境注意

- **必须 unset `ELECTRON_RUN_AS_NODE`**（Devin Desktop 注入），npm scripts 已处理；手动跑 electron 时用 `env -u ELECTRON_RUN_AS_NODE npx electron .`
- electron 二进制在首次运行时下载；github.com 不可达时，在 `npm install` 后执行 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npx install-electron`
- ESM 主进程中 `import { app } from 'electron'` 不可用，须 `import electron from 'electron'` 后解构
- shadcn 组件为手写源码（`components/ui/`），未用 CLI；新增组件可手动按 shadcn 源码风格添加
