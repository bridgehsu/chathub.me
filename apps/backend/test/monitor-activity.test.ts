import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 51).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 53).toString("base64");
process.env.HX_JWT_SECRET = "activity-test-secret-activity-test-secret-1";
process.env.DATABASE_URL = "file:./test-monitor-activity.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
let otherTenantId: string;
let deviceId: string;
let deviceToken: string;
let otherDeviceId: string;
const tok: Record<string, string> = {};
const PW = "Secret123!pass";

const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const agentAuth = (t: string) => ({ "x-monitor-device-token": t });
/**
 * 直接建设备时要自己算 token hash（注册接口里是 hashForLookup(rawToken)）。
 * 用动态 import：encryption 模块在导入时就读环境变量，而 env 是在本文件顶部赋值的。
 */
async function hashToken(raw: string): Promise<string> {
  const { hashForLookup } = await import("../src/common/utils/encryption.js");
  return hashForLookup(raw);
}

async function mkUser(username: string, role: string, tId = tenantId) {
  const { hashPassword } = await import("../src/auth/password.js");
  await prisma.user.create({ data: { tenantId: tId, username, role, status: "active", passwordHash: await hashPassword(PW) } });
}

const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data?.access as string;

async function postActivity(token: string | null, payload: unknown) {
  return app.inject({
    method: "POST",
    url: "/monitor/agent/activity",
    headers: token ? agentAuth(token) : {},
    payload: payload as Record<string, unknown>
  });
}

/** 基准时间固定，避免用例之间因 Date.now 漂移互相干扰。 */
const T0 = Date.UTC(2026, 6, 28, 10, 0, 0);

beforeAll(async () => {
  resetSqliteDatabase("test-monitor-activity.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const t = await prisma.tenant.create({ data: { name: "ActivityTenant" } });
  tenantId = t.id;
  const other = await prisma.tenant.create({ data: { name: "ActivityOtherTenant" } });
  otherTenantId = other.id;
  await seedPermissions(prisma);
  await mkUser("admin", "Admin");
  await mkUser("manager", "Manager");
  await mkUser("agent", "Agent");

  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  for (const n of ["admin", "manager", "agent"]) tok[n] = await login(n);

  const registered = await app.inject({
    method: "POST",
    url: "/monitor/agent/register",
    payload: { tenant_id: tenantId, machine_id: "MACHINE-A", name: "客服机 A", os: "darwin", version: "1.0.0" }
  });
  deviceId = registered.json().data.id as string;
  deviceToken = registered.json().data.agent_token as string;

  const otherDevice = await prisma.monitorDevice.create({
    data: { tenantId: otherTenantId, machineId: "MACHINE-B", name: "他租户机", agentTokenHash: "x" }
  });
  otherDeviceId = otherDevice.id;
});

afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

describe("POST /monitor/agent/activity —— 鉴权", () => {
  it("缺 x-monitor-device-token → 401", async () => {
    const r = await postActivity(null, { device_id: deviceId, events: [] });
    expect(r.statusCode).toBe(401);
  });

  it("token 不匹配 → 401", async () => {
    const r = await postActivity("wrong-token", { device_id: deviceId, events: [] });
    expect(r.statusCode).toBe(401);
  });

  it("device_id 不存在 → 401（不泄漏设备是否存在）", async () => {
    const r = await postActivity(deviceToken, { device_id: "no-such-device", events: [] });
    expect(r.statusCode).toBe(401);
  });
});

describe("POST /monitor/agent/activity —— 落库", () => {
  it("批量写入：tenant_id 由设备映射、timestamp(ms) 转 event_ts、detail 落库可读回", async () => {
    const r = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [
        {
          event_type: "app_focus",
          timestamp: T0,
          app_name: "Google Chrome",
          window_title: "客户对账 - Google Chrome",
          process_id: 1234,
          detail: { previous_app: "WhatsApp", previous_duration_secs: 42 }
        },
        { event_type: "process_start", timestamp: T0 + 1000, app_name: "Terminal", process_id: 2222 },
        { event_type: "user_idle", timestamp: T0 + 2000 }
      ]
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toMatchObject({ received: 3, accepted: 3, duplicated: 0, rejected: 0 });

    const rows = await prisma.deviceActivityEvent.findMany({ where: { deviceId }, orderBy: { eventTs: "asc" } });
    expect(rows).toHaveLength(3);
    // tenant_id 来自设备注册记录，请求体里根本没有该字段
    expect(rows.every((row) => row.tenantId === tenantId)).toBe(true);
    expect(rows[0].eventTs.getTime()).toBe(T0);
    expect(rows[0].appName).toBe("Google Chrome");
    expect(rows[0].windowTitle).toBe("客户对账 - Google Chrome");
    expect(Number(rows[0].processId)).toBe(1234);
    // 可空字段：agent 不发送时落 null
    expect(rows[2].appName).toBeNull();
    expect(rows[2].processId).toBeNull();
    expect(rows[2].detail).toBeNull();

    const { decodeDetail } = await import("../src/monitor/service/activity.service.js");
    expect(decodeDetail(rows[0].detail)).toEqual({ previous_app: "WhatsApp", previous_duration_secs: 42 });
  });

  it("上报即刷新在线状态与 last_seen_at", async () => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    expect(device?.status).toBe("online");
  });

  it("整批重发（响应丢失场景）→ 幂等，不产生重复行", async () => {
    const payload = {
      device_id: deviceId,
      events: [
        {
          event_type: "app_focus",
          timestamp: T0,
          app_name: "Google Chrome",
          window_title: "客户对账 - Google Chrome",
          process_id: 1234,
          detail: { previous_app: "WhatsApp", previous_duration_secs: 42 }
        },
        { event_type: "process_start", timestamp: T0 + 1000, app_name: "Terminal", process_id: 2222 }
      ]
    };
    const r = await postActivity(deviceToken, payload);
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toMatchObject({ received: 2, accepted: 0, duplicated: 2 });
    expect(await prisma.deviceActivityEvent.count({ where: { deviceId } })).toBe(3);
  });

  it("同一请求内的重复事件只落一条", async () => {
    const event = { event_type: "user_active", timestamp: T0 + 5000 };
    const r = await postActivity(deviceToken, { device_id: deviceId, events: [event, event, event] });
    expect(r.json().data).toMatchObject({ received: 3, accepted: 1, duplicated: 2 });
  });

  it("agent 带 event_id 时按 event_id 去重（内容变了也算同一条），并落到 event_id 列", async () => {
    const uuid = "3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
    const first = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_id: uuid, event_type: "app_focus", timestamp: T0 + 6000, app_name: "Slack" }]
    });
    expect(first.json().data.accepted).toBe(1);
    const row = await prisma.deviceActivityEvent.findUnique({ where: { eventId: uuid } });
    expect(row?.appName).toBe("Slack");

    // 同 event_id 重发（后端已落库但响应丢了的场景）：内容不同也算同一条，不产生重复行
    const second = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_id: uuid, event_type: "app_focus", timestamp: T0 + 9999, app_name: "Slack 改名了" }]
    });
    expect(second.json().data).toMatchObject({ accepted: 0, duplicated: 1 });
    expect(await prisma.deviceActivityEvent.count({ where: { eventId: uuid } })).toBe(1);
    // 首次写入的内容保持不变（DO NOTHING 语义，不是 upsert 覆盖）
    const after = await prisma.deviceActivityEvent.findUnique({ where: { eventId: uuid } });
    expect(after?.appName).toBe("Slack");
  });

  it("event_id 大小写/空白不同视为同一条", async () => {
    const uuid = "AAAABBBB-CCCC-4DDD-8EEE-FFFF00001111";
    const first = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_id: uuid, event_type: "user_active", timestamp: T0 + 6100 }]
    });
    expect(first.json().data.accepted).toBe(1);
    const second = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_id: `  ${uuid.toLowerCase()}  `, event_type: "user_active", timestamp: T0 + 6100 }]
    });
    expect(second.json().data).toMatchObject({ accepted: 0, duplicated: 1 });
    expect(await prisma.deviceActivityEvent.count({ where: { eventId: uuid.toLowerCase() } })).toBe(1);
  });

  it("同一 event_id 跨设备重复：全局唯一约束兜住，不产生重复行也不 5xx", async () => {
    const uuid = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
    const other = await prisma.monitorDevice.create({
      data: { tenantId, machineId: "MACHINE-D", name: "另一台", agentTokenHash: await hashToken("tok-d") }
    });
    const ok = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_id: uuid, event_type: "process_start", timestamp: T0 + 6200, app_name: "X" }]
    });
    expect(ok.json().data.accepted).toBe(1);
    const cross = await app.inject({
      method: "POST", url: "/monitor/agent/activity",
      headers: agentAuth("tok-d"),
      payload: { device_id: other.id, events: [{ event_id: uuid, event_type: "process_start", timestamp: T0 + 6200, app_name: "X" }] }
    });
    expect(cross.statusCode).toBe(200);
    expect(cross.json().data).toMatchObject({ accepted: 0, duplicated: 1 });
    expect(await prisma.deviceActivityEvent.count({ where: { eventId: uuid } })).toBe(1);
  });

  it("event_id 不是合法 UUID：派生一个稳定 UUID 落库，仍然幂等（直接塞进 uuid 列会 5xx）", async () => {
    const bad = "evt-not-a-uuid-1";
    const first = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_id: bad, event_type: "app_focus", timestamp: T0 + 6300, app_name: "Legacy" }]
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().data.accepted).toBe(1);
    const second = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_id: bad, event_type: "app_focus", timestamp: T0 + 6300, app_name: "Legacy" }]
    });
    expect(second.json().data).toMatchObject({ accepted: 0, duplicated: 1 });
    const row = await prisma.deviceActivityEvent.findFirst({ where: { deviceId, eventTs: new Date(T0 + 6300) } });
    expect(row?.eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("不带 event_id 的事件：按内容派生 UUID，彼此不撞且重传仍幂等", async () => {
    const events = [
      { event_type: "user_idle", timestamp: T0 + 6400 },
      { event_type: "user_idle", timestamp: T0 + 6401 },
      { event_type: "user_idle", timestamp: T0 + 6402 }
    ];
    const first = await postActivity(deviceToken, { device_id: deviceId, events });
    expect(first.json().data.accepted).toBe(3);
    // 删掉 dedup_key 之后，老 agent（不带 event_id）的重传靠派生 UUID 仍然不产生重复行
    const again = await postActivity(deviceToken, { device_id: deviceId, events });
    expect(again.json().data).toMatchObject({ accepted: 0, duplicated: 3 });
    const rows = await prisma.deviceActivityEvent.findMany({
      where: { deviceId, eventTs: { in: events.map((e) => new Date(e.timestamp)) } }
    });
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.eventId)).size).toBe(3);
  });

  it("同一事件内容在不同设备上派生出不同 UUID（派生键带 device_id）", async () => {
    const other = await prisma.monitorDevice.create({
      data: { tenantId, machineId: "MACHINE-E", name: "第三台", agentTokenHash: await hashToken("tok-e") }
    });
    const event = { event_type: "process_stop", timestamp: T0 + 6500, app_name: "Shared", process_id: 999 };
    await postActivity(deviceToken, { device_id: deviceId, events: [event] });
    const r = await app.inject({
      method: "POST", url: "/monitor/agent/activity",
      headers: agentAuth("tok-e"),
      payload: { device_id: other.id, events: [event] }
    });
    // 两台设备各自留痕，不会被误判成同一条
    expect(r.json().data).toMatchObject({ accepted: 1, duplicated: 0 });
  });

  it("脏数据逐条拒绝但仍返 2xx（否则 agent 会无限重传修不好的数据）", async () => {
    const r = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [
        { event_type: "screenshot_taken", timestamp: T0 + 7000 },
        { event_type: "app_focus", timestamp: 123 },
        { event_type: "app_focus", timestamp: Date.now() + 30 * 24 * 60 * 60 * 1000 },
        { event_type: "user_active", timestamp: T0 + 7001, app_name: "Finder" }
      ]
    });
    expect(r.statusCode).toBe(200);
    const data = r.json().data;
    expect(data).toMatchObject({ received: 4, accepted: 1, rejected: 3 });
    expect(data.rejections.map((x: { reason_code: string }) => x.reason_code)).toEqual([
      "UNSUPPORTED_EVENT_TYPE",
      "TIMESTAMP_OUT_OF_RANGE",
      "TIMESTAMP_OUT_OF_RANGE"
    ]);
  });

  it("超长 window_title 截断而不是丢事件", async () => {
    const r = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_type: "app_focus", timestamp: T0 + 8000, app_name: "Editor", window_title: "标".repeat(3000) }]
    });
    expect(r.json().data.accepted).toBe(1);
    const row = await prisma.deviceActivityEvent.findFirst({ where: { deviceId, eventTs: new Date(T0 + 8000) } });
    expect(row?.windowTitle?.length).toBe(1024);
  });

  it("超出单批上限 → 400（不静默截断）", async () => {
    const events = Array.from({ length: 5001 }, (_, i) => ({ event_type: "user_active", timestamp: T0 + 100000 + i }));
    const r = await postActivity(deviceToken, { device_id: deviceId, events });
    expect(r.statusCode).toBe(400);
  });
});

/**
 * 回归：agent 把任意非 2xx 当作"重试"，所以凡是 agent 自己修不好的输入都不能返非 2xx，
 * 否则该设备的本地缓冲永远排不空、并持续冲击接口。下面每条都对应一个真实踩过的坑。
 */
describe("POST /monitor/agent/activity —— 非 2xx 死循环防护", () => {
  it("大批量 + 长标题（超 Fastify 默认 1MiB body 限制）仍能落库，不返 413", async () => {
    const events = Array.from({ length: 900 }, (_, i) => ({
      event_type: "app_focus",
      timestamp: T0 + 200000 + i,
      app_name: "Chrome",
      window_title: "标题".repeat(400)
    }));
    const bytes = Buffer.byteLength(JSON.stringify({ device_id: deviceId, events }));
    expect(bytes).toBeGreaterThan(1024 * 1024);
    const r = await postActivity(deviceToken, { device_id: deviceId, events });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.accepted).toBe(900);
  });

  it("window_title 超长 → 截断入库，不返 400", async () => {
    const r = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_type: "app_focus", timestamp: T0 + 300001, window_title: "x".repeat(70000) }]
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.accepted).toBe(1);
    const row = await prisma.deviceActivityEvent.findFirst({ where: { deviceId, eventTs: new Date(T0 + 300001) } });
    expect(row?.windowTitle?.length).toBe(1024);
  });

  it("app_name 超长 → 截断入库，不返 400", async () => {
    const r = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_type: "app_focus", timestamp: T0 + 300002, app_name: "y".repeat(5000) }]
    });
    expect(r.statusCode).toBe(200);
    const row = await prisma.deviceActivityEvent.findFirst({ where: { deviceId, eventTs: new Date(T0 + 300002) } });
    expect(row?.appName?.length).toBe(256);
  });

  it("detail 形状不对（数组/标量）→ 丢 detail 保留事件，不返 400", async () => {
    const r = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [
        { event_type: "app_focus", timestamp: T0 + 300003, detail: [1, 2, 3] },
        { event_type: "app_focus", timestamp: T0 + 300004, detail: "字符串" }
      ]
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.accepted).toBe(2);
    const rows = await prisma.deviceActivityEvent.findMany({
      where: { deviceId, eventTs: { in: [new Date(T0 + 300003), new Date(T0 + 300004)] } }
    });
    expect(rows.every((row) => row.detail === null)).toBe(true);
  });

  it("detail 超 8KB → 丢 detail 保留事件", async () => {
    const r = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_type: "app_focus", timestamp: T0 + 300005, detail: { previous_app: "z".repeat(9000) } }]
    });
    expect(r.json().data.accepted).toBe(1);
    const row = await prisma.deviceActivityEvent.findFirst({ where: { deviceId, eventTs: new Date(T0 + 300005) } });
    expect(row?.detail).toBeNull();
  });

  it("截断不劈开 emoji 代理对", async () => {
    // 1023 个 ASCII + 1 个 emoji：截断点正好落在代理对中间
    const title = "a".repeat(1023) + "🙂🙂";
    const r = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_type: "app_focus", timestamp: T0 + 300006, window_title: title }]
    });
    expect(r.json().data.accepted).toBe(1);
    const row = await prisma.deviceActivityEvent.findFirst({ where: { deviceId, eventTs: new Date(T0 + 300006) } });
    expect(row?.windowTitle).toBe("a".repeat(1023));
    expect(row?.windowTitle).not.toContain("�");
  });

  it("同一批次并发重传：不抛错，最终只落一条", async () => {
    const payload = {
      device_id: deviceId,
      events: [{ event_type: "app_focus", timestamp: T0 + 500001, app_name: "Race", process_id: 77 }]
    };
    const results = await Promise.all([
      postActivity(deviceToken, payload),
      postActivity(deviceToken, payload),
      postActivity(deviceToken, payload)
    ]);
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    const total = results.reduce((sum, r) => sum + (r.json().data.accepted as number), 0);
    expect(total).toBe(1);
    expect(await prisma.deviceActivityEvent.count({ where: { deviceId, eventTs: new Date(T0 + 500001) } })).toBe(1);
  });

  it("满批 5000 条：不撞 SQL 绑定参数上限，写入与重传去重都正确", async () => {
    const base = T0 + 900_000;
    const events = Array.from({ length: 5000 }, (_, i) => ({
      event_type: "app_focus", timestamp: base + i, app_name: `App${i}`, process_id: i
    }));
    const first = await postActivity(deviceToken, { device_id: deviceId, events });
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toMatchObject({ received: 5000, accepted: 5000, duplicated: 0 });
    // 重传整批：走分片后的 in 查询去重路径
    const again = await postActivity(deviceToken, { device_id: deviceId, events });
    expect(again.json().data).toMatchObject({ accepted: 0, duplicated: 5000 });
  });

  it("整批脏数据时 rejections 有上限，但 rejected 计数是全量", async () => {
    const events = Array.from({ length: 120 }, (_, i) => ({ event_type: "unknown_type", timestamp: T0 + 400000 + i }));
    const r = await postActivity(deviceToken, { device_id: deviceId, events });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.rejected).toBe(120);
    expect(r.json().data.rejections).toHaveLength(50);
  });
});

describe("GET /monitor/devices/:id/activity", () => {
  it("Agent 角色无 MONITOR_READ → 403", async () => {
    const r = await app.inject({ method: "GET", url: `/monitor/devices/${deviceId}/activity`, headers: auth(tok.agent) });
    expect(r.statusCode).toBe(403);
  });

  it("未登录 → 401", async () => {
    const r = await app.inject({ method: "GET", url: `/monitor/devices/${deviceId}/activity` });
    expect(r.statusCode).toBe(401);
  });

  it("跨租户设备 → 404", async () => {
    const r = await app.inject({ method: "GET", url: `/monitor/devices/${otherDeviceId}/activity`, headers: auth(tok.admin) });
    expect(r.statusCode).toBe(404);
  });

  it("Admin 分页倒序返回，process_id 是数字、detail 是对象", async () => {
    const r = await app.inject({ method: "GET", url: `/monitor/devices/${deviceId}/activity?page=1&page_size=2`, headers: auth(tok.admin) });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.data).toHaveLength(2);
    expect(body.pagination.page_size).toBe(2);
    expect(body.pagination.filtered_total).toBeGreaterThan(2);
    const times = body.data.map((x: { event_ts: string }) => new Date(x.event_ts).getTime());
    expect(times[0]).toBeGreaterThanOrEqual(times[1]);
  });

  it("按 event_type 与时间范围过滤", async () => {
    const r = await app.inject({
      method: "GET",
      url: `/monitor/devices/${deviceId}/activity?event_type=process_start`,
      headers: auth(tok.manager)
    });
    const body = r.json();
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data.every((x: { event_type: string }) => x.event_type === "process_start")).toBe(true);

    const ranged = await app.inject({
      method: "GET",
      url: `/monitor/devices/${deviceId}/activity?date_from=${new Date(T0 - 1000).toISOString()}&date_to=${new Date(T0 + 500).toISOString()}`,
      headers: auth(tok.admin)
    });
    expect(ranged.json().pagination.filtered_total).toBe(1);
  });

  it("首条记录带 detail 与 process_id 的序列化形态正确", async () => {
    const r = await app.inject({
      method: "GET",
      url: `/monitor/devices/${deviceId}/activity?event_type=app_focus&app_name=Google%20Chrome`,
      headers: auth(tok.admin)
    });
    const row = r.json().data[0];
    expect(row.process_id).toBe(1234);
    expect(row.detail).toEqual({ previous_app: "WhatsApp", previous_duration_secs: 42 });
    // agent 没传 event_id 的事件，返回的是服务端派生的 UUID（而不是缺字段）
    expect(row.event_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("带 event_id 的事件在查询结果里原样返回", async () => {
    const uuid = "11112222-3333-4444-8555-666677778888";
    await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_id: uuid, event_type: "process_stop", timestamp: T0 + 7100, app_name: "ViewCheck" }]
    });
    const r = await app.inject({
      method: "GET",
      url: `/monitor/devices/${deviceId}/activity?event_type=process_stop&app_name=ViewCheck`,
      headers: auth(tok.admin)
    });
    expect(r.json().data[0].event_id).toBe(uuid);
  });
});

describe("GET /monitor/activity/app-usage", () => {
  it("累加 app_focus 的 previous_duration_secs，按 previous_app 归集", async () => {
    await postActivity(deviceToken, {
      device_id: deviceId,
      events: [
        { event_type: "app_focus", timestamp: T0 + 20000, app_name: "Terminal", detail: { previous_app: "WhatsApp", previous_duration_secs: 58 } },
        { event_type: "app_focus", timestamp: T0 + 21000, app_name: "WhatsApp", detail: { previous_app: "Terminal", previous_duration_secs: 10 } },
        // 缺字段 / 负数一律跳过，不污染聚合
        { event_type: "app_focus", timestamp: T0 + 22000, app_name: "Finder", detail: { previous_app: "Terminal" } },
        { event_type: "app_focus", timestamp: T0 + 23000, app_name: "Finder", detail: { previous_app: "Bad", previous_duration_secs: -5 } }
      ]
    });
    const r = await app.inject({ method: "GET", url: "/monitor/activity/app-usage", headers: auth(tok.admin) });
    expect(r.statusCode).toBe(200);
    const rows = r.json().data as Array<{ app_name: string; total_seconds: number; focus_count: number }>;
    const whatsapp = rows.find((x) => x.app_name === "WhatsApp");
    expect(whatsapp).toEqual({ app_name: "WhatsApp", total_seconds: 100, focus_count: 2 });
    expect(rows.find((x) => x.app_name === "Bad")).toBeUndefined();
    // 倒序：耗时最长的排最前
    expect(rows[0].total_seconds).toBeGreaterThanOrEqual(rows[rows.length - 1].total_seconds);
  });

  it("Agent 角色 → 403；跨租户 device_id → 404", async () => {
    expect((await app.inject({ method: "GET", url: "/monitor/activity/app-usage", headers: auth(tok.agent) })).statusCode).toBe(403);
    const r = await app.inject({ method: "GET", url: `/monitor/activity/app-usage?device_id=${otherDeviceId}`, headers: auth(tok.admin) });
    expect(r.statusCode).toBe(404);
  });

  it("应用排行由后端分页，并返回聚合后的总条数和总时长", async () => {
    const base = T0 + 100_000;
    await postActivity(deviceToken, {
      device_id: deviceId,
      events: [
        { event_type: "app_focus", timestamp: base, detail: { previous_app: "Usage-A", previous_duration_secs: 10 } },
        { event_type: "app_focus", timestamp: base + 1000, detail: { previous_app: "Usage-B", previous_duration_secs: 20 } },
        { event_type: "app_focus", timestamp: base + 2000, detail: { previous_app: "Usage-C", previous_duration_secs: 30 } }
      ]
    });
    const from = encodeURIComponent(new Date(base - 1).toISOString());
    const to = encodeURIComponent(new Date(base + 3000).toISOString());
    const r = await app.inject({ method: "GET", url: `/monitor/activity/app-usage?date_from=${from}&date_to=${to}&page=2&page_size=2`, headers: auth(tok.admin) });
    expect(r.statusCode).toBe(200);
    expect(r.json().pagination).toMatchObject({ page: 2, page_size: 2, returned: 1, filtered_total: 3 });
    expect(r.json().data).toEqual([{ app_name: "Usage-A", total_seconds: 10, focus_count: 1 }]);
    expect(r.json().meta.total_seconds).toBe(60);
  });

  it("租户隔离：他租户的事件不计入聚合", async () => {
    await prisma.deviceActivityEvent.create({
      data: {
        deviceId: otherDeviceId,
        tenantId: otherTenantId,
        eventType: "app_focus",
        eventTs: new Date(T0 + 30000),
        appName: "Secret",
        eventId: "aaaa1111-2222-4333-8444-555566667777",
        detail: JSON.stringify({ previous_app: "他租户应用", previous_duration_secs: 9999 })
      }
    });
    const r = await app.inject({ method: "GET", url: "/monitor/activity/app-usage", headers: auth(tok.admin) });
    expect((r.json().data as Array<{ app_name: string }>).find((x) => x.app_name === "他租户应用")).toBeUndefined();
  });
});

describe("保留期清理", () => {
  it("删除接收时间超过保留天数的事件，保留期内的不动", async () => {
    const { purgeExpiredActivityEvents } = await import("../src/monitor/service/activity.service.js");
    const old = new Date(Date.now() - 200 * 24 * 60 * 60 * 1000);
    await prisma.deviceActivityEvent.create({
      data: { deviceId, tenantId, eventType: "user_idle", eventTs: old, receivedAt: old, eventId: "bbbb1111-2222-4333-8444-555566667777" }
    });
    const before = await prisma.deviceActivityEvent.count({ where: { deviceId } });
    const deleted = await purgeExpiredActivityEvents(prisma, 90);
    expect(deleted).toBe(1);
    expect(await prisma.deviceActivityEvent.count({ where: { deviceId } })).toBe(before - 1);
  });

  it("时钟漂移的设备：event_ts 很旧但刚收到 → 不能被立刻清掉", async () => {
    const { purgeExpiredActivityEvents } = await import("../src/monitor/service/activity.service.js");
    const drifted = Date.UTC(2021, 0, 1); // 系统时间被调回 2021 的机器
    const r = await postActivity(deviceToken, {
      device_id: deviceId,
      events: [{ event_type: "user_active", timestamp: drifted }]
    });
    expect(r.json().data.accepted).toBe(1);
    expect(await purgeExpiredActivityEvents(prisma, 90)).toBe(0);
    expect(await prisma.deviceActivityEvent.count({ where: { deviceId, eventTs: new Date(drifted) } })).toBe(1);
  });

  it("设备删除时行为事件级联清理", async () => {
    const device = await prisma.monitorDevice.create({
      data: { tenantId, machineId: "MACHINE-C", name: "临时机", agentTokenHash: "y" }
    });
    await prisma.deviceActivityEvent.create({
      data: { deviceId: device.id, tenantId, eventType: "user_active", eventTs: new Date(T0), eventId: "cccc1111-2222-4333-8444-555566667777" }
    });
    await prisma.monitorDevice.delete({ where: { id: device.id } });
    expect(await prisma.deviceActivityEvent.count({ where: { deviceId: device.id } })).toBe(0);
  });
});
