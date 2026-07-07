import { z } from "zod";

/** 启动时校验必需 env；缺失/非法 → fail-fast（不打印 key 值）。 */
const schema = z.object({
  HX_MASTER_KEY: z.string().min(1, "HX_MASTER_KEY required"),
  HX_LOOKUP_KEY: z.string().min(1, "HX_LOOKUP_KEY required"),
  HX_JWT_SECRET: z.string().min(16, "HX_JWT_SECRET too short"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL required"),
  PORT: z.coerce.number().default(4000),
  // 逗号分隔的允许跨域来源（admin-web dev）。仅回显白名单内的 Origin，不使用通配符。
  HX_CORS_ORIGINS: z.string().default("http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174"),
  // MVP5: backend-only Google Cloud Translation API key. Never expose to Desktop/Admin Web.
  GOOGLE_TRANSLATE_API_KEY: z.string().optional(),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development")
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
