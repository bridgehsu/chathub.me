# 长语音流式识别与翻译（Speech Streaming）

## 现有架构分析

| 模块 | 现状 | 本方案 |
|------|------|--------|
| 后端框架 | Fastify + Prisma + MinIO | 新增 `apps/backend/src/speech/` |
| 短语音 | `POST /translation/media/recognize` 同步 STT | **保留不变**（≤约 55s） |
| 队列 | 无 | BullMQ + Redis（`REDIS_URL`）；未配置时进程内队列 |
| 事件 | 无 SSE | `speech_task_events` 表 + SSE，支持 `Last-Event-ID` |
| FFmpeg | 仅桌面 | 后端优先 WAV PCM 切片；非 WAV 用 `ffmpeg-static` |
| 前端气泡 | Electron DOM 注入 | SSE + 打字机，经 IPC `applyMediaResults` 刷新 |

## 可复用模块

- `translation/media-google.ts` → 片段 STT
- `translation/google.ts` → 片段翻译
- `settings/integrations.ts` → Google API Key
- `media/minio.ts` → 原始/归一化音频存储
- `http/proxy.ts` → 出站代理
- 桌面 `audio-convert.ts` → 上传前转 LINEAR16 WAV

## 数据库变更

迁移：`apps/backend/prisma/migrations/20260728150000_speech_streaming_tasks/`

表：`speech_tasks` / `speech_segments` / `speech_task_events`

```bash
cd apps/backend && pnpm prisma:migrate
# 或生产：pnpm prisma migrate deploy
```

## 环境变量

```env
# 可选；不配则用进程内队列
REDIS_URL=redis://127.0.0.1:6379

SPEECH_SEGMENT_DURATION_SECONDS=20
SPEECH_SEGMENT_MAX_CONCURRENCY=2
SPEECH_MAX_DURATION_SECONDS=300
SPEECH_MAX_FILE_SIZE_MB=50

# 已有
GOOGLE_TRANSLATE_API_KEY=...
TRANSLATION_HTTPS_PROXY=...
MINIO_ENDPOINT=...
```

## Google Cloud 权限

- Cloud Speech-to-Text API
- Cloud Translation API
-（同一 API Key 或服务账号）

## FFmpeg

- 优先处理桌面已转好的 16kHz mono WAV（无需 ffmpeg）
- 其它格式需要本机/`ffmpeg-static` 可执行文件
- Docker 镜像建议：`apt-get install -y ffmpeg`

## Redis / BullMQ

```bash
docker run -d --name hx-redis -p 6379:6379 redis:7
export REDIS_URL=redis://127.0.0.1:6379
```

未配置 `REDIS_URL` 时自动降级为进程内异步队列（单实例可用）。

## Nginx SSE

```nginx
location /api/speech/ {
    proxy_pass http://backend_upstream;
    proxy_http_version 1.1;
    proxy_buffering off;
    proxy_cache off;
    gzip off;
    proxy_read_timeout 600s;
    proxy_send_timeout 600s;
    add_header X-Accel-Buffering no;
}
```

（若网关把 `/api` 剥掉，后端路径为 `/speech/...`。）

## 接口

### 创建任务

`POST /speech/tasks` multipart：`file,messageId,conversationId,sourceLanguage,targetLanguage`

### SSE

`GET /speech/tasks/:taskId/events`  
Header：`Authorization: Bearer …`，可选 `Last-Event-ID`

### 快照 / 取消 / 重试

- `GET /speech/tasks/:taskId`
- `POST /speech/tasks/:taskId/cancel`
- `POST /speech/tasks/:taskId/retry`（仅失败片段）

## 本地启动

```bash
# 1. 迁移
pnpm --filter @hx/backend prisma migrate deploy
pnpm --filter @hx/backend prisma:generate

# 2. 后端
pnpm --filter @hx/backend dev

# 3. 桌面
VITE_DEV_SERVER_URL=http://localhost:5175 pnpm --filter @hx/desktop start
```

## 桌面行为

- 语音估算时长 ≥ 55s → 上传创建任务 + SSE：
  1. **先完整识别**：按段流式更新原文，译文区显示识别进度（如 `正在识别 2/5 40%`）
  2. **识别全部结束后**进度消失，提示「正在翻译…」
  3. **整篇一次翻译**后写入译文，并只弹一次完成 toast（中间态 `quiet` 不弹）
- 更短语音 → 仍走原 `POST /translation/media/recognize`

## 单元测试

```bash
pnpm --filter @hx/backend test src/speech
```

## 已知限制

1. 第一版切片为固定 ~20s + 500ms 重叠（`SilenceAwareSegmentStrategy` 已预留）
2. 术语表 Glossary 接口已预留，尚未接 GCP Glossary
3. 监控指标（Prometheus）未接入，仅有结构化日志
4. 多实例部署需配置 `REDIS_URL`，否则队列仅本进程有效
5. SSE 使用 fetch ReadableStream（非原生 EventSource），以便带 Bearer Token

## 后续优化

- 静音感知切片
- Redis Stream 事件热存储
- 部分失败一键重试 UI
- 历史消息打开时按 taskId 拉快照（跳过打字机）
