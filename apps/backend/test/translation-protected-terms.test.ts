import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 63).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 64).toString("base64");
process.env.HX_JWT_SECRET = "protected-test-secret-protected-test-secret";
process.env.DATABASE_URL = "file:./test-protected.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let adminToken = "";
let managerToken = "";
let agentToken = "";
const PW = "Secret123!pass";

beforeAll(async () => {
  resetSqliteDatabase("test-protected.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const { hashPassword } = await import("../src/auth/password.js");
  const t = await prisma.tenant.create({ data: { name: "ProtectedTenant" } });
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
  await prisma.translationProtectedTerm.deleteMany();
  await prisma.auditLog.deleteMany();
});

afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

const adminAuth = () => ({ authorization: `Bearer ${adminToken}` });
const managerAuth = () => ({ authorization: `Bearer ${managerToken}` });
const agentAuth = () => ({ authorization: `Bearer ${agentToken}` });

describe("MVP5.6 Protected Terms CRUD", () => {
  it("1. 禁止创建匹配手机号的 protected term", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/protected-terms",
      headers: adminAuth(),
      payload: { term: "+8613900139000", match_type: "exact", category: "brand" }
    });
    expect(r.statusCode).toBe(400);
    const body = r.json();
    expect(body.error).toBe("sensitive_term_rejected");
    expect(body.reason_code).toBe("SENSITIVE_VALUE_CANNOT_BE_PROTECTED_TERM");
  });

  it("2. 禁止创建匹配邮箱的 protected term", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/protected-terms",
      headers: adminAuth(),
      payload: { term: "test@example.com", match_type: "exact", category: "brand" }
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().reason_code).toBe("SENSITIVE_VALUE_CANNOT_BE_PROTECTED_TERM");
  });

  it("3. Admin 可以创建合法 protected term", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/protected-terms",
      headers: adminAuth(),
      payload: { term: "HX品牌", match_type: "exact", category: "brand" }
    });
    expect(r.statusCode).toBe(201);
    expect(r.json().ok).toBe(true);
    expect(r.json().data.category).toBe("brand");
    expect(r.json().data.term).toBe("HX品牌");
  });

  it("4. protected term 加密存储", async () => {
    await app.inject({
      method: "POST", url: "/translation/protected-terms",
      headers: adminAuth(),
      payload: { term: "BRAND_XYZ_SECRET", match_type: "exact", category: "brand" }
    });
    const rows = await prisma.translationProtectedTerm.findMany();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.termEncrypted).not.toContain("BRAND_XYZ_SECRET");
    }
  });

  it("5. 非法 regex 拒绝创建（不崩溃）", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/protected-terms",
      headers: adminAuth(),
      payload: { term: "((((invalid[", match_type: "regex", category: "brand" }
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().reason_code).toBe("REGEX_INVALID");
  });

  it("6. 管理列表返回词文；库内仍加密", async () => {
    await app.inject({
      method: "POST", url: "/translation/protected-terms",
      headers: adminAuth(),
      payload: { term: "BrandSecretValue", match_type: "exact", category: "brand" }
    });
    const r = await app.inject({ method: "GET", url: "/translation/protected-terms", headers: adminAuth() });
    expect(r.statusCode).toBe(200);
    const rows = r.json().data as Array<{ term?: string }>;
    expect(rows.some((row) => row.term === "BrandSecretValue")).toBe(true);
    const db = await prisma.translationProtectedTerm.findMany();
    for (const row of db) {
      expect(row.termEncrypted).not.toContain("BrandSecretValue");
    }
  });

  it("7. Manager 只读 (GET 200, POST 403)", async () => {
    expect((await app.inject({ method: "GET", url: "/translation/protected-terms", headers: managerAuth() })).statusCode).toBe(200);
    expect((await app.inject({
      method: "POST", url: "/translation/protected-terms",
      headers: managerAuth(),
      payload: { term: "BrandX", match_type: "exact" }
    })).statusCode).toBe(403);
  });

  it("8. Agent 不可访问", async () => {
    expect((await app.inject({ method: "GET", url: "/translation/protected-terms", headers: agentAuth() })).statusCode).toBe(403);
  });

  it("9. regex 超长 (>256) 拒绝", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/protected-terms",
      headers: adminAuth(),
      payload: { term: "a".repeat(257), match_type: "regex", category: "brand" }
    });
    expect(r.statusCode).toBe(400);
  });

  it("10. PATCH 可改分类/启停；DELETE 物理删除", async () => {
    const created = await app.inject({
      method: "POST", url: "/translation/protected-terms",
      headers: adminAuth(),
      payload: { term: "HX-Keep", match_type: "exact", category: "brand" }
    });
    const id = created.json().data.id as string;

    const patched = await app.inject({
      method: "PATCH", url: `/translation/protected-terms/${id}`,
      headers: adminAuth(),
      payload: { category: "product", enabled: false }
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().data.category).toBe("product");
    expect(patched.json().data.enabled).toBe(false);
    expect(patched.json().data.term).toBe("HX-Keep");

    const rejectTermPatch = await app.inject({
      method: "PATCH", url: `/translation/protected-terms/${id}`,
      headers: adminAuth(),
      payload: { term: "changed" }
    });
    expect(rejectTermPatch.statusCode).toBe(400);

    const del = await app.inject({
      method: "DELETE", url: `/translation/protected-terms/${id}`,
      headers: adminAuth()
    });
    expect(del.statusCode).toBe(200);
    expect(del.json().data.deleted).toBe(true);
    expect(await prisma.translationProtectedTerm.findFirst({ where: { id } })).toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_PROTECTED_TERM_DELETED" } });
    expect(audit).not.toBeNull();
  });
});
