# Telegram Phase 2 进度

> 日期：2026-08-03  
> 依据：`docs/TELEGRAM_INTEGRATION_PLAN.md` §Phase 2  
> 本机验证清单：`docs/TELEGRAM_MANUAL_TEST_CHECKLIST.md`

---

## 已完成

| 能力 | 落点 | 说明 |
|------|------|------|
| 出站「译发」按钮 | `tg-send-guard.ts` | 浮动按钮 → `hxTgBridge` → 预览弹窗 |
| 敏感发送拦截 | 同上 | Enter/发送手势命中敏感 → 占位 🔒，不外发原文 |
| 写回/发送译文 | `buildTgSendTranslatedTextInjection` | 写输入框；发送按钮可点则 click，否则提示手动发 |
| 可见脱敏 | `tg-auto-redaction.ts` | 气泡电话/邮箱轻量脱敏 |
| 最近消息数字锁 | `tg-recent-dlp.ts` | 最近窗口数字风险 → 遮罩阻断输入/发送 |
| 登录后自动启用 | `telegram-view.ts` `tgEnablePostLoginSafety` | sessionReady 后注入 |
| 外壳接线 | `ClientShell` / `preload` / `TranslateConfirmModal` | TG 平台译发预览与确认发送 |

---

## 后续

Phase 3 已完成，见 `TELEGRAM_PHASE3_PROGRESS.md`。管理端文案与 ID 展示收尾属 Phase 5。

---

## 实机验证入口

请按 **`docs/TELEGRAM_MANUAL_TEST_CHECKLIST.md`** 逐项勾选；自动化无法替代扫码登录与真实发送验证。
