# HX Translator — MVP 14 测试计划 · TTS 文字转语音

> 强约束：security-and-hardening、rbac-audit、debugging-and-error-recovery。  
> 环境：本地 Backend `:4000`、Admin Web `:5174`、Desktop `:5175` + Electron；ElevenLabs **测试 Key**（建议 Starter+ 用于 IVC）。

---

## 1. 测试类型

| 类型 | 内容 |
|------|------|
| 静态门禁 | `pnpm typecheck` / `lint` / `build` |
| 单元 | Provider 映射、样本校验、合成 profile、公开 URL、模板锁逻辑 |
| 集成 | Fastify `inject`：Admin/Client TTS 路由、RBAC 403、加密 Key |
| Admin UI | API Key / 模板 / 绑定 / 试听 / 删除确认 / 录制专属编辑 |
| Desktop E2E | 生成预览、WA 发送（PTT 优先）、多段录制克隆 |
| 安全 | Key 不明文回传、日志无聊天正文、owner 隔离、CORS PUT |

---

## 2. 自动化用例（Backend Vitest）

路径：`apps/backend/test/`

### M14.1 样本与克隆校验

| 用例 | 文件 | 断言 |
|------|------|------|
| 空样本拒绝 | `tts-voice-clone.test.ts` | `missing_samples` |
| 少于 3 段拒绝 | `tts-voice-clone.test.ts` | `too_few_samples` |
| 合法 webm 通过 | `tts-voice-clone.test.ts` | 不抛错 |
| 非法 MIME 拒绝 | `tts-voice-clone.test.ts` | `invalid_audio_format` |

### M14.2 录制专属模板锁

| 用例 | 文件 | 断言 |
|------|------|------|
| 可更新合成参数 | `tts-template-clone.test.ts` | stability/similarity 写入 |
| 禁止改 voice_id | `tts-template-clone.test.ts` | `voice_clone_field_locked` |
| 禁止改 language | `tts-template-clone.test.ts` | `voice_clone_field_locked` |
| PUT 忽略 enabled | `tts-template-clone.test.ts` | enabled 不变 |
| 禁止改绑定 | `tts-template-clone.test.ts` | `voice_clone_template_locked` |
| 无 Key 不可启用 | `tts-template-clone.test.ts` | `api_key_disabled` |

### M14.3 合成 Profile

| 用例 | 文件 | 断言 |
|------|------|------|
| 中文克隆 similarity 更高 | `tts-synthesis-profile.test.ts` | > premade zh |
| 中文克隆 speaker_boost 关 | `tts-synthesis-profile.test.ts` | false |
| premade en 默认值 | `tts-synthesis-profile.test.ts` | 0.5 / 0.75 |

### M14.4 用量与 URL

| 用例 | 文件 | 断言 |
|------|------|------|
| ElevenLabs subscription 映射 | `tts-usage.test.ts` | tier/count/limit |
| 401 → invalid_api_key | `tts-usage.test.ts` | 错误码 |
| 公开音频 URL 构建 | `tts-public-url.test.ts` | `/media/tts/...` |

### 运行命令

```bash
cd apps/backend
pnpm exec vitest run test/tts-voice-clone.test.ts \
  test/tts-template-clone.test.ts \
  test/tts-synthesis-profile.test.ts \
  test/tts-usage.test.ts \
  test/tts-public-url.test.ts
```

---

## 3. Admin Web 手工用例

### M14.A1 API Key

| # | 步骤 | 期望 |
|---|------|------|
| 1 | Admin 登录 → TTS → API Key → 新增 | 保存成功，列表显示脱敏 Key |
| 2 | 编辑名称/备注 | PUT 200 |
| 3 | 禁用 Key | 关联模板不可合成 |
| 4 | 点击删除 | **二次确认弹窗** → 确认后删除 |
| 5 | 刷新 ElevenLabs 配额 | 显示 tier / 已用字符（需有效 Key） |

### M14.A2 Premade 模板

| # | 步骤 | 期望 |
|---|------|------|
| 1 | 无 Key 时「新增模板」禁用 | 提示先添加 Key |
| 2 | 选 Key → 刷新人声 → 创建模板 | 列表可见 |
| 3 | 绑定 Agent 账号 | 仅绑定账号桌面端可见 |
| 4 | 试听测试文本 | 返回 audio 可播放 |
| 5 | 删除模板 | 二次确认 → 删除成功 |

### M14.A3 录制专属模板

| # | 步骤 | 期望 |
|---|------|------|
| 1 | 克隆成功后列表显示「录制专属」「待审核」 | enabled=false |
| 2 | 无 Key 时「启用」按钮禁用 | 提示配置 Key |
| 3 | 配置 Key 后启用 | PATCH status 200 |
| 4 | 编辑：改 stability/similarity | PUT 200（**不传** voice/language） |
| 5 | 编辑：人声/语言控件只读 | UI 不可改 |
| 6 | 查看绑定 | 只读，不可保存绑定 |
| 7 | 删除 | 二次确认，提示 ElevenLabs 人声需自行清理 |

### M14.A4 CORS（曾出问题）

| # | 步骤 | 期望 |
|---|------|------|
| 1 | 浏览器 Network：保存模板 | 先 OPTIONS 204，再 **PUT 200** |
| 2 | 响应头含 `Access-Control-Allow-Methods: ...PUT...` | 含 PUT |

---

## 4. Desktop 手工用例

### M14.D1 文字转语音生成

| # | 步骤 | 期望 |
|---|------|------|
| 1 | Agent 登录 → 打开 TTS 生成 | 仅见已启用且有权模板 |
| 2 | 选克隆模板（未启用） | 不在列表中 |
| 3 | 输入中文 ≤1000 字 → 生成 | 返回 audioUrl 可预览 |
| 4 | 语言与模板不一致 | 前端校验报错 |

### M14.D2 WhatsApp 发送

| # | 步骤 | 期望 |
|---|------|------|
| 1 | WA 会话中生成并发送 | 优先 **语音气泡**（PTT） |
| 2 | PTT 失败场景 | 回退 MP3 文档附件（查 Electron 日志 `tts_voice_note_fallback`） |
| 3 | 审计 | `TTS_GENERATE_SUCCESS` / `TTS_AUDIO_SENT`，无 chat 正文 |

### M14.D3 多段录制克隆

| # | 步骤 | 期望 |
|---|------|------|
| 1 | 打开「录制我的声音」 | 显示 3 段朗读稿 Tab |
| 2 | 每段 <10s 停止 | 提示时长不足 |
| 3 | 完成 3 段 → 提交 | 201，提示待 Admin 启用 |
| 4 | 其他账号 | 不可见该模板（启用后仍仅 owner） |
| 5 | Starter 以下 Key | `clone_not_allowed` |

---

## 5. RBAC 与安全

| # | 场景 | 期望 |
|---|------|------|
| 1 | Agent 访问 `/admin/tts/*` | 403 |
| 2 | Manager 读 TTS 设置 | 200 |
| 3 | Manager 写 TTS 设置 | 403 |
| 4 | Agent 调用 `/tts/generate` 未绑定模板 | 403 `template_not_bound` |
| 5 | Agent 使用他人克隆模板 ID | 403 `template_not_owned` |
| 6 | API 响应 / 日志 | 无 `api_key` 明文、无合成全文 |

---

## 6. 回归与红线

- MVP 3 Send Guard / DLP：**不因 TTS 发送而绕过**
- TTS 不自动点击发送按钮（除用户明确触发的 WA 音频发送 IPC）
- 翻译管线、登录、审计：**无回归**

静态扫描建议：

```bash
pnpm typecheck && pnpm lint && pnpm build
rg -n "api_key|sk_" apps/admin-web apps/desktop --glob '!*.test.*'  # 应无硬编码 Key
```

---

## 7. 三层根因（遇错必用）

L1 表象（UI/CORS/403）→ L2 直接根因（路由/权限/字段锁）→ L3 系统根因（设计约束）→ 修复 → 重验。

**典型问题索引：**

| 现象 | 常见根因 |
|------|----------|
| Admin 保存无 PUT 请求 | CORS 未允许 PUT |
| 录制模板无法保存 | 旧后端全量锁定 / 提交了变更的 voice_id |
| 中文克隆不像 | IVC 样本短、multilingual_v2 中文 prosody |
| 克隆提交失败 | Key 非 Starter+ / 样本 <3 段 |
| WA 是 MP3 文件 | PTT 失败，走 document_fallback |

---

## 8. 通过标准

- 第 2 节 Vitest 用例 **全部 pass**
- 第 3–4 节手工用例 **Critical 全 pass**（A1–A4、D1–D3）
- 第 5 节安全用例 **全 pass**
- `pnpm typecheck` / `lint` / `build` 通过

---

## 9. 工具与脚本

| 工具 | 用途 |
|------|------|
| `pnpm exec vitest run test/tts-*.test.ts` | 后端自动化 |
| `apps/backend/scripts/debug-tts.ts` | 最新模板合成探测 |
| Chrome DevTools Network | CORS / PUT 排查 |
| Electron 主进程日志 | PTT / fallback 诊断 |
| ElevenLabs 控制台 | 对比同一 voice_id 合成效果 |

---

## 10. 证据建议（可选归档）

后续可写入 `docs/evidence/mvp14-*.json`（**禁止**含 API Key、聊天正文、完整音频 transcript）：

- `mvp14-tts-vitest-summary.json` — 自动化结果
- `mvp14-admin-template-save.json` — PUT 200 + 无 Key 泄漏
- `mvp14-desktop-clone-submit.json` — clone_id / template_id / sample_count only
- `mvp14-wa-ptt-send.json` — sendMode: voice_note | document_fallback
