# T2 走查清单 — MVP 1 静态 UI 复刻第一阶段

> 全部静态 UI + mock 数据 + 前端状态切换。红线：不接 WebView/三平台/翻译 API/AI；无真实发送·自动发送·鉴权·DB·代理连接·指纹·DOM Adapter·真实脱敏·气泡 DOM 替换·overlay。

## 客户端（apps/desktop）
- [x] T2.1 登录页：HX logo/标题、账号、密码、记住登录、登录按钮(loading)、错误态、联系管理员提示、星空背景、mock 登录→工作台；不接真实鉴权
- [x] T2.2 四栏主外壳：平台栏/环境栏/会话列表/聊天区/工具栏；min 1440×900；外层 overflow 兜底不破版
- [x] T2.3 平台栏：8 平台按序；WhatsApp 高亮可选；Telegram/Instagram「后续接入」；其余灰显 +「即将上线」tooltip
- [x] T2.4 环境栏：新增分组/新增会话、默认分组、聚合会话、mock 环境列表（名称/平台/登录状态点/代理/所属员工/最近同步时间）；新增会话→打开会话配置弹窗；点击切换选中
- [x] T2.5 会话列表：头像/昵称/最近消息/时间/未读数/标签/平台标记/选中态；标注「MVP 2 才替换为原生 WhatsApp Web 会话列表」
- [x] T2.6 聊天区：顶部联系人 + 发送(英语)/接收(简体中文)/通道(Google 翻译 Cloud Translation API)；三段式气泡(脱敏原文/分隔线/译文)；图片消息「点击翻译图片」→「OCR 暂未开放」；输入框上方外语预览条；底部「Enter 将打开确认弹窗」；不写真实发送
- [x] T2.7 工具栏 + 四面板：展开/代理(灰)/翻译/画像/会话/群发(灰)/素材(灰)/AI 助手；翻译面板/画像面板(脱敏)/会话面板/AI 助手面板(≥3 建议+插入输入框+「不会自动发送」+生成中+重新生成)
- [x] T2.8 会话配置弹窗：标题「会话配置」；指纹 Tab(17 字段)/代理 Tab(类型 HTTP·HTTPS·SOCKS5 等)/协议号 Tab(占位)；底部 生成新指纹/取消/直接启动(仅生成 mock 环境，不启真实 WebView)
- [x] T2.9 翻译确认弹窗：标题「确认发送翻译内容」、原文/译文区、发送/接收语言、确认发送(仅关闭)、取消、Esc 提示、「确认前不会发送」安全提示；确认按钮不触发任何发送路径

## 后台（apps/admin-web）
- [x] T2.10 外壳：顶栏「HX 后台」+ 管理员/Admin；左导航 5 实现项可切换 + 11 第二版规划项灰显（含引流链接管理）
- [x] 首页：6 个 mock 指标（总子账号/在线环境/今日消息/今日 AI 建议/今日敏感查看/审计提醒）
- [x] 子账号管理：列表 + 新建/编辑/停用/分配会话 + 角色(Admin/Manager/Agent) Badge；mock
- [x] 操作日志：只读表格 + 筛选 + reason code 列 + 不可删除提示；mock
- [x] 权限管理：角色 × 权限矩阵（查看敏感原文/发送/导出/配置代理）；Agent 默认不可查看敏感原文；mock 静态
- [x] 系统设置：默认通道/发送语言/接收语言、脱敏/审计开关、**AI 不自动发送固定开启且禁用** + 红线提示；mock 静态

## 质量门禁 / 本机验证
- [x] pnpm typecheck 通过
- [x] pnpm lint 通过（--max-warnings=0）
- [x] pnpm build 通过（两端 vite build + Electron main 编译）
- [x] 本机 desktop 启动：Electron GUI 登录页 + 工作台截图（exit 0）
- [x] 本机 admin-web 启动：preview HTTP 200 + 多页截图
- [x] 截图存 docs/evidence/（t2-desktop-login/workspace、t2-admin-home/permissions/settings）

## 红线核对
- [x] 无 WhatsApp WebView / Telegram / Instagram 接入
- [x] 无真实翻译 API（通道仅文案展示）
- [x] 无真实发送 / 自动发送（确认/插入/直接启动均不触发发送路径）
- [x] 无真实鉴权 / DB / 代理连接 / 指纹修改 / DOM Adapter / 真实脱敏 / 气泡 DOM 替换 / overlay
- [x] 气泡仅静态三段式；保留「MVP 2/3 必须在原 WhatsApp 气泡内部替换内容」红线文案
- [x] 系统设置「AI 不自动发送」固定开启且禁用
