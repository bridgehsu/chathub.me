import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 21).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 22).toString("base64");
process.env.HX_JWT_SECRET = "archive-test-secret-archive-test-secret";
process.env.DATABASE_URL = "file:./test-archive.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let adminToken = "";
let managerToken = "";
const PW = "Secret123!pass";

beforeAll(async () => {
  resetSqliteDatabase("test-archive.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const { hashPassword } = await import("../src/auth/password.js");
  const tenant = await prisma.tenant.create({ data: { name: "ArchiveTenant" } });
  await seedPermissions(prisma);
  await prisma.user.create({ data: { tenantId: tenant.id, username: "admin", role: "Admin", status: "active", passwordHash: await hashPassword(PW) } });
  await prisma.user.create({ data: { tenantId: tenant.id, username: "manager", role: "Manager", status: "active", passwordHash: await hashPassword(PW) } });
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  adminToken = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "admin", password: PW } })).json().data.access;
  managerToken = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "manager", password: PW } })).json().data.access;
});

beforeEach(async () => {
  await prisma.archivedGroupMember.deleteMany().catch(() => undefined);
  await prisma.archivedGroupEvent.deleteMany().catch(() => undefined);
  await prisma.archivedGroup.deleteMany().catch(() => undefined);
  await prisma.archivedMessageRevision.deleteMany();
  await prisma.archivedMessage.deleteMany();
  await prisma.auditLog.deleteMany();
});

afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

const adminAuth = () => ({ authorization: `Bearer ${adminToken}` });
const managerAuth = () => ({ authorization: `Bearer ${managerToken}` });

describe("MVP7 archive pre_send_body", () => {
  it("stores outgoing pre_send_body encrypted and returns it to archive readers", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [
          {
            env_id: "env-1",
            platform: "whatsapp",
            chat_type: "direct",
            conversation_id: "12345@c.us",
            direction: "out",
            type: "text",
            self_account: "me@c.us",
            self_name: "Me",
            peer_account: "12345@c.us",
            peer_name: "Customer",
            body: "🔒",
            pre_send_body: "我要充值 100 元",
            fingerprint: "wa:test:archive:1",
            sent_at: "2026-07-24T06:00:00.000Z"
          }
        ]
      }
    });
    expect(create.statusCode).toBe(201);

    const rows = await prisma.archivedMessage.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.preSendBodyEnc).toBeTruthy();
    expect(rows[0]!.preSendBodyEnc).not.toContain("我要充值");

    const list = await app.inject({ method: "GET", url: "/archive/messages", headers: managerAuth() });
    expect(list.statusCode).toBe(200);
    expect(list.json().data[0].body).toBe("🔒");
    expect(list.json().data[0].pre_send_body).toBe("我要充值 100 元");
    const detail = await app.inject({ method: "GET", url: `/archive/messages/${rows[0]!.id}`, headers: managerAuth() });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data.pre_send_body).toBe("我要充值 100 元");
  });

  it("falls back to the sent body when outgoing pre_send_body is omitted", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [
          {
            env_id: "env-1",
            platform: "whatsapp",
            chat_type: "direct",
            conversation_id: "67890@c.us",
            direction: "out",
            type: "text",
            self_account: "me@c.us",
            self_name: "Me",
            peer_account: "67890@c.us",
            peer_name: "Customer",
            body: "正常外发内容",
            fingerprint: "wa:test:archive:2",
            sent_at: "2026-07-24T06:00:10.000Z"
          }
        ]
      }
    });
    expect(create.statusCode).toBe(201);

    const list = await app.inject({ method: "GET", url: "/archive/messages", headers: managerAuth() });
    expect(list.statusCode).toBe(200);
    const hit = (list.json().data as Array<{ pre_send_body?: string; body: string }>).find((row) => row.body === "正常外发内容");
    expect(hit?.pre_send_body).toBe("正常外发内容");
  });
});

describe("archive group events: only real changes", () => {
  const gid = "120363@g.us";

  async function upsert(token: string, body: Record<string, unknown>) {
    return app.inject({
      method: "POST",
      url: "/archive/groups",
      headers: { authorization: `Bearer ${token}` },
      payload: { group_id: gid, platform: "whatsapp", ...body }
    });
  }

  it("does not log title_changed when another agent re-syncs the same title", async () => {
    const a = await upsert(adminToken, { event: "created", title: "导出测试", member_count: 2 });
    expect(a.statusCode).toBe(201);
    const b = await upsert(managerToken, { event: "updated", title: "导出测试", member_count: 2 });
    expect(b.statusCode).toBe(200);
    expect(b.json().data.event).toBe("noop");

    const events = await prisma.archivedGroupEvent.findMany({ orderBy: { occurredAt: "asc" } });
    expect(events.map((e) => e.event)).toEqual(["created"]);
    const g = await prisma.archivedGroup.findFirst();
    const admin = await prisma.user.findFirst({ where: { username: "admin" } });
    expect(g?.operatorUserId).toBe(admin?.id);
  });

  it("rejects weak phone-like titles and does not steal operator", async () => {
    await upsert(adminToken, { event: "created", title: "导出测试", member_count: 2 });
    const noise = await upsert(managerToken, {
      event: "updated",
      title: "+86 ***0943",
      member_count: 2
    });
    expect(noise.json().data.event).toBe("noop");

    const events = await prisma.archivedGroupEvent.findMany();
    expect(events).toHaveLength(1);
    expect(events[0]!.event).toBe("created");

    const list = await app.inject({ method: "GET", url: "/archive/groups", headers: managerAuth() });
    expect(list.json().data[0].title).toBe("导出测试");
    expect(list.json().data[0].operator_name).toBe("admin");
  });

  it("logs a single title_changed when title actually changes", async () => {
    await upsert(adminToken, { event: "created", title: "导出测试", member_count: 2 });
    const ren = await upsert(managerToken, { event: "updated", title: "测试群聊导出", member_count: 2 });
    expect(ren.json().data.event).toBe("title_changed");
    const again = await upsert(adminToken, { event: "updated", title: "测试群聊导出", member_count: 2 });
    expect(again.json().data.event).toBe("noop");

    const events = await prisma.archivedGroupEvent.findMany({ orderBy: { occurredAt: "asc" } });
    expect(events.map((e) => e.event)).toEqual(["created", "title_changed"]);
    const manager = await prisma.user.findFirst({ where: { username: "manager" } });
    const admin = await prisma.user.findFirst({ where: { username: "admin" } });
    expect(events[1]!.operatorUserId).toBe(manager?.id);
    // 档案客服固定为创建人，不被后续上报抢写
    const g = await prisma.archivedGroup.findFirst();
    expect(g?.operatorUserId).toBe(admin?.id);
  });

  it("prefers member roster over stale size and rejects participant-join titles", async () => {
    await upsert(adminToken, {
      event: "created",
      title: "测试001",
      member_count: 4,
      members: [
        { account: "1@c.us", display_name: "a" },
        { account: "2@c.us", display_name: "b" },
        { account: "3@c.us", display_name: "c" },
        { account: "4@c.us", display_name: "d" }
      ]
    });
    const kick = await upsert(adminToken, {
      event: "updated",
      title: "测试001",
      member_count: 4,
      members: [
        { account: "1@c.us", display_name: "a" },
        { account: "2@c.us", display_name: "b" }
      ]
    });
    expect(kick.json().data.event).toBe("member_count_changed");
    const g = await prisma.archivedGroup.findFirst();
    expect(g?.memberCount).toBe(2);

    const noise = await upsert(managerToken, {
      event: "updated",
      title: "LDiud、jxz",
      member_count: 2,
      members: [
        { account: "1@c.us", display_name: "a" },
        { account: "2@c.us", display_name: "b" }
      ]
    });
    expect(noise.json().data.event).toBe("noop");
    const list = await app.inject({ method: "GET", url: "/archive/groups", headers: managerAuth() });
    expect(list.json().data[0].title).toBe("测试001");
    expect(list.json().data[0].operator_name).toBe("admin");
  });
});
