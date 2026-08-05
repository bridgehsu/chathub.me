# Telegram Phase 3 进度

> 日期：2026-08-03  
> 依据：`docs/TELEGRAM_INTEGRATION_PLAN.md` §Phase 3  
> 本机验证清单：`docs/TELEGRAM_MANUAL_TEST_CHECKLIST.md` §9

---

## 已完成

| 能力 | 落点 | 说明 |
|------|------|------|
| TG 归档抓取 | `tg-archive-trace.ts` + `TelegramHost` | DOM 扫描可见气泡 → `POST /archive/messages`（`platform=telegram`，指纹 `tg:{mid}`） |
| Presence 心跳 | `tg-presence-heartbeat.ts` + backend | `POST /presence/tg/heartbeat`；泛化 `/presence/:platform/heartbeat`；**按账号 hash 清理 stale**，避免 WA/TG 互删 |
| 接管遮罩 | `tg-takeover-mask.ts` | 按 `data-peer-id` 匹配；main 对 TG WebContents 同步注入 |
| 图片/语音点译 | `tg-media-translation.ts` + ClientShell | 气泡按钮 → 抽 base64 → 现有 `/translation/media/recognize`（`platform=telegram`） |
| 素材发 TG | `tg-text-send` / `tg-material-send` + MaterialPanel | 文本 compose 发送；文件走 file input 附件 |
| TTS 发 TG | `hx:tts:send-audio-url-tg` + `tg-voice-send.ts` | MP3→OGG Opus → `sendFile(isVoiceMessage)` 语音气泡；失败回退附件自动发 |

---

## 后端变更（需部署）

| 项 | 说明 |
|----|------|
| Presence 路由 | 新增 `POST /presence/tg/heartbeat`、`/presence/tg/offline`；`/presence/:platform/{heartbeat,offline}` |
| Heartbeat schema | 接受 `wa_accounts` / `tg_accounts` / `accounts` |
| Stale 清理 | 仅删除本请求触及的 `waAccountHash`，多平台可并存 |
| 归档常量 | `ARCHIVE_PLATFORM_TELEGRAM = "telegram"`（ingest 仍用字符串字段） |

**桌面端**在未部署新后端时：归档入库仍可用旧后端；**TG Presence/接管工作台依赖新心跳路由**，需同步更新后端。

---

## 已知限制

1. 归档为 **可见 DOM 扫描**，非 Store 全量；历史未滚入视口的消息可能漏档。  
2. TG 媒体点译依赖气泡内 `img`/`audio` URL 可 fetch（blob/跨域失败时需再适配）。  
3. TTS 发 TG：优先语音气泡（`isVoiceMessage`）；managers 不可用时回退附件自动发。  
4. 管理端接管/归档页 TG 文案与 ID 展示 polish 仍属 Phase 5。

---

## 使用提示（本地）

```bash
# 后端（Presence 新路由）
pnpm --filter @hx/backend ...   # 按项目惯用启动/构建命令

# 桌面主进程
pnpm --filter @hx/desktop build:main
# 然后重启 Electron
```

实机项见 checklist §9。
