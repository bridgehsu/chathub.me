/**
 * 双 provider 下的 JSON 列读写。
 *
 * 事实源 schema.prisma 里的 `Json` 在 PG 是 jsonb（读写都是对象），但
 * scripts/prepare-sqlite.mjs 派生 SQLite schema 时会降级成 `String`（TEXT，读写都是字符串）。
 * 同一份业务代码要按当前库的方言编码，不能靠 Prisma 猜——直接把对象写进 SQLite 的 TEXT 列会报类型错。
 */
const IS_SQLITE = (process.env.DATABASE_URL ?? "").startsWith("file:");

/**
 * 写入 JSON 列：PG 传对象，SQLite 传序列化字符串。
 * 返回类型由调用点的字段类型推断——两种 provider 生成的 Prisma Client 字段类型本就不同
 * （JsonValue / string），泛型让同一份代码在两边都能通过类型检查。
 */
export function encodeJsonColumn<T = unknown>(value: Record<string, unknown> | null): T {
  if (value === null) return null as T;
  return (IS_SQLITE ? JSON.stringify(value) : value) as T;
}

/** 读取 JSON 列：兼容对象（PG）与字符串（SQLite）；非对象或解析失败一律返回 null。 */
export function decodeJsonColumn(raw: unknown): Record<string, unknown> | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}
