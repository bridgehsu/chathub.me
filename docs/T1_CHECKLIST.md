# T1 走查清单 — 设计 token + 基础组件（MVP 1）

> 范围：monorepo 工程 + 星空系列设计 token（单一来源）+ 基础组件库 + 客户端/后台组件总览页。
> 红线：不接 WhatsApp/Telegram/Instagram、不接真实翻译/发送/鉴权/数据库/代理/指纹，不做 overlay 气泡翻译。

## A. 工程结构
- [x] monorepo（pnpm workspaces）：apps/desktop、apps/admin-web、packages/{design-tokens,ui,mock-data,shared-types}
- [x] TypeScript（strict）+ Vite + React 18
- [x] 根 tsconfig.base.json、eslint.config.js、prettier、.gitignore

## B. 设计 token（单一来源）
- [x] 单一来源 = `packages/design-tokens/src/tokens.css`（CSS 变量），客户端与后台同时引用
- [x] 深色星空背景色 / 面板色 / 边框色
- [x] 文本主色 / 次色 / 弱色
- [x] 主操作绿色（400/500/600/700）
- [x] danger / warning / info / success 状态色（含柔光底）
- [x] 字体阶梯（12/13/14/16/20/24）+ 字重 + 行高
- [x] 间距阶梯（4/8/12/16/24/32）
- [x] 圆角阶梯（sm/md/lg/pill）
- [x] 阴影（card/pop）+ glow 效果
- [x] z-index 层级（base/sticky/drawer/modal/tooltip）
- [x] 动效时长（fast/normal/slow）+ easing
- [x] disabled 透明度 + focus ring

## C. 基础组件（含状态：默认/hover/active/selected/disabled/loading/error/focus）
- [x] Button（primary/secondary/danger/ghost/disabled/loading）
- [x] IconButton
- [x] Input（含 error/disabled/focus）
- [x] PasswordInput（显隐切换）
- [x] Textarea
- [x] Switch（on/off/disabled/focus）
- [x] Select
- [x] Tabs（selected/disabled/focus）
- [x] Modal（Esc 关闭）
- [x] Drawer（Esc 关闭）
- [x] Table（泛型列）
- [x] SidebarItem（selected/planned）
- [x] PlatformIconButton（active/placeholder）
- [x] StatusDot（online/offline/busy/error）
- [x] Badge（neutral/success/info/warning/danger）
- [x] Card
- [x] EmptyState
- [x] Skeleton
- [x] Tooltip
- [x] Alert + SafetyNotice（发送保护安全提示条）

## D. 组件总览页（Gallery，客户端与后台复用同一组件）
- [x] 单一来源证明：运行时切换主色，全部组件实时联动
- [x] 所有颜色 token 色板
- [x] 字体 / 间距 / 圆角 token
- [x] 所有按钮状态
- [x] 所有输入组件状态（含 error/disabled）
- [x] 开关 / 下拉 / Tabs
- [x] 平台栏（active vs 占位）/ 后台导航（active vs 规划）
- [x] Badge / StatusDot / 安全提示条
- [x] Table（子账号 / 操作日志 mock）
- [x] 聊天气泡静态样式（原文/分隔线/译文，非 overlay）
- [x] 后台首页指标（全部 mock）
- [x] AI 助手建议（含「不会自动发送」安全提示）
- [x] 空态 / 加载态（Skeleton）/ 错误态（Alert）
- [x] Modal（翻译确认样式）/ Drawer（工具栏面板样式）

## E. 质量门禁
- [x] `pnpm typecheck` 通过（6/6 项目）
- [x] `pnpm lint` 通过（eslint --max-warnings=0）
- [x] `pnpm build` 通过（两端渲染层 vite build + Electron main/preload 编译）
- [x] 后台 admin-web 经构建并 HTTP 200 提供服务（root + JS 包可达）
- [x] 客户端 desktop 渲染层经构建并 HTTP 200 提供服务；Electron main/preload 已编译
- [x] 客户端 Electron 窗口实机启动：本机已验证（renderer did-finish-load，截图 docs/evidence/t1-desktop-gui.png，进程 exit 0）。修复：重extract 截断的 electron dist + 重建 path.txt

## F. 红线核对
- [x] 无 WhatsApp / Telegram / Instagram 接入
- [x] 无真实翻译 API / Google Cloud Translation 调用
- [x] 无真实发送 / 自动发送逻辑（安全提示条与确认弹窗均为静态）
- [x] 无真实登录鉴权 / 数据库 / 代理连接 / 指纹修改
- [x] 无 overlay / 遮罩式聊天气泡翻译（气泡为静态样式演示）
- [x] 无真实 DOM Adapter
