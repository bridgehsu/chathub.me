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
  const { loadConfig } = await import("../src/common/config.js");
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

  it("heals rows whose bodyEnc cannot decrypt when the same fingerprint is re-ingested", async () => {
    const { createCipheriv, randomBytes } = await import("node:crypto");
    const create = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [
          {
            env_id: "env-1",
            platform: "telegram",
            chat_type: "direct",
            conversation_id: "tg:10001",
            direction: "out",
            type: "text",
            self_account: "tg:1",
            self_name: "Agent",
            peer_account: "tg:10001",
            peer_name: "OldNick",
            body: "旧正文",
            fingerprint: "tg:heal:1",
            sent_at: "2026-08-04T02:00:00.000Z"
          }
        ]
      }
    });
    expect(create.statusCode).toBe(201);
    const row = await prisma.archivedMessage.findFirst({ where: { fingerprint: "tg:heal:1" } });
    expect(row).toBeTruthy();

    // Simulate ciphertext from a different master key (undecryptable with current env)
    const wrongKey = Buffer.alloc(32, 9);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", wrongKey, iv);
    const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify("密文占位"), "utf8")), cipher.final()]);
    const tag = cipher.getAuthTag();
    const broken = JSON.stringify({
      v: 1,
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ct: ct.toString("base64")
    });
    await prisma.archivedMessage.update({
      where: { id: row!.id },
      data: { bodyEnc: broken, peerNameEnc: broken }
    });

    const before = await app.inject({ method: "GET", url: "/archive/messages", headers: managerAuth() });
    const brokenHit = (before.json().data as Array<{ fingerprint: string; body: string | null; peer_name: string | null }>).find(
      (m) => m.fingerprint === "tg:heal:1"
    );
    expect(brokenHit?.body).toBeNull();
    expect(brokenHit?.peer_name).toBeNull();

    const heal = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [
          {
            env_id: "env-1",
            platform: "telegram",
            chat_type: "direct",
            conversation_id: "tg:10001",
            direction: "out",
            type: "text",
            self_account: "tg:1",
            self_name: "Agent",
            peer_account: "tg:10001",
            peer_name: "新昵称",
            body: "修复后正文",
            fingerprint: "tg:heal:1",
            sent_at: "2026-08-04T02:00:00.000Z"
          }
        ]
      }
    });
    expect(heal.statusCode).toBe(201);

    const after = await app.inject({ method: "GET", url: "/archive/messages", headers: managerAuth() });
    const fixed = (after.json().data as Array<{ fingerprint: string; body: string | null; peer_name: string | null }>).find(
      (m) => m.fingerprint === "tg:heal:1"
    );
    expect(fixed?.body).toBe("修复后正文");
    expect(fixed?.peer_name).toBe("新昵称");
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

describe("MVP7 archive media pending + soft-dedupe by type", () => {
  it("upgrades __pending_disk__ body to media URL on same fingerprint", async () => {
    const sentAt = "2026-08-04T07:26:00.000Z";
    const create = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [
          {
            env_id: "env-1",
            platform: "telegram",
            chat_type: "direct",
            conversation_id: "tg:1001",
            direction: "out",
            type: "file",
            peer_account: "tg:1001",
            body: "__pending_disk__\nHX_TRANSLATOR.pdf",
            fingerprint: "tg:pending-file-1",
            sent_at: sentAt
          }
        ]
      }
    });
    expect(create.statusCode).toBe(201);

    const upgrade = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [
          {
            env_id: "env-1",
            platform: "telegram",
            chat_type: "direct",
            conversation_id: "tg:1001",
            direction: "out",
            type: "file",
            peer_account: "tg:1001",
            body: "https://minio.example/hx/HX_TRANSLATOR.pdf",
            fingerprint: "tg:pending-file-1",
            sent_at: sentAt
          }
        ]
      }
    });
    expect(upgrade.statusCode).toBe(201);
    expect(upgrade.json().data.existed).toBe(1);

    const rows = await prisma.archivedMessage.findMany({ where: { fingerprint: "tg:pending-file-1" } });
    expect(rows).toHaveLength(1);
    const { decryptJson } = await import("../src/common/utils/encryption.js");
    expect(decryptJson(rows[0]!.bodyEnc!)).toBe("https://minio.example/hx/HX_TRANSLATOR.pdf");
  });

  it("keeps same-second text and file as two rows", async () => {
    const sentAt = "2026-08-04T07:26:48.000Z";
    const base = {
      env_id: "env-1",
      platform: "telegram",
      chat_type: "direct",
      conversation_id: "tg:1002",
      direction: "out" as const,
      peer_account: "tg:1002",
      sent_at: sentAt
    };
    const text = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [{ ...base, type: "text", body: "看这个", fingerprint: "tg:same-sec-text" }]
      }
    });
    expect(text.statusCode).toBe(201);
    const file = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [{ ...base, type: "file", body: "__pending_disk__\nHX.pdf", fingerprint: "tg:same-sec-file" }]
      }
    });
    expect(file.statusCode).toBe(201);
    expect(file.json().data.created).toBe(1);

    const { hashForLookup } = await import("../src/common/utils/encryption.js");
    const rows = await prisma.archivedMessage.findMany({
      where: { conversationRef: hashForLookup("tg:1002") },
      orderBy: { fingerprint: "asc" }
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.type).sort()).toEqual(["file", "text"]);
  });

  it("merges TG same-second image then video into one row", async () => {
    const sentAt = "2026-08-04T09:14:00.000Z";
    const base = {
      env_id: "env-1",
      platform: "telegram",
      chat_type: "direct",
      conversation_id: "tg:1003",
      direction: "out" as const,
      peer_account: "tg:1003",
      sent_at: sentAt
    };
    const image = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [{ ...base, type: "image", body: "__pending_disk__", fingerprint: "tg:fp_deadbeef" }]
      }
    });
    expect(image.statusCode).toBe(201);
    expect(image.json().data.created).toBe(1);

    const video = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [{
          ...base,
          type: "video",
          body: "https://minio.example/hx/clip.mp4",
          fingerprint: "tg:real-video-mid"
        }]
      }
    });
    expect(video.statusCode).toBe(201);
    expect(video.json().data.existed).toBe(1);
    expect(video.json().data.created).toBe(0);

    const { hashForLookup, decryptJson } = await import("../src/common/utils/encryption.js");
    const rows = await prisma.archivedMessage.findMany({
      where: { conversationRef: hashForLookup("tg:1003") }
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.type).toBe("video");
    expect(decryptJson(rows[0]!.bodyEnc!)).toBe("https://minio.example/hx/clip.mp4");
  });

  it("never replaces an older PDF pending row with a same-second TXT URL", async () => {
    const sentAt = "2026-08-04T09:30:00.000Z";
    const base = {
      env_id: "env-1",
      platform: "telegram",
      chat_type: "direct",
      conversation_id: "tg:1004",
      direction: "out" as const,
      peer_account: "tg:1004"
    };
    const soft = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [{
          ...base,
          type: "file",
          body: "__pending_disk__\nHX_PROJECT.pdf",
          fingerprint: "tg:file:pdf-capture",
          sent_at: sentAt
        }]
      }
    });
    expect(soft.statusCode).toBe(201);

    const txt = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [{
          ...base,
          type: "file",
          body: "https://minio.example/hx/123.txt",
          fingerprint: "tg:file:txt-capture",
          sent_at: sentAt
        }]
      }
    });
    expect(txt.statusCode).toBe(201);
    expect(txt.json().data.created).toBe(1);

    const { hashForLookup, decryptJson } = await import("../src/common/utils/encryption.js");
    const rows = await prisma.archivedMessage.findMany({
      where: { conversationRef: hashForLookup("tg:1004") }
    });
    expect(rows).toHaveLength(2);
    const bodies = rows.map((row) => decryptJson(row.bodyEnc!));
    expect(bodies).toContain("__pending_disk__\nHX_PROJECT.pdf");
    expect(bodies).toContain("https://minio.example/hx/123.txt");
  });

  it("absorbs later pending disk into same-file URL row instead of a second bubble", async () => {
    const sentAt = "2026-08-04T09:40:00.000Z";
    const base = {
      env_id: "env-1",
      platform: "telegram",
      chat_type: "direct",
      conversation_id: "tg:1005",
      direction: "out" as const,
      peer_account: "tg:1005",
      type: "file"
    };
    const urlRes = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [{
          ...base,
          body: "https://minio.example/hx/2674ff73-539d-4b60-91b4-3ebd30d37937-123.txt",
          fingerprint: "tg:file:txt-capture-ok",
          sent_at: sentAt
        }]
      }
    });
    expect(urlRes.statusCode).toBe(201);
    expect(urlRes.json().data.created).toBe(1);

    const pendingRes = await app.inject({
      method: "POST",
      url: "/archive/messages",
      headers: adminAuth(),
      payload: {
        items: [{
          ...base,
          body: "__pending_disk__\n123.txt",
          fingerprint: "tg:bubble-mid-999",
          sent_at: "2026-08-04T09:40:01.000Z"
        }]
      }
    });
    expect(pendingRes.statusCode).toBe(201);
    expect(pendingRes.json().data.created).toBe(0);
    expect(pendingRes.json().data.existed).toBe(1);

    const { hashForLookup, decryptJson } = await import("../src/common/utils/encryption.js");
    const rows = await prisma.archivedMessage.findMany({
      where: { conversationRef: hashForLookup("tg:1005") }
    });
    expect(rows).toHaveLength(1);
    expect(decryptJson(rows[0]!.bodyEnc!)).toBe(
      "https://minio.example/hx/2674ff73-539d-4b60-91b4-3ebd30d37937-123.txt"
    );
  });
});
