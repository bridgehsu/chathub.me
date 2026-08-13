import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 67).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 68).toString("base64");
process.env.HX_JWT_SECRET = "quality-test-secret-quality-test-secret";
process.env.DATABASE_URL = "file:./test-quality.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let adminToken = "";
let managerToken = "";
let agentToken = "";
const PW = "Secret123!pass";

beforeAll(async () => {
  resetSqliteDatabase("test-quality.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const { hashPassword } = await import("../src/auth/password.js");
  const t = await prisma.tenant.create({ data: { name: "QualityTenant" } });
  await seedPermissions(prisma);
  await prisma.user.create({ data: { tenantId: t.id, username: "admin", role: "Admin", status: "active", passwordHash: await hashPassword(PW) } });
  await prisma.user.create({ data: { tenantId: t.id, username: "manager", role: "Manager", status: "active", passwordHash: await hashPassword(PW) } });
  await prisma.user.create({ data: { tenantId: t.id, username: "agent", role: "Agent", status: "active", passwordHash: await hashPassword(PW) } });
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  adminToken = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "admin", password: PW } })).json().data.access;
  managerToken = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "manager", password: PW } })).json().data.access;
  agentToken = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "agent", password: PW } })).json().data.access;
});

beforeEach(async () => {
  await prisma.translationQualityEvent.deleteMany();
  await prisma.auditLog.deleteMany();
});

afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

const adminAuth = () => ({ authorization: `Bearer ${adminToken}` });
const managerAuth = () => ({ authorization: `Bearer ${managerToken}` });
const agentAuth = () => ({ authorization: `Bearer ${agentToken}` });

const goodEvent = {
  provider: "google",
  direction: "inbound",
  source_lang: "en",
  target_lang: "zh-cn",
  message_fingerprint_hash: "abcdef1234567890abcdef",
  score: 95,
  quality_flags: [],
  blocked_term_ids: [],
  protected_term_missing_ids: [],
  no_chat_text_logged: true as const
};

describe("MVP5.6 Quality Events API", () => {
  it("1. quality event metadata-only (无 text 字段)", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/quality-events",
      headers: adminAuth(), payload: goodEvent
    });
    expect(r.statusCode).toBe(201);
    const body = r.json();
    expect(body.ok).toBe(true);
    expect(body.data.no_chat_text_logged).toBe(true);
    expect(body.data.translated_text).toBeUndefined();
    expect(body.data.original_text).toBeUndefined();
  });

  it("2. 禁止在 body 传 raw_text / original_text 等字段", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/quality-events",
      headers: agentAuth(),
      payload: { ...goodEvent, raw_text: "hello world" }
    });
    expect(r.statusCode).toBe(400);
  });

  it("3. Agent 可以 POST quality-events", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/quality-events",
      headers: agentAuth(), payload: goodEvent
    });
    expect(r.statusCode).toBe(201);
  });

  it("4. GET quality-stats 需要 TRANSLATION_QUALITY_READ (Agent 403)", async () => {
    expect((await app.inject({ method: "GET", url: "/translation/quality-stats", headers: agentAuth() })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/translation/quality-stats", headers: adminAuth() })).statusCode).toBe(200);
  });

  it("5. quality stats 返回统计数字", async () => {
    await app.inject({ method: "POST", url: "/translation/quality-events", headers: adminAuth(), payload: goodEvent });
    await app.inject({
      method: "POST", url: "/translation/quality-events", headers: adminAuth(),
      payload: { ...goodEvent, score: 40, quality_flags: ["BLOCKED_TERM_DETECTED"] }
    });
    const r = await app.inject({ method: "GET", url: "/translation/quality-stats", headers: adminAuth() });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.data.total_events).toBe(2);
    expect(body.data.low_quality_count).toBe(1);
    expect(body.data.blocked_term_hits).toBe(1);
    expect(body.data.today_counts.total).toBeGreaterThanOrEqual(2);
    expect(body.data.today_counts.blocked_term_hits).toBeGreaterThanOrEqual(1);
    expect(body.data.no_chat_text_logged).toBe(true);
  });

  it("5b. 接受 Telegram 指纹格式 tg_msg_/tg_conv_hash_", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/translation/quality-events",
      headers: agentAuth(),
      payload: {
        ...goodEvent,
        message_fingerprint_hash: "tg_msg_hash_a1b2c3d4",
        conversation_fingerprint_hash: "tg_conv_hash_deadbeef",
        score: 40,
        quality_flags: ["BLOCKED_TERM_DETECTED"]
      }
    });
    expect(r.statusCode).toBe(201);
  });

  it("5c. 接受旧版 tg_msg_ 指纹（无 hash 子串）", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/translation/quality-events",
      headers: agentAuth(),
      payload: {
        ...goodEvent,
        message_fingerprint_hash: "tg_msg_a1b2c3d4",
        conversation_fingerprint_hash: "tg_conv_deadbeef",
        score: 40,
        quality_flags: ["BLOCKED_TERM_DETECTED"]
      }
    });
    expect(r.statusCode).toBe(201);
  });

  it("6. blocked term detection 触发低质量 audit", async () => {
    await app.inject({
      method: "POST", url: "/translation/quality-events",
      headers: agentAuth(),
      payload: { ...goodEvent, score: 40, quality_flags: ["BLOCKED_TERM_DETECTED"], blocked_term_ids: ["hash123"] }
    });
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_BLOCKED_TERM_DETECTED" } });
    expect(audit).not.toBeNull();
  });

  it("7. Manager 可以访问 quality-stats", async () => {
    const r = await app.inject({ method: "GET", url: "/translation/quality-stats", headers: managerAuth() });
    expect(r.statusCode).toBe(200);
  });

  it("8. quality-stats 返回不含敏感文本", async () => {
    const r = await app.inject({ method: "GET", url: "/translation/quality-stats", headers: adminAuth() });
    const bodyStr = JSON.stringify(r.json());
    expect(bodyStr).not.toContain("raw_text");
    expect(bodyStr).not.toContain("original_text");
    expect(bodyStr).not.toContain("translated_text");
  });
});
