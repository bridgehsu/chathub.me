# HX Translator — 待澄清问题（OPEN_QUESTIONS）

> 版本：v1.1
> 更新时间：2026-06-29（T0 文档收口后）
> 原则：只保留 **真正阻塞 MVP 2+ 实现** 的问题；每个问题给出 **推荐默认答案**（不回复即按默认执行）。
> MVP 1（静态 UI）不被以下任何问题阻塞，可直接开始。

---

## A. 仍阻塞 MVP 2+ 的问题

| # | 阻塞阶段 | 问题 | 推荐默认答案 |
|---|---------|------|--------------|
| Q1 | MVP 2 | WebView 容器用 `<webview>` 还是 `BrowserView`？ | **默认 `<webview>`**（多账号多容器同窗并存更自然，preload 隔离清晰）；遇性能 / 安全问题再评估 `BrowserView`。需在 MVP 2 动手前定。 |
| Q2 | MVP 3 | 翻译接入 Google Cloud Translation API 的账号 / 计费 / 配额由谁提供？ | **默认由后台统一持有密钥**，客户端经 Main 代理调用；需在 MVP 3 前拿到可用密钥与配额。 |
| Q3 | MVP 3 | AI 助手第一版接哪个模型 / 是否接真实模型？ | **默认 MVP 3 先做「AI 入口 + 建议插入」交互骨架**，无模型时返回模板建议，链路与审计先打通；接入时建议用最新 Claude 模型。 |
| Q4 | MVP 4 | 聊天内容加密存储的密钥托管方式？ | **默认服务端 KMS 托管主密钥 + 按环境派生 DEK**，AES-256-GCM 字段级加密，客户端不持主密钥。需在 MVP 4 前确认 KMS 选型。 |
| Q5 | MVP 4 | 子账号登录的鉴权方式？ | **默认后台账号密码登录 → 签发短期 token + 刷新 token**，客户端只存 token。需在 MVP 4 前确认。 |
| Q6 | 对外分发前 | macOS 是否需 Apple Developer ID 签名 + 公证？ | **默认开发 / 内测期用 ad-hoc 签名即可真机验收**；对外分发前补 Developer ID 签名 + notarization。不阻塞 MVP 1–4 真机验收。 |

---

## B. 已在 T0 收口中消解（不再阻塞，仅备查）

| 原问题 | 处理结果 | 落档位置 |
|--------|----------|----------|
| 翻译通道措辞（Google Translate vs Cloud Translation API） | 统一为「Google 翻译（Cloud Translation API）」；MVP 1 不接真实 API | PRD §0/§5.6/§7 |
| 客户端本地 SQLite vs 后台 DB | 后台 DB 权威，本地 SQLite 仅缓存 / 草稿 / 离线审计缓冲且加密 | PRD §12 待补注 / ARCH §9 |
| 发送 / 接收语言默认值 | 发送=英语、接收=简体中文、通道=Google，可会话级覆盖 | PRD §5.6、UI §9.1 |
| 聚合会话第一版是否做真聚合 | 仅入口占位 + 单环境列表骨架 | UI §1.3 |
| 图片「点击翻译图片」按钮行为 | 点击显示「OCR 暂未开放」占位 | UI §8.2、§12 |
| 审计日志存储位置 | 后台权威存储，本地仅离线缓冲、不可删 | ARCH §11、SECURITY §5 |
| 指纹「直接启动」行为 | MVP 1 仅生成 mock 会话环境、不启动真实 WebView；MVP 2 起真实 | UI §3（M8 注） |
| 团队 / 分组 / 会话环境层级 | 团队 > 子账号 > 会话环境（分组为逻辑标签） | ARCH §9、SECURITY §6 |
| 工具栏「代理」与会话配置「代理 Tab」重叠（C5） | 工具栏代理灰显占位，真实配置在会话配置弹窗代理 Tab | PRD §8、UI §1.6 |
| Send Guard 的 preview/inserted/sent 语义（C4） | preview=输入框上方预览；inserted=已入原生输入框未发送；sent=确认弹窗确认后；两入口都需确认 | ARCH §7、SECURITY §1 |

---

## C. 不阻塞、留待实现期决定（仅记录）
- 工程结构：默认 monorepo 多包（client / backend / shared-design-tokens），随 MVP 1 落地时确认。
- 星空 token 的最终对比度校准与暗色无障碍达标。
- 翻译缓存的持久化策略（内存 LRU 起步即可）。
- 第二版页面（代理管理 / 群管理 / 引流链接等）的详细字段。
