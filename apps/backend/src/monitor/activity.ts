import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { decodeJsonColumn, encodeJsonColumn } from "../db-json.js";

/** agent 目前上报的事件类型；未知类型整条丢弃（不让脏数据污染聚合）。 */
export const ACTIVITY_EVENT_TYPES = ["app_focus", "process_start", "process_stop", "user_idle", "user_active"] as const;
export type ActivityEventType = (typeof ACTIVITY_EVENT_TYPES)[number];
const EVENT_TYPE_SET = new Set<string>(ACTIVITY_EVENT_TYPES);

/**
 * 单次请求条数上限。留大余量是刻意的：agent 收到非 2xx 会无限重传，
 * 任何"永久性 400"都等于该设备的数据永远卡在本地缓冲里。真正兜底的是路由上的 bodyLimit。
 */
export const ACTIVITY_BATCH_MAX = 5000;
/** 响应里最多回报多少条拒绝原因（避免脏数据批把响应撑爆），计数仍然是全量。 */
const MAX_REPORTED_REJECTIONS = 50;
const APP_NAME_MAX = 256;
const WINDOW_TITLE_MAX = 1024;
const DETAIL_JSON_MAX = 8 * 1024;
/** 客户端时钟漂移容忍：早于 2020-01-01 或晚于当前 +7 天的时间戳视为不可信。 */
const EVENT_TS_MIN = Date.UTC(2020, 0, 1);
const EVENT_TS_FUTURE_TOLERANCE_MS = 7 * 24 * 60 * 60 * 1000;

/** detail 是 JSON 列：PG jsonb / SQLite TEXT，读写统一走 db-json 编解码。 */
const encodeDetail = encodeJsonColumn;
export const decodeDetail = decodeJsonColumn;

/**
 * 字段全部可选：agent 空值不发送，一律按可空处理。
 *
 * 刻意**不对字符串长度设上限**：超长一律截断（见 truncate），不能返 400。
 * agent 把非 2xx 当作"重试"，一个永远修不好的 400 会让该设备的缓冲永远排不空。
 * 同理 detail 收 unknown，形状不对就丢 detail 而不是拒收整条事件。
 */
const activityEventSchema = z.object({
  event_id: z.string().min(1).max(128).optional(),
  event_type: z.string().min(1).max(64),
  timestamp: z.number().finite(),
  app_name: z.string().optional().nullable(),
  window_title: z.string().optional().nullable(),
  process_id: z.number().finite().optional().nullable(),
  detail: z.unknown().optional()
});

export const activityIngestSchema = z.object({
  device_id: z.string().min(1).max(64),
  events: z.array(activityEventSchema).max(ACTIVITY_BATCH_MAX)
});

export type ActivityEventInput = z.infer<typeof activityEventSchema>;

export interface ActivityIngestResult {
  received: number;
  accepted: number;
  duplicated: number;
  rejected: number;
  /** 逐条拒绝原因（脏数据不触发 agent 重试，只回报）；最多 MAX_REPORTED_REJECTIONS 条，rejected 仍是全量计数 */
  rejections: Array<{ index: number; reason_code: string }>;
}

function truncate(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length <= max) return trimmed;
  const sliced = trimmed.slice(0, max);
  // 窗口标题常含 emoji：按 UTF-16 码元切会把代理对劈成半个字符，落库变成替换符。
  const lastCode = sliced.charCodeAt(max - 1);
  return lastCode >= 0xd800 && lastCode <= 0xdbff ? sliced.slice(0, max - 1) : sliced;
}

/** 形状不对或过大都只丢 detail，不丢整条事件——事件本身仍有价值，且拒收会触发 agent 无限重传。 */
function normalizeDetail(detail: unknown): Record<string, unknown> | null {
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return null;
  const record = detail as Record<string, unknown>;
  if (Object.keys(record).length === 0) return null;
  let serialized: string;
  try {
    serialized = JSON.stringify(record);
  } catch {
    return null;
  }
  return serialized.length > DETAIL_JSON_MAX ? null : record;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 把 sha256 摘要摆成 RFC 4122 的形状（版本位 5、变体位 10xx）。
 * PG 的 uuid 列只接受这个格式，所以派生值也必须是合法 UUID。
 */
function hashToUuid(input: string): string {
  const h = createHash("sha256").update(input).digest("hex").slice(0, 32).split("");
  h[12] = "5";
  h[16] = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  const s = h.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/**
 * 幂等键。表上只保留 event_id 一个唯一索引，所以这里必须**永远返回一个合法 UUID**：
 *   - agent 传了合法 UUID  → 原样用（大小写/首尾空白归一化）。
 *   - 传了非 UUID 字符串   → 按该字符串派生，仍然幂等（直接塞进 PG 的 uuid 列会抛错 → 500 → agent 无限重传）。
 *   - 没传                 → 按事件内容派生，覆盖"请求成功但响应丢失 → 整批重发"。
 * 派生时带上 device_id：不同设备的同类事件不该互相撞键。
 */
export function activityEventId(deviceId: string, event: ActivityEventInput): string {
  const raw = event.event_id?.trim().toLowerCase();
  if (raw && UUID_RE.test(raw)) return raw;
  const parts = [
    deviceId,
    raw ?? "",
    event.event_type,
    String(Math.trunc(event.timestamp)),
    event.process_id === null || event.process_id === undefined ? "" : String(Math.trunc(event.process_id)),
    truncate(event.app_name, APP_NAME_MAX) ?? ""
  ].join("|");
  return hashToUuid(parts);
}

interface NormalizedEvent {
  index: number;
  eventId: string;
  row: {
    eventId: string;
    deviceId: string;
    tenantId: string;
    eventType: string;
    eventTs: Date;
    appName: string | null;
    windowTitle: string | null;
    processId: bigint | null;
    detail: unknown;
  };
}

function normalize(
  event: ActivityEventInput,
  index: number,
  deviceId: string,
  tenantId: string,
  now: number
): NormalizedEvent | { index: number; reason_code: string } {
  if (!EVENT_TYPE_SET.has(event.event_type)) return { index, reason_code: "UNSUPPORTED_EVENT_TYPE" };
  const ts = Math.trunc(event.timestamp);
  if (ts < EVENT_TS_MIN || ts > now + EVENT_TS_FUTURE_TOLERANCE_MS) return { index, reason_code: "TIMESTAMP_OUT_OF_RANGE" };
  const pid = event.process_id === null || event.process_id === undefined ? null : Math.trunc(event.process_id);
  if (pid !== null && (pid < 0 || !Number.isSafeInteger(pid))) return { index, reason_code: "INVALID_PROCESS_ID" };
  const eventId = activityEventId(deviceId, event);
  return {
    index,
    eventId,
    row: {
      eventId,
      deviceId,
      tenantId,
      eventType: event.event_type,
      eventTs: new Date(ts),
      appName: truncate(event.app_name, APP_NAME_MAX),
      windowTitle: truncate(event.window_title, WINDOW_TITLE_MAX),
      processId: pid === null ? null : BigInt(pid),
      detail: encodeDetail(normalizeDetail(event.detail))
    }
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";
}

/**
 * 单条 SQL 的行数上限。Prisma 不会自动切分 `createMany` / `in`，而绑定参数是有硬上限的
 * （PG 65535，SQLite 32766）。按单批 5000 行 × 9 列已用到 PG 上限的七成，
 * 以后给表加两三个字段就会**只在生产 PG 上**炸、SQLite 单测照样绿。切分掉这个悬崖。
 */
const DB_CHUNK_ROWS = 500;

function chunked<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * 批量落库。**同步写完才返回**：调用方拿到成功即可对 agent 返 2xx，
 * agent 收到 2xx 会清空本地缓冲，任何"先返回后异步写"都会造成永久丢失。
 * 脏数据逐条拒绝并计数（返 2xx，避免 agent 无限重试）；DB 故障向上抛（由路由返 5xx 触发重试）。
 */
export async function ingestActivityEvents(
  prisma: PrismaClient,
  deviceId: string,
  tenantId: string,
  events: ActivityEventInput[]
): Promise<ActivityIngestResult> {
  const now = Date.now();
  const rejections: Array<{ index: number; reason_code: string }> = [];
  const byKey = new Map<string, NormalizedEvent>();
  let duplicated = 0;
  let rejected = 0;

  for (const [index, event] of events.entries()) {
    const result = normalize(event, index, deviceId, tenantId, now);
    if (!("row" in result)) {
      rejected += 1;
      if (rejections.length < MAX_REPORTED_REJECTIONS) rejections.push(result);
      continue;
    }
    // 同一批内重复（agent 重传时常见）：保留第一条。
    if (byKey.has(result.eventId)) {
      duplicated += 1;
      continue;
    }
    byKey.set(result.eventId, result);
  }

  if (byKey.size === 0) {
    return { received: events.length, accepted: 0, duplicated, rejected, rejections };
  }

  // event_id 是全局唯一的，查询不按 deviceId 收窄——这样同一 event_id 被换台设备重发也能提前识别出来。
  for (const keys of chunked([...byKey.keys()], DB_CHUNK_ROWS)) {
    const existing = await prisma.deviceActivityEvent.findMany({
      where: { eventId: { in: keys } },
      select: { eventId: true }
    });
    for (const row of existing) {
      if (row.eventId === null) continue;
      byKey.delete(row.eventId);
      duplicated += 1;
    }
  }

  const rows = [...byKey.values()].map((e) => e.row) as unknown as Prisma.DeviceActivityEventCreateManyInput[];
  if (rows.length === 0) {
    return { received: events.length, accepted: 0, duplicated, rejected, rejections };
  }

  let accepted = 0;
  for (const batch of chunked(rows, DB_CHUNK_ROWS)) {
    try {
      // skipDuplicates 在 SQLite 不可用，故先查后插；并发重传仍可能撞唯一约束，走下面的逐条兜底。
      const created = await prisma.deviceActivityEvent.createMany({ data: batch });
      accepted += created.count;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      for (const row of batch) {
        try {
          await prisma.deviceActivityEvent.create({ data: row });
          accepted += 1;
        } catch (rowError) {
          if (!isUniqueViolation(rowError)) throw rowError;
          duplicated += 1;
        }
      }
    }
  }

  return { received: events.length, accepted, duplicated, rejected, rejections };
}

export interface ActivityQuery {
  deviceId: string;
  tenantId: string;
  eventType?: string;
  appName?: string;
  dateFrom?: Date;
  dateTo?: Date;
  page: number;
  pageSize: number;
}

export interface ActivityEventView {
  id: string;
  event_id: string | null;
  device_id: string;
  event_type: string;
  event_ts: string;
  app_name: string | null;
  window_title: string | null;
  process_id: number | null;
  detail: Record<string, unknown> | null;
  received_at: string;
}

function toView(row: {
  id: bigint | number;
  eventId: string | null;
  deviceId: string;
  eventType: string;
  eventTs: Date;
  appName: string | null;
  windowTitle: string | null;
  processId: bigint | number | null;
  detail: unknown;
  receivedAt: Date;
}): ActivityEventView {
  return {
    id: String(row.id),
    event_id: row.eventId,
    device_id: row.deviceId,
    event_type: row.eventType,
    event_ts: row.eventTs.toISOString(),
    app_name: row.appName,
    window_title: row.windowTitle,
    process_id: row.processId === null ? null : Number(row.processId),
    detail: decodeDetail(row.detail),
    received_at: row.receivedAt.toISOString()
  };
}

function timeWhere(from?: Date, to?: Date): { gte?: Date; lte?: Date } | undefined {
  const range: { gte?: Date; lte?: Date } = {};
  if (from) range.gte = from;
  if (to) range.lte = to;
  return Object.keys(range).length ? range : undefined;
}

/** 分页在 DB 侧完成（skip/take + count），不做内存过滤——行为事件量级下内存分页会塌方。 */
export async function listActivityEvents(
  prisma: PrismaClient,
  q: ActivityQuery
): Promise<{ data: ActivityEventView[]; total: number }> {
  const eventTs = timeWhere(q.dateFrom, q.dateTo);
  const where = {
    deviceId: q.deviceId,
    tenantId: q.tenantId,
    ...(q.eventType ? { eventType: q.eventType } : {}),
    ...(q.appName ? { appName: q.appName } : {}),
    ...(eventTs ? { eventTs } : {})
  };
  const [total, rows] = await Promise.all([
    prisma.deviceActivityEvent.count({ where }),
    prisma.deviceActivityEvent.findMany({
      where,
      orderBy: { eventTs: "desc" },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize
    })
  ]);
  return { data: rows.map(toView), total };
}

/** 聚合扫描上限：超过则截断并在响应里置 truncated，让调用方收窄时间范围而不是拿到静默错误的结果。 */
export const APP_USAGE_SCAN_LIMIT = 50_000;

export interface AppUsageRow {
  app_name: string;
  total_seconds: number;
  focus_count: number;
}

/**
 * 应用使用时长聚合：累加 app_focus 事件 detail 里的 previous_duration_secs
 * （agent 在切走时才知道上一个应用停留了多久，故时长挂在"下一条"事件上，按 previous_app 归集）。
 * detail 在两种 provider 下类型不同（jsonb / TEXT），无法用单条 SQL 聚合，故在应用层做。
 */
export async function aggregateAppUsage(
  prisma: PrismaClient,
  q: { tenantId: string; deviceId?: string; dateFrom?: Date; dateTo?: Date; page: number; pageSize: number }
): Promise<{ data: AppUsageRow[]; total: number; totalSeconds: number; scanned: number; truncated: boolean }> {
  const eventTs = timeWhere(q.dateFrom, q.dateTo);
  const rows = await prisma.deviceActivityEvent.findMany({
    where: {
      tenantId: q.tenantId,
      eventType: "app_focus",
      ...(q.deviceId ? { deviceId: q.deviceId } : {}),
      ...(eventTs ? { eventTs } : {})
    },
    orderBy: { eventTs: "desc" },
    take: APP_USAGE_SCAN_LIMIT + 1,
    select: { detail: true }
  });
  const truncated = rows.length > APP_USAGE_SCAN_LIMIT;
  const scanRows = truncated ? rows.slice(0, APP_USAGE_SCAN_LIMIT) : rows;

  const totals = new Map<string, { seconds: number; count: number }>();
  for (const row of scanRows) {
    const detail = decodeDetail(row.detail);
    if (!detail) continue;
    const app = typeof detail.previous_app === "string" ? detail.previous_app.trim() : "";
    const secs = typeof detail.previous_duration_secs === "number" ? detail.previous_duration_secs : NaN;
    if (!app || !Number.isFinite(secs) || secs < 0) continue;
    const entry = totals.get(app) ?? { seconds: 0, count: 0 };
    entry.seconds += secs;
    entry.count += 1;
    totals.set(app, entry);
  }

  const all = [...totals.entries()]
    .map(([app_name, v]) => ({ app_name, total_seconds: Math.round(v.seconds), focus_count: v.count }))
    .sort((a, b) => b.total_seconds - a.total_seconds);
  const totalSeconds = all.reduce((sum, item) => sum + item.total_seconds, 0);
  const data = all.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
  return { data, total: all.length, totalSeconds, scanned: scanRows.length, truncated };
}

/**
 * 按保留期清理超期事件；返回删除条数。
 *
 * 按 `received_at`（服务端时钟）而不是 `event_ts` 判定：event_ts 来自客户端，
 * 一台系统时间被调到两年前的设备，其数据刚落库就会被下一次清理扫掉。
 * received_at 保证"收到之后至少留 retentionDays 天"，且单调可信。
 */
export async function purgeExpiredActivityEvents(prisma: PrismaClient, retentionDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const result = await prisma.deviceActivityEvent.deleteMany({ where: { receivedAt: { lt: cutoff } } });
  return result.count;
}
