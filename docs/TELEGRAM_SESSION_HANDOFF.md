# Telegram 开发交接（关会话用）

> 日期：2026-08-03  
> 用途：关闭本对话后，在新会话直接 `@docs/TELEGRAM_SESSION_HANDOFF.md` 续作。  
> 计划总览：`docs/TELEGRAM_INTEGRATION_PLAN.md`  
> 分阶段进度：`TELEGRAM_PHASE0_PHASE1_PROGRESS.md` / `PHASE2` / `PHASE3`  
> 实机清单：`docs/TELEGRAM_MANUAL_TEST_CHECKLIST.md`

---

## 1. 当前目标与状态

| Phase | 状态 | 说明 |
|-------|------|------|
| 0 平台抽象 | 完成 | `platforms/{whatsapp,telegram}`，`SessionEnv.platform` |
| 1 登录 + 入站译 | 代码完成 | 实机：气泡译文仍偶发不稳，需再验 |
| 2 Send Guard / 译发 / 脱敏 | 代码完成 | 实机：译发按钮曾不可见，已加重注入 |
| 3 归档 / Presence / 素材 / 媒体点译 | 代码完成 | 实机：素材手动发、接管 TG 采集曾失败，已修一轮 |
| 4–5 | 未做 / 部分 | 管理端 polish、多平台一致体验 |

**Git**：改动均在本地 `main`，**未提交**。大量 `apps/desktop/electron/tg-*.ts`、`telegram-view.ts`、`TelegramHost.tsx` 为未跟踪新文件。

---

## 2. 本会话已修问题（测试反馈）

### A. TG 气泡无译文（2026-08-03 二次）

- **根因**：tweb 频繁重绘会清掉气泡上的 `data-*`/子节点；WA 式挂载在 API 返回前就失效。  
- **改动**：`tg-translation-dom.ts` 改为 **window mid 缓存 + body overlay 贴条**（`overlay_mid_cache`），定时按气泡矩形重定位。  
- **测法**：关抽屉 → TG 会话 →「接收翻译」开 → 入站气泡下方应出现绿色半透明译文条（不在气泡 DOM 内）。

### B. 无「译发」按钮（2026-08-03 二次）

- **改动**：`tg-send-guard.ts` 固定右下角/输入区上方，按钮更大；`install` 返回 `button_mounted`。登录 watch 仍会重注入。  
- **测法**：关侧栏，看输入区上方或右下「译发·XX」。

### C. 素材发送只开传送栏不发出（2026-08-03 二次）

- **根因**：点菜单会触发系统文件框；`popup-new-media` 发送钮要用强制点击 + 长轮询；短 sleep 不够。  
- **改动**：`tg-material-send.ts` stub `HTMLInputElement.click`、直注 chat-input file input、对 `.popup-new-media button.btn-primary` 强制 pointer/mouse 序列并 Ctrl+Enter 兜底。  
- **测法**：关抽屉发图/文件；期望弹层打开后自动关掉且会话出现消息。

### D. 管理后台接管只见 WA

- **原因**：TG 心跳绑在归档成功之后；旧后端无 `/presence/tg/heartbeat` 则 404。  
- **改动**：  
  - 桌面：心跳与归档解耦；`hx:tg:presence-heartbeat-start`；404 回退 `POST /presence/wa/heartbeat`（账号仍 `tg:…`）。  
  - 后端：`takeover/routes.ts` 已有 TG 路由 + workspace `platform` 推断。  
  - 管理端：`TakeoverPage` 全部/WA/TG 筛选 + badge。  
- **测法**：**必须重启/部署后端** → 桌面进 TG 已登录 → 后台接管刷新，看 TG 账号。日志期望 `tg_presence_heartbeat_ok`。

---

## 3. 关键文件地图

| 区域 | 路径 |
|------|------|
| 平台插件 | `apps/desktop/electron/platforms/` |
| TG 视图 | `telegram-view.ts`、`tg-preload.ts` |
| 气泡/译文 | `tg-adapter.ts`、`tg-translation-dom.ts` |
| 译发/Guard | `tg-send-guard.ts` |
| 素材 | `tg-material-send.ts`、`tg-text-send.ts` |
| Presence | `tg-presence-heartbeat.ts` |
| 归档 | `tg-archive-trace.ts` |
| 媒体点译 | `tg-media-translation.ts` |
| Host/外壳 | `TelegramHost.tsx`、`ClientShell.tsx` |
| IPC | `main.ts`（`hx:tg:*`）、`preload.ts` |
| 后端接管/心跳 | `apps/backend/src/takeover/routes.ts` |
| 管理接管 UI | `apps/admin-web/src/pages/TakeoverPage.tsx` |

---

## 4. 本地怎么跑

```bash
# 后端（TG Presence / 接管 platform 字段依赖新代码）
# 按仓库惯用方式启动 @hx/backend，并确保指向同一 API

# 桌面主进程（改 electron 后必做）
pnpm --filter @hx/desktop build:main

# 渲染层通常 Vite :5175；然后：
env -u ELECTRON_RUN_AS_NODE VITE_DEV_SERVER_URL=http://localhost:5175 pnpm --filter @hx/desktop start
```

开关：`HX_TG_ENABLED` / `HX_WA_ENABLED`（默认开）。

---

## 5. 已知坑（新会话优先核对）

1. **抽屉盖住 TG**：`ClientShell` 任意 `activePanel` / 弹窗 → `tg.setVisible(false)`；测气泡/译发务必关掉侧栏。  
2. **接收翻译开关**：`readTranslationToggles().recv_on`；关了则无自动译。  
3. **DOM 易碎**：一切选择器以 `tg-adapter.ts` 为准（web.telegram.org/**k/**）。  
4. **旧后端**：无 TG heartbeat 时靠 WA 回退；接管 UI 的 platform 字段仍建议部署含 `inferPlatform` 的后端。  
5. **Presence 跳过**：日志 `tg_presence_heartbeat_skip` / `self_account_unavailable` = 未登录或抓不到 self id。  
6. **代码未 commit**：交接后续会话勿假定已上 remote。

---

## 6. 建议新会话首要任务

1. 实机复测：入站译文、译发、素材图/视频/文件、后台接管 TG 分类。  
2. 若译文仍空：在主进程 diag / `collectVisible` 返回里查 `error`、`debug_bubbles`、`targets.length`。  
3. 若接管仍无 TG：确认后端已起新代码 + 桌面有 `tg_presence_heartbeat_ok`。  
4. 通过后：按用户要求再 commit / 更新 Phase 进度文档勾选实机项。

---

## 7. 给新 Agent 的一句话

> **关键根因（2026-08-03）**：TG 注入用 `Function.toString()`，tsc CommonJS 会写成 `exports.X` / `tg_adapter_1.X`，页面里直接 ReferenceError → 译文/译发全挂。已按 WA 模式补 CJS 别名；素材发送需先关侧栏再注入。验证日志应出现 `tg_sendguard_enable`（button_mounted:true）与 `tg_translation_collect_visible`（无 error）。

**文档结束。**
