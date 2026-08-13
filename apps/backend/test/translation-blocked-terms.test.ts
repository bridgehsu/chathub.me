import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 65).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 66).toString("base64");
process.env.HX_JWT_SECRET = "blocked-test-secret-blocked-test-secret";
process.env.DATABASE_URL = "file:./test-blocked.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let adminToken = "";
let managerToken = "";
let agentToken = "";
const PW = "Secret123!pass";

beforeAll(async () => {
  resetSqliteDatabase("test-blocked.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const { hashPassword } = await import("../src/auth/password.js");
  const t = await prisma.tenant.create({ data: { name: "BlockedTenant" } });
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
  await prisma.translationBlockedTerm.deleteMany();
  await prisma.auditLog.deleteMany();
});

afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

const adminAuth = () => ({ authorization: `Bearer ${adminToken}` });
const managerAuth = () => ({ authorization: `Bearer ${managerToken}` });
const agentAuth = () => ({ authorization: `Bearer ${agentToken}` });

describe("MVP5.6 Blocked Terms CRUD", () => {
  it("1. Admin 可以创建 blocked term", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/blocked-terms",
      headers: adminAuth(),
      payload: { term: "scam", match_type: "exact", severity: "high" }
    });
    expect(r.statusCode).toBe(201);
    expect(r.json().ok).toBe(true);
    expect(r.json().data.severity).toBe("high");
    expect(r.json().data.term).toBe("scam");
  });

  it("2. blocked term 加密存储", async () => {
    await app.inject({
      method: "POST", url: "/translation/blocked-terms",
      headers: adminAuth(),
      payload: { term: "BLOCKED_SECRET_WORD", match_type: "exact", severity: "medium" }
    });
    const rows = await prisma.translationBlockedTerm.findMany();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.termEncrypted).not.toContain("BLOCKED_SECRET_WORD");
    }
  });

  it("3. regex 超长 (>256) 拒绝", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/blocked-terms",
      headers: adminAuth(),
      payload: { term: "x".repeat(257), match_type: "regex", severity: "low" }
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().reason_code).toBe("REGEX_TOO_LONG");
  });

  it("4. 无效 regex 拒绝 (不崩溃)", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/blocked-terms",
      headers: adminAuth(),
      payload: { term: "[invalid", match_type: "regex", severity: "low" }
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().reason_code).toBe("REGEX_INVALID");
  });

  it("5. 管理列表返回词文；库内仍加密", async () => {
    await app.inject({
      method: "POST", url: "/translation/blocked-terms",
      headers: adminAuth(),
      payload: { term: "BlockedSecretWord", match_type: "exact", severity: "medium" }
    });
    const r = await app.inject({ method: "GET", url: "/translation/blocked-terms", headers: adminAuth() });
    expect(r.statusCode).toBe(200);
    const rows = r.json().data as Array<{ term?: string }>;
    expect(rows.some((row) => row.term === "BlockedSecretWord")).toBe(true);
    const db = await prisma.translationBlockedTerm.findMany();
    for (const row of db) {
      expect(row.termEncrypted).not.toContain("BlockedSecretWord");
    }
  });

  it("6. Manager 只读", async () => {
    expect((await app.inject({ method: "GET", url: "/translation/blocked-terms", headers: managerAuth() })).statusCode).toBe(200);
    expect((await app.inject({
      method: "POST", url: "/translation/blocked-terms",
      headers: managerAuth(),
      payload: { term: "blocked", match_type: "exact" }
    })).statusCode).toBe(403);
  });

  it("7. Agent 不可访问", async () => {
    expect((await app.inject({ method: "GET", url: "/translation/blocked-terms", headers: agentAuth() })).statusCode).toBe(403);
  });

  it("8. audit 写入成功", async () => {
    await app.inject({
      method: "POST", url: "/translation/blocked-terms",
      headers: adminAuth(),
      payload: { term: "auditword", match_type: "exact", severity: "low" }
    });
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_BLOCKED_TERM_CREATED" } });
    expect(audit).not.toBeNull();
  });

  it("9. PATCH 可启停；DELETE 物理删除", async () => {
    const created = await app.inject({
      method: "POST", url: "/translation/blocked-terms",
      headers: adminAuth(),
      payload: { term: "todelete", match_type: "exact", severity: "medium" }
    });
    const id = created.json().data.id as string;
    const disabled = await app.inject({
      method: "PATCH", url: `/translation/blocked-terms/${id}`,
      headers: adminAuth(),
      payload: { enabled: false }
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json().data.enabled).toBe(false);
    const del = await app.inject({ method: "DELETE", url: `/translation/blocked-terms/${id}`, headers: adminAuth() });
    expect(del.statusCode).toBe(200);
    expect(del.json().data.deleted).toBe(true);
    expect(await prisma.translationBlockedTerm.findFirst({ where: { id } })).toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_BLOCKED_TERM_DELETED" } });
    expect(audit).not.toBeNull();
  });
});
