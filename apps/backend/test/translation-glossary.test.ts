import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 61).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 62).toString("base64");
process.env.HX_JWT_SECRET = "glossary-test-secret-glossary-test-secret";
process.env.DATABASE_URL = "file:./test-glossary.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let adminToken = "";
let managerToken = "";
let agentToken = "";
const PW = "Secret123!pass";

beforeAll(async () => {
  resetSqliteDatabase("test-glossary.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const { hashPassword } = await import("../src/auth/password.js");
  const t = await prisma.tenant.create({ data: { name: "GlossaryTenant" } });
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
  await prisma.translationGlossaryTerm.deleteMany();
  await prisma.auditLog.deleteMany();
});

afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

const adminAuth = () => ({ authorization: `Bearer ${adminToken}` });
const managerAuth = () => ({ authorization: `Bearer ${managerToken}` });
const agentAuth = () => ({ authorization: `Bearer ${agentToken}` });

describe("MVP5.6 Glossary CRUD", () => {
  it("1. Admin 可以创建 glossary term", async () => {
    const r = await app.inject({
      method: "POST", url: "/translation/glossary",
      headers: adminAuth(),
      payload: { source_term: "HX Platform", target_term: "HX平台", source_lang: "en", target_lang: "zh-cn", category: "brand", priority: 10 }
    });
    expect(r.statusCode).toBe(201);
    const body = r.json();
    expect(body.ok).toBe(true);
    expect(body.data.id).toBeTruthy();
    expect(body.data.category).toBe("brand");
    // 验证：API 不返回明文词条
    expect(body.data.source_term).toBeUndefined();
    expect(body.data.target_term).toBeUndefined();
  });

  it("2. Manager 只读 (GET 200, POST 403)", async () => {
    const getR = await app.inject({ method: "GET", url: "/translation/glossary", headers: managerAuth() });
    expect(getR.statusCode).toBe(200);
    const postR = await app.inject({
      method: "POST", url: "/translation/glossary",
      headers: managerAuth(),
      payload: { source_term: "test", target_term: "测试", source_lang: "en", target_lang: "zh-cn" }
    });
    expect(postR.statusCode).toBe(403);
  });

  it("3. Agent 不可访问 (GET 403)", async () => {
    const r = await app.inject({ method: "GET", url: "/translation/glossary", headers: agentAuth() });
    expect(r.statusCode).toBe(403);
  });

  it("4. glossary term 加密存储 (DB 无明文)", async () => {
    await app.inject({
      method: "POST", url: "/translation/glossary",
      headers: adminAuth(),
      payload: { source_term: "ENCRYPTED_TEST_TERM", target_term: "已加密测试词", source_lang: "en", target_lang: "zh-cn" }
    });
    const dbRows = await prisma.translationGlossaryTerm.findMany({ where: { sourceLang: "en" } });
    expect(dbRows.length).toBeGreaterThan(0);
    for (const row of dbRows) {
      expect(row.sourceTermEncrypted).not.toContain("ENCRYPTED_TEST_TERM");
      expect(row.targetTermEncrypted).not.toContain("已加密测试词");
    }
  });

  it("5. API 不返回明文词条", async () => {
    await app.inject({
      method: "POST", url: "/translation/glossary",
      headers: adminAuth(),
      payload: { source_term: "SecretTerm", target_term: "秘密词", source_lang: "en", target_lang: "zh-cn" }
    });
    const r = await app.inject({ method: "GET", url: "/translation/glossary", headers: adminAuth() });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    const bodyStr = JSON.stringify(body);
    expect(bodyStr).not.toContain("SecretTerm");
    expect(bodyStr).not.toContain("秘密词");
  });

  it("6. audit action 写入成功", async () => {
    await app.inject({
      method: "POST", url: "/translation/glossary",
      headers: adminAuth(),
      payload: { source_term: "AuditTerm", target_term: "审计词", source_lang: "en", target_lang: "zh-cn" }
    });
    const auditRows = await prisma.auditLog.findMany({ where: { actionType: "TRANSLATION_GLOSSARY_CREATED" } });
    expect(auditRows.length).toBeGreaterThan(0);
  });

  it("7. Admin 可以 PATCH 更新 (禁用)", async () => {
    const cr = await app.inject({
      method: "POST", url: "/translation/glossary",
      headers: adminAuth(),
      payload: { source_term: "PatchTerm", target_term: "补丁词", source_lang: "en", target_lang: "zh-cn" }
    });
    const id = cr.json().data.id;
    const pr = await app.inject({
      method: "PATCH", url: `/translation/glossary/${id}`,
      headers: adminAuth(), payload: { enabled: false }
    });
    expect(pr.statusCode).toBe(200);
    expect(pr.json().data.enabled).toBe(false);
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_GLOSSARY_DISABLED" } });
    expect(audit).not.toBeNull();
  });

  it("7b. PATCH 可重新启用；DELETE 物理删除", async () => {
    const cr = await app.inject({
      method: "POST", url: "/translation/glossary",
      headers: adminAuth(),
      payload: { source_term: "ToggleTerm", target_term: "启停词", source_lang: "en", target_lang: "zh-cn" }
    });
    const id = cr.json().data.id as string;
    await app.inject({
      method: "PATCH", url: `/translation/glossary/${id}`,
      headers: adminAuth(), payload: { enabled: false }
    });
    const enabled = await app.inject({
      method: "PATCH", url: `/translation/glossary/${id}`,
      headers: adminAuth(), payload: { enabled: true }
    });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json().data.enabled).toBe(true);

    const del = await app.inject({
      method: "DELETE", url: `/translation/glossary/${id}`,
      headers: adminAuth()
    });
    expect(del.statusCode).toBe(200);
    expect(del.json().data.deleted).toBe(true);
    expect(await prisma.translationGlossaryTerm.findFirst({ where: { id } })).toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { actionType: "TRANSLATION_GLOSSARY_DELETED" } });
    expect(audit).not.toBeNull();
  });

  it("8. /rules 端点返回解密后词条（供 desktop）", async () => {
    await app.inject({
      method: "POST", url: "/translation/glossary",
      headers: adminAuth(),
      payload: { source_term: "RuleTerm", target_term: "规则词", source_lang: "en", target_lang: "zh-cn" }
    });
    const r = await app.inject({ method: "GET", url: "/translation/glossary/rules", headers: adminAuth() });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.ok).toBe(true);
    const found = body.data.find((d: { source_term: string }) => d.source_term === "RuleTerm");
    expect(found).toBeTruthy();
    expect(found.target_term).toBe("规则词");
  });
});
