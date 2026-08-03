# Telegram 接入进度（Phase 0 + Phase 1）

> 日期：2026-08-03  
> 依据：`docs/TELEGRAM_INTEGRATION_PLAN.md`  
> 状态：**Phase 0–1 完成**；Phase 2/3 见 `TELEGRAM_PHASE2_PROGRESS.md` / `TELEGRAM_PHASE3_PROGRESS.md`；实机清单见 `TELEGRAM_MANUAL_TEST_CHECKLIST.md`

---

## 已完成

### Phase 0 — 平台抽象

| 项 | 落点 | 说明 |
|----|------|------|
| PlatformPlugin 契约 | `apps/desktop/electron/platforms/types.ts` | `url` / `partitionPrefix` / `preload` / 特性开关 |
| WA 插件 | `platforms/whatsapp.ts` | `HX_WA_ENABLED`、`persist:hx-whatsapp-`、`web.whatsapp.com` |
| TG 插件 | `platforms/telegram.ts` | `HX_TG_ENABLED`、`persist:hx-telegram-`、`web.telegram.org/k/` |
| 注册表 | `platforms/index.ts` | `getPlatformPlugin` / `listEnabledPlatformPlugins` |
| SessionEnv.platform | `sessionEnvironments.ts` / `launchSession.ts` | 创建环境可写 `whatsapp` \| `telegram` |
| 翻译请求 platform | `translationApi.ts` | `retranslateVisibleTargets` 支持传入 `telegram` |
| WA 零回归策略 | `main.ts` | WA IPC/视图逻辑保留；仅改为读 `whatsappPlugin` 常量；打开 WA 时隐藏 TG |

### Phase 1 — Telegram Web MVP（登录 + 入站翻译）

| 项 | 落点 | 说明 |
|----|------|------|
| TG WebContentsView | `electron/telegram-view.ts` | 独立缓存、分区、指纹/代理复用 WA 策略模块 |
| TG preload | `electron/tg-preload.ts` | `hxTgBridge` 占位 |
| 气泡适配 | `electron/tg-adapter.ts` | `.bubble[data-mid]` / `.text-content` 等 K 版选择器 |
| 入站译文挂载 | `electron/tg-translation-dom.ts` | 气泡内挂载译文；轻量脱敏后采集 |
| IPC | `hx:tg:*`（main + preload） | open/bounds/visible/reload/status + translation collect/apply |
| Host UI | `TelegramHost.tsx` | 对齐 WA 容器布局（工具条 + 占位 view） |
| 平台栏 | `PlatformRail` + `@hx/mock-data` | Telegram `status: active` |
| 外壳切换 | `ClientShell.tsx` | 按平台过滤环境；TG/WA Host 互斥；TG 入站自动译轮询 |

---

## 使用方式（本地）

1. 重启桌面端（需编译 electron：`pnpm --filter @hx/desktop build:main`）。
2. 左侧平台栏点 **TG**。
3. 「新建会话」会创建 `platform=telegram` 环境（名称含 `TG-NEW`）。
4. 扫码登录 `web.telegram.org/k/`。
5. 打开对话后，在「接收翻译」开启时会轮询可见入站气泡并挂译文。

特性开关：

```bash
# 关闭 Telegram（默认开）
HX_TG_ENABLED=0
# 关闭 WhatsApp
HX_WA_ENABLED=0
```

---

## 后续

- Phase 2–3 已完成（见对应进度文档）。
- 管理端归档/接管页 TG 文案与 ID 展示收尾属 Phase 5。

---

## 风险与适配说明

1. **TG Web DOM 易碎**：选择器集中在 `tg-adapter.ts`，改版后优先改此处。  
2. **与 WA 互斥显示**：打开一端会隐藏另一端 WebContentsView，避免叠层。  
3. **分区隔离**：TG hash 含 `telegram` 后缀，不与 WA partition 冲突。  
4. **安全红线**：TG 采集仍走脱敏文本 → `/translate/received`；审计不带正文。  

**文档结束。**
