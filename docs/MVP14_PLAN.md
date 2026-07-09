# HX Translator — MVP 14 方案（TTS 文字转语音 / ElevenLabs）

> 版本：v1.0 · 日期：2026-07-09 · 阶段：MVP 14  
> 配套：`docs/test-plans/TTS_文字转语音_TEST_PLAN.md`  
> 前置：MVP 4（Auth / RBAC / 审计 / 加密）、MVP 5（翻译管线）已验收

---

## 1. 目标

在 HX Translator 中接入 **ElevenLabs 文字转语音（TTS）** 能力，覆盖：

- **后台**：API Key 管理、语音模板、账号绑定、用量统计、ElevenLabs 配额刷新
- **桌面端**：选择模板生成语音、发送至 WhatsApp（优先 PTT 语音气泡，失败回退文档附件）
- **桌面端录制克隆**：Instant Voice Cloning（IVC），创建「录制专属」模板，默认待管理员启用

密钥仅在后端加密存储与调用，Admin / Desktop **永不回传明文 API Key**；合成与克隆审计 **metadata-only**，不上传聊天正文。

---

## 2. 范围（做什么）

| 层级 | 能力 |
|------|------|
| Backend | Prisma 表、ElevenLabs Provider、Admin/Client 路由、用量统计、IVC 克隆、音频静态托管 |
| Admin Web | `TtsSettingsPage`：API Key / 模板 / 账号总览 / 试听 / 删除二次确认 |
| Desktop | `TtsGenerateModal` 生成与发送；`TtsVoiceSampleModal` 多段录制 + 内嵌朗读稿 |
| Electron | MP3→OGG/Opus 转换；WhatsApp Web `isPtt: true` 原生语音发送 |

## 3. 非范围（不做 / 后续）

- Professional Voice Cloning（PVC）训练流程
- Admin 端代用户录制采样
- 自动发送（仍由用户确认；TTS 仅插入/发送音频，不代替 Send Guard）
- Telegram / Instagram TTS
- 在 ElevenLabs 控制台自动删除克隆人声（删除模板仅删 HX 侧记录）

---

## 4. 业务梳理

### 4.1 角色与权限（RBAC）

| 权限 | Admin | Manager | Agent |
|------|-------|---------|-------|
| `TTS_SETTINGS_READ` | ✅ | ✅ | ❌ |
| `TTS_SETTINGS_WRITE` | ✅ | ❌ | ❌ |
| `TTS_USE` | ✅ | ✅ | ✅ |

定义见 `apps/backend/src/rbac/matrix.ts`。

### 4.2 Premade 模板（后台创建）

1. Admin 配置 ElevenLabs API Key（加密入库，页面脱敏展示）
2. Admin 创建语音模板：选择 Key、拉取 premade/library 人声、设置合成参数
3. Admin 绑定允许使用的 Agent 账号
4. Agent 在桌面端选择模板 → 输入文本 → 后端合成 → 预览 / 发送 WhatsApp

### 4.3 录制专属模板（桌面端 IVC）

1. Agent 在桌面端「录制我的声音」：按 **3 段内嵌朗读稿** 分段录制（每段 ≥10s）
2. 提交后后端调用 ElevenLabs `POST /v1/voices/add` 创建 IVC
3. 自动创建 `is_voice_clone=true` 模板，**默认 `enabled=false`**
4. 自动绑定 **仅创建账号**；`owner_account_id` 锁定
5. Admin 在后台 **启用** 模板（须有关联且已启用的 API Key）
6. 启用后，仅 owner 账号在客户端可见并使用该模板

### 4.4 录制专属模板 — 后台可编辑 / 不可编辑

| 字段 | 后台是否可改 |
|------|----------------|
| 人声（voice_id / voice_name） | ❌ |
| 语言 | ❌ |
| 账号绑定 | ❌（仅查看） |
| 启用/禁用 | ✅（列表操作，校验 API Key） |
| 模板名称、API Key、模型、合成参数、备注 | ✅ |
| 删除 | ✅（二次确认） |

### 4.5 WhatsApp 发送链路

```
Desktop 请求 POST /tts/generate
  → Backend ElevenLabs 合成 MP3
  → 返回 /media/tts/... URL
  → Electron hx:tts:send-audio-url
      → ffmpeg MP3 → OGG/Opus
      → wa-voice-send (isPtt: true)
      → 失败则 document 附件回退
```

---

## 5. 数据模型（Prisma）

| 表 | 说明 |
|----|------|
| `tts_api_keys` | 加密 `encrypted_api_key` + 脱敏 `masked_api_key` |
| `tts_templates` | 模板；`is_voice_clone` / `owner_account_id` 标记录制专属 |
| `tts_template_accounts` | 模板 ↔ 账号绑定 |
| `tts_voice_clones` | 克隆任务状态、样本数、关联 template |
| `tts_generate_logs` | 合成日志；`api_key_id`、`char_count` 用于用量 |

迁移：

- `20260709023009_add_tts_tables`
- `20260709140000_tts_usage_fields`
- `20260709143000_tts_voice_clone`

---

## 6. API 路由

### 6.1 Admin（`/admin/tts/*`）

需 `TTS_SETTINGS_READ` / `TTS_SETTINGS_WRITE`。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET/POST | `/admin/tts/api-keys` | 列表 / 创建 |
| PUT | `/admin/tts/api-keys/:id` | 更新 |
| PATCH | `/admin/tts/api-keys/:id/status` | 启停 |
| GET | `/admin/tts/api-keys/usage` | 本系统 + 可选 ElevenLabs 配额 |
| GET | `/admin/tts/api-keys/:id/voices` | 拉取 premade 人声 |
| GET/POST | `/admin/tts/templates` | 模板 CRUD |
| PUT | `/admin/tts/templates/:id` | 更新（录制模板部分字段锁定） |
| PATCH | `/admin/tts/templates/:id/status` | 启停（启用时校验 Key） |
| POST | `/admin/tts/templates/:id/test` | 试听 |
| GET/POST | `/admin/tts/templates/:id/accounts` | 绑定（录制模板拒绝） |
| GET | `/admin/tts/accounts` | 账号 TTS 总览 |

### 6.2 Client（`/tts/*`）

需 `TTS_USE`。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/tts/templates` | 当前用户可用模板（启用 + Key 启用 + 绑定/owner 过滤） |
| POST | `/tts/generate` | 合成（≤1000 字，速率限制 20/min） |
| POST | `/tts/voice-clone` | multipart 上传 ≥3 段样本 |
| GET | `/tts/voice-clones` | 当前用户克隆记录 |

---

## 7. 合成参数策略

`apps/backend/src/tts/utils/constants.ts` 中 `ttsSynthesisProfile` 按 **模板类型 × 语言** 设默认：

| 类型 | 语言 | stability | similarity | speaker_boost |
|------|------|-----------|------------|---------------|
| premade | zh | 0.55 | 0.78 | 开 |
| premade | en | 0.50 | 0.75 | 开 |
| voice_clone | zh | 0.75 | 0.90 | **关** |
| voice_clone | en | 0.70 | 0.85 | 开 |

**ElevenLabs 调用要点**（`ElevenLabsProvider.ts`）：

- **不传 `languageCode`**（`eleven_multilingual_v2` 不支持，由文本自动识别）
- **`speed` 写入 `voiceSettings.speed`**
- `useSpeakerBoost` 按模板类型在 `generate.service` 中解析

---

## 8. 目录与关键代码说明

```
apps/backend/src/tts/
├── admin-routes.ts          # 后台路由 + VoiceCloneTemplateError 映射
├── client-routes.ts         # 客户端路由 + multipart 克隆
├── provider/
│   ├── ElevenLabsProvider.ts  # 合成封装
│   └── TTSProvider.ts           # Provider 抽象
├── service/
│   ├── api-key.service.ts     # Key 加解密 + 脱敏 DTO
│   ├── template.service.ts    # 模板 CRUD、绑定、可用性断言、克隆字段锁
│   ├── generate.service.ts    # 合成 + 速率限制 + 日志
│   ├── voice-clone.service.ts # IVC 创建 + 模板事务
│   ├── usage.service.ts       # 本系统用量 + ElevenLabs subscription
│   └── subscription.service.ts # IVC 套餐探测
└── utils/
    ├── constants.ts           # 限额、MIME、合成 profile
    └── storage.ts             # 音频 / 样本文件存储

apps/admin-web/src/pages/TtsSettingsPage.tsx   # 三 Tab 管理 UI
apps/desktop/src/workspace/modals/
├── TtsGenerateModal.tsx       # 选模板、生成、WA 发送
└── TtsVoiceSampleModal.tsx    # 多段录制向导
apps/desktop/src/tts/voiceCloneScripts.ts      # 中/英 3 段朗读稿
apps/desktop/electron/
├── audio-convert.ts           # MP3 → OGG/Opus (ffmpeg-static)
├── wa-voice-send.ts           # WhatsApp PTT 注入
└── main.ts                    # hx:tts:send-audio-url IPC
```

### 8.1 `listAvailableTemplatesForUser`

- 模板 + API Key 均须 `enabled`
- `owner_account_id` 存在 → 仅 owner 可见
- 否则 Agent 须在 `tts_template_accounts` 有绑定；Admin 未绑定时可见全部启用模板

### 8.2 `assertTemplateUsable`

生成前校验：模板存在、启用、Key 启用、owner/绑定、语言一致。

### 8.3 `VoiceCloneTemplateError`

| code | 含义 |
|------|------|
| `voice_clone_template_locked` | 禁止改绑定 |
| `voice_clone_field_locked` | 禁止改人声/语言 |
| `api_key_not_found` / `api_key_disabled` | 启用模板时 Key 无效 |

---

## 9. AI 实现阶段（开发上下文）

| 阶段 | 内容 | 主要交付 |
|------|------|----------|
| M14.1 | TTS 基础表 + ElevenLabs Provider | Prisma、admin/client 路由骨架 |
| M14.2 | Admin TTS 设置页 | API Key、模板、绑定、试听 |
| M14.3 | Desktop 生成 + WA 发送 | `TtsGenerateModal`、IPC 发送 |
| M14.4 | WA 原生语音气泡 | ffmpeg + `wa-voice-send` PTT |
| M14.5 | 用量统计 | `tts_generate_logs.char_count`、ElevenLabs subscription |
| M14.6 | 桌面端 IVC 录制 | `TtsVoiceSampleModal`、clone 路由 |
| M14.7 | 录制专属治理 | 默认禁用、绑定锁定、Admin 启停 |
| M14.8 | 多段朗读稿 + 合成优化 | 3 段样本、profile 默认值、不传 languageCode |
| M14.9 | 后台 partial 编辑 + 工程修复 | 录制模板可改合成参数；CORS 允许 PUT；删除确认 |

---

## 10. AI 修改记录（Changelog）

按会话迭代顺序摘要，便于后续维护者追溯「为何这样设计」。

| 日期 | 变更 | 原因 |
|------|------|------|
| 07-09 | 初始 TTS 全链路（Key/模板/生成/Admin UI） | MVP14 基线 |
| 07-09 | MP3→OGG + WhatsApp `isPtt` | 避免 MP3 文档附件，改为语音气泡 |
| 07-09 | 用量：`api_key_id` + `char_count` + Admin 配额列 | 感知 ElevenLabs 消耗 |
| 07-09 | 桌面端 IVC；`is_voice_clone` + `owner_account_id` | 仅录制账号可用，Admin 不代录 |
| 07-09 | 克隆模板默认 `enabled=false`；Admin 才能启用 | 审核后再开放 |
| 07-09 | 克隆模板禁止改绑定/人声；Admin 仅启停 | 防越权共享声音 |
| 07-09 | Admin TTS 页宽度 100%（去掉 maxWidth 1180） | 宽表适配 |
| 07-09 | 克隆中文不像 → 诊断：IVC + multilingual_v2 + 短样本 | 见下文限制 |
| 07-09 | 多段录制（3 段）+ `voiceCloneScripts.ts` 朗读稿 | 提升 IVC 质量 |
| 07-09 | 移除 `languageCode`；分类型默认合成参数；传 `speed` | 对齐 ElevenLabs API |
| 07-09 | 录制模板允许 Admin 改合成参数，仍锁人声/语言/绑定 | 运营可调 similarity |
| 07-09 | Admin 保存克隆模板时不提交锁定字段 | 避免误触发 403 |
| 07-09 | CORS `Access-Control-Allow-Methods` 增加 **PUT** | 修复 Admin 保存被浏览器拦截 |
| 07-09 | 删除 API Key / 模板二次确认 Modal | 防误删 |

---

## 11. 安全边界

| 红线 | 状态 |
|------|------|
| API Key 明文不出后端 | ✅ encryptJson + 脱敏 DTO |
| 合成/克隆审计无聊天正文 | ✅ `textHash` + metadata-only |
| 录制声音仅 owner 可用 | ✅ `owner_account_id` + 列表过滤 |
| 克隆模板 Admin 不可改绑定 | ✅ `saveTemplateAccounts` 403 |
| 未启用 Key 不可启用克隆模板 | ✅ `setTemplateStatus` 校验 |
| IVC 需 ElevenLabs Starter+ | ✅ `canUseInstantVoiceCloning` |

---

## 12. 已知限制

1. **IVC 质量**：Instant Voice Cloning 对中文短样本效果有限；建议 3 段共 45–90s、安静环境；更高质量需 PVC 或 ElevenLabs 控制台调参。
2. **克隆模板合成参数**：Admin 可改 DB 中 stability 等；`useSpeakerBoost` 仍按 profile 规则在合成时推导（未单独入库）。
3. **Premade / Library 人声**：免费套餐部分 voice 会返回 `paid_plan_required`。
4. **音频清理**：测试音频 24h 清理接口存在；生产需定期清理 `storage/tts/`。
5. **删除模板**：不自动释放 ElevenLabs voice 槽位，需运维在 ElevenLabs 控制台清理。

---

## 13. 本地开发

```bash
# Backend
set -a; . apps/backend/.env; set +a; pnpm --filter @hx/backend dev

# Admin Web (:5174)
pnpm dev:admin

# Desktop
pnpm --filter @hx/desktop build:main
pnpm dev:desktop
env -u ELECTRON_RUN_AS_NODE VITE_DEV_SERVER_URL=http://localhost:5175 pnpm --filter @hx/desktop start
```

ElevenLabs Key 配置在 Admin → TTS → API Key；IVC 需 Starter 及以上套餐。

---

## 14. 关联文档

- 测试计划：`docs/test-plans/TTS_文字转语音_TEST_PLAN.md`
- RBAC：`docs/MVP4_RBAC_SPEC.md`
- 加密：`docs/MVP4_ENCRYPTION_SPEC.md`
