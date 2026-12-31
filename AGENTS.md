# ChatHub

聚合 Telegram / Discord / WhatsApp 的 Electron 桌面客户端。Electron 主进程 + React 渲染层。

## 结构

- `electron/main.ts` — 主进程入口（ESM）：app 生命周期、单实例锁、UA 兜底、代理相关全局 hook（login 认证应答、WebRTC 策略）
- `electron/window.ts` — `BrowserWindow` 创建与 dev/prod 加载逻辑
- `electron/ipc.ts` — 全部 `ipcMain.handle` 业务通道（平台/分组/账号/代理测试），账号代理的存取与应用
- `electron/db.ts` — `sql.js`（WASM SQLite）封装，DB 在 `app.getPath('userData')/chathub.db`；`sql-js.d.ts` 是 sql.js 的手写类型声明
- `electron/proxy.ts` — 账号级代理（HTTP/HTTPS/SOCKS5），在 webview 加载前应用到对应 session；密码用 `safeStorage` 加密且不传给渲染层
- `electron/platforms/` — 平台注册表：每平台一个文件（telegram/discord/whatsapp），`index.ts` 汇总为 `PLATFORMS`，`db.ts` 用它做种子数据；平台级定制（UA、webview 行为等）加在对应文件
- `electron/preload.cjs` — contextBridge，暴露 `window.chathub` API（类型见 `renderer/src/lib/chathub.ts`）；仍是 CJS，不参与 tsc 编译
- `electron/dist-electron/` — `tsc -p electron/tsconfig.json` 的编译产物（已被 .gitignore 忽略），`package.json` 的 `main` 指向这里
- `renderer/` — React 19 + TS + Vite 6 + Tailwind v4 + shadcn/ui（组件在 `renderer/src/components/ui/`，`@` 别名指向 `src/`）

## 多账号原理

每个账号独立 webview partition：`persist:{platform_key}-{account_id}`，登录态互相隔离；删除账号时 `session.fromPartition(p).clearData()` 清会话。`<webview>` 在 `chat-webview.tsx` 中渲染、由 `renderer/src/lib/use-webview.ts` 控制，partition 必须先于 src 设置。每个打开的标签常驻一个 `<webview>`，切换时只隐藏，关闭标签才销毁。

## 常用命令

- `npm run dev` — 先 `tsc` 编译 electron，再 concurrently 启动 Vite(5188) + `tsc --watch` + Electron（HMR）
- `npm run build` — 编译 electron 到 `dist-electron/` 并构建 renderer 到 `renderer/dist/`（含 tsc 类型检查）
- `npm start` — 重新编译 electron 后跑生产模式已构建产物
- `npm run pack` — 构建 renderer 并生成未打包的应用目录（`release/`）
- `npm run dist` — 构建当前系统的安装包（macOS dmg / Windows nsis / Linux AppImage）
- `npm run lint` — electron 主进程 tsc 类型检查 + `preload.cjs` 语法检查

推送到 `main` 或打开 PR 时，GitHub Actions 会编译 renderer 和文档。推送 `v*` 标签后，会分别打包三个平台的安装包并发布到 GitHub Release。当前安装包未做代码签名。

文档站由 `.github/workflows/pages.yml` 构建 `docs/` 并发布到 GitHub Pages。仓库 Settings → Pages 的发布来源需要选 GitHub Actions，不能直接发布仓库根目录，否则只会看到 Jekyll 生成的空白页。

## 环境注意

- **必须 unset `ELECTRON_RUN_AS_NODE`**（Devin Desktop 注入），npm scripts 已处理；手动跑 electron 时用 `env -u ELECTRON_RUN_AS_NODE npx electron .`
- electron 二进制在首次运行时下载；github.com 不可达时，在 `npm install` 后执行 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npx install-electron`
- ESM 主进程中 `import { app } from 'electron'` 不可用，须 `import electron from 'electron'` 后解构
- shadcn 组件为手写源码（`components/ui/`），未用 CLI；新增组件可手动按 shadcn 源码风格添加
