import { z } from "zod";

/** 启动时校验必需 env；缺失/非法 → fail-fast（不打印 key 值）。 */
const schema = z.object({
  HX_MASTER_KEY: z.string().min(1, "HX_MASTER_KEY required"),
  HX_LOOKUP_KEY: z.string().min(1, "HX_LOOKUP_KEY required"),
  HX_JWT_SECRET: z.string().min(16, "HX_JWT_SECRET too short"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL required"),
  PORT: z.coerce.number().default(4000),
  // MVP5: backend-only Google Cloud Translation API key. Never expose to Desktop/Admin Web.
  GOOGLE_TRANSLATE_API_KEY: z.string().optional(),
  // 访问 Google 翻译等外网服务的出站代理（大陆部署通常必需）。仅作用于显式使用它的出站 fetch，
  // 不影响 MinIO 等内网请求。未配置则直连。也兼容读取 HTTPS_PROXY/https_proxy。
  TRANSLATION_HTTPS_PROXY: z.string().optional(),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // MinIO 配置
  MINIO_ENDPOINT: z.string().default("http://minio:9000"),
  MINIO_ROOT_USER: z.string().default("root"),
  MINIO_ROOT_PASSWORD: z.string().default(""),
  MINIO_BUCKET: z.string().default("hx-translator"),
  MINIO_REGION: z.string().default("us-east-1"),
  MINIO_USE_SSL: z.string().default("false"),
  // 文件公开访问时使用的外部 URL（与 MINIO_ENDPOINT 可不同，如 CDN/公网地址）
  MINIO_PUBLIC_URL: z.string().optional(),
  // 长语音任务（可选 Redis；未配置则进程内队列）
  REDIS_URL: z.string().optional(),
  SPEECH_SEGMENT_DURATION_SECONDS: z.coerce.number().optional(),
  SPEECH_SEGMENT_MAX_CONCURRENCY: z.coerce.number().optional(),
  SPEECH_MAX_DURATION_SECONDS: z.coerce.number().optional(),
  SPEECH_MAX_FILE_SIZE_MB: z.coerce.number().optional(),
  // 终端行为事件保留天数：超期由后台定时任务删除（行为事件量远大于软件清单，必须清理）。
  MONITOR_ACTIVITY_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90)
});

function base64Bytes(v: string): number {
  try { return Buffer.from(v, "base64").length; } catch { return 0; }
}

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => i.path.join(".") + ": " + i.message).join("; ");
    throw new Error("[config] invalid environment: " + msg);
  }
  if (base64Bytes(parsed.data.HX_MASTER_KEY) !== 32) {
    throw new Error("[config] HX_MASTER_KEY must be base64 of exactly 32 bytes");
  }
  return parsed.data;
}
