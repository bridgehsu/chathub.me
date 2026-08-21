import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 21).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 23).toString("base64");
process.env.HX_JWT_SECRET = "rbac-test-secret-rbac-test-secret-123456";
process.env.DATABASE_URL = "file:./test-rbac.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
const PW = "Secret123!pass";
const tok: Record<string, string> = {};

async function mkUser(username: string, role: string, status = "active") {
  const { hashPassword } = await import("../src/auth/password.js");
  return prisma.user.create({ data: { tenantId, username, role, status, passwordHash: await hashPassword(PW) } });
}
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data?.access as string;

beforeAll(async () => {
  resetSqliteDatabase("test-rbac.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const t = await prisma.tenant.create({ data: { name: "T" } });
  tenantId = t.id;
  await seedPermissions(prisma);
  await mkUser("admin", "Admin");
  await mkUser("admin2", "Admin");
  await mkUser("manager", "Manager");
  await mkUser("agent", "Agent");
  await mkUser("agent2", "Agent");
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  for (const n of ["admin", "manager", "agent", "agent2"]) tok[n] = await login(n);
});
afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

const auth = (t: string) => ({ authorization: `Bearer ${t}` });

describe("RBAC + users", () => {
  it("1. Admin GET /users -> all in tenant", async () => {
    const r = await app.inject({ method: "GET", url: "/users", headers: auth(tok.admin) });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.length).toBeGreaterThanOrEqual(5);
    expect(r.body).not.toContain("password_hash");
    expect(r.body).not.toContain("email_encrypted");
  });
  it("2/3. Admin POST /users creates Agent; no password_hash in response", async () => {
    const r = await app.inject({ method: "POST", url: "/users", headers: auth(tok.admin), payload: { username: "newbie", nickname: "新账号", password: "Secret123!", role: "Agent", email: "n@x.com" } });
    expect(r.statusCode).toBe(201);
    expect(r.json().data.role).toBe("Agent");
    expect(r.json().data.allowed_send_languages).toEqual(["en"]);
    expect(r.body).not.toContain("password_hash");
    expect(r.body).not.toContain("email_encrypted");
    // password_hash actually stored
    const dbu = await prisma.user.findFirst({ where: { username: "newbie" } });
    expect(dbu?.passwordHash?.startsWith("$2")).toBe(true);
    expect(dbu?.emailEncrypted).toBeTruthy();
    expect(dbu?.emailEncrypted).not.toContain("n@x.com");
  });
  it("4. Admin PATCH role/status", async () => {
    const u = await prisma.user.findFirst({ where: { username: "newbie" } });
    const r = await app.inject({ method: "PATCH", url: `/users/${u!.id}`, headers: auth(tok.admin), payload: { role: "Manager" } });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.role).toBe("Manager");
  });
  it("5. Admin disable user", async () => {
    const u = await prisma.user.findFirst({ where: { username: "newbie" } });
    const r = await app.inject({ method: "POST", url: `/users/${u!.id}/disable`, headers: auth(tok.admin) });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.status).toBe("disabled");
  });
  it("5b. Admin enable disabled user", async () => {
    const u = await prisma.user.findFirst({ where: { username: "newbie" } });
    expect(u?.status).toBe("disabled");
    const r = await app.inject({ method: "POST", url: `/users/${u!.id}/enable`, headers: auth(tok.admin) });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.status).toBe("active");
  });
  it("6. Manager cannot create Admin (no USERS_CREATE) -> 403", async () => {
    const r = await app.inject({ method: "POST", url: "/users", headers: auth(tok.manager), payload: { username: "x", password: "Secret123!", role: "Admin" } });
    expect(r.statusCode).toBe(403);
  });
  it("7. Manager cannot modify Admin -> 403", async () => {
    const adminU = await prisma.user.findFirst({ where: { username: "admin" } });
    const r = await app.inject({ method: "PATCH", url: `/users/${adminU!.id}`, headers: auth(tok.manager), payload: { status: "disabled" } });
    expect(r.statusCode).toBe(403);
  });
  it("8. Agent GET /users -> only self", async () => {
    const r = await app.inject({ method: "GET", url: "/users", headers: auth(tok.agent) });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.length).toBe(1);
    expect(r.json().data[0].username).toBe("agent");
  });
  it("9/10/11. Agent create/patch/disable -> 403", async () => {
    const some = await prisma.user.findFirst({ where: { username: "manager" } });
    expect((await app.inject({ method: "POST", url: "/users", headers: auth(tok.agent), payload: { username: "z", password: "Secret123!" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "PATCH", url: `/users/${some!.id}`, headers: auth(tok.agent), payload: { role: "Admin" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: `/users/${some!.id}/disable`, headers: auth(tok.agent) })).statusCode).toBe(403);
  });
  it("12. permission denied audited (PERMISSION_DENIED + reason_code)", async () => {
    const denied = await prisma.auditLog.findMany({ where: { actionType: "PERMISSION_DENIED" } });
    expect(denied.length).toBeGreaterThan(0);
    expect(denied.every((d) => d.reasonCode?.startsWith("CAP_"))).toBe(true);
  });
  it("13. GET /permissions -> matrix", async () => {
    const r = await app.inject({ method: "GET", url: "/permissions", headers: auth(tok.agent) });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.matrix.USERS_CREATE.Admin).toBe(true);
    expect(r.json().data.matrix.USERS_CREATE.Agent).toBe(false);
  });
  it("13b. Admin PATCH Manager/Agent capability; Admin role rejected", async () => {
    const deny = await app.inject({
      method: "PATCH",
      url: "/permissions",
      headers: auth(tok.admin),
      payload: { role: "Manager", capability: "ARCHIVE_READ", allowed: false }
    });
    expect(deny.statusCode).toBe(200);
    expect(deny.json().data.allowed).toBe(false);
    expect(deny.json().data.matrix.ARCHIVE_READ.Manager).toBe(false);
    expect(deny.json().data.matrix.ARCHIVE_READ.Admin).toBe(true);

    const badAdmin = await app.inject({
      method: "PATCH",
      url: "/permissions",
      headers: auth(tok.admin),
      payload: { role: "Admin", capability: "ARCHIVE_READ", allowed: false }
    });
    expect(badAdmin.statusCode).toBe(400);

    const allow = await app.inject({
      method: "PATCH",
      url: "/permissions",
      headers: auth(tok.admin),
      payload: { role: "Agent", capability: "SENSITIVE_VIEW", allowed: true }
    });
    expect(allow.statusCode).toBe(200);
    expect(allow.json().data.matrix.SENSITIVE_VIEW.Agent).toBe(true);
    expect(allow.json().data.matrix.PERMISSIONS_WRITE.Admin).toBe(true);
    expect(allow.json().data.matrix.PERMISSIONS_WRITE.Manager).toBe(false);

    const audits = await prisma.auditLog.findMany({ where: { actionType: "PERMISSION_MATRIX_UPDATED" } });
    expect(audits.length).toBeGreaterThan(0);
  });
  it("13c. Manager cannot PATCH permissions", async () => {
    tok.manager = await login("manager");
    const r = await app.inject({
      method: "PATCH",
      url: "/permissions",
      headers: auth(tok.manager),
      payload: { role: "Agent", capability: "ARCHIVE_READ", allowed: true }
    });
    expect(r.statusCode).toBe(403);
  });
  it("13d. denied Manager capability enforced; old token becomes stale", async () => {
    const staleTok = tok.manager;
    await app.inject({
      method: "PATCH",
      url: "/permissions",
      headers: auth(tok.admin),
      payload: { role: "Manager", capability: "AUDIT_READ", allowed: false }
    });
    const stale = await app.inject({ method: "GET", url: "/users", headers: auth(staleTok) });
    expect(stale.statusCode).toBe(401);
    expect(stale.json().error).toBe("token_stale");

    tok.manager = await login("manager");
    const denied = await app.inject({ method: "GET", url: "/archive/messages", headers: auth(tok.manager) });
    expect(denied.statusCode).toBe(403);

    // 恢复默认，避免影响后续用例
    await app.inject({
      method: "PATCH",
      url: "/permissions",
      headers: auth(tok.admin),
      payload: { role: "Manager", capability: "ARCHIVE_READ", allowed: true }
    });
    await app.inject({
      method: "PATCH",
      url: "/permissions",
      headers: auth(tok.admin),
      payload: { role: "Manager", capability: "AUDIT_READ", allowed: true }
    });
    tok.manager = await login("manager");
    tok.agent = await login("agent");
  });
  it("14. no token -> 401", async () => {
    expect((await app.inject({ method: "GET", url: "/users" })).statusCode).toBe(401);
  });
  it("15. disabled user's token -> 401", async () => {
    const a2 = await prisma.user.findFirst({ where: { username: "agent2" } });
    await app.inject({ method: "POST", url: `/users/${a2!.id}/disable`, headers: auth(tok.admin) });
    const r = await app.inject({ method: "GET", url: "/users", headers: auth(tok.agent2) });
    expect(r.statusCode).toBe(401);
    expect(r.json().reason_code).toBe("ACCOUNT_DISABLED");
  });
  it("16/17. responses & audit metadata contain no secrets", async () => {
    const r = await app.inject({ method: "GET", url: "/users", headers: auth(tok.admin) });
    expect(r.body).not.toContain("token_hash");
    expect(r.body).not.toContain("passwordHash");
    const { decryptJson } = await import("../src/common/utils/encryption.js");
    const ev = await prisma.auditLog.findFirst({ where: { actionType: "USER_CREATE" } });
    const meta = decryptJson<Record<string, unknown>>(ev!.metadataEncrypted!);
    expect(JSON.stringify(meta)).not.toContain("Secret123");
    expect(JSON.stringify(meta)).not.toMatch(/password|token/i);
  });
  it("18. Admin cannot disable peer Admin", async () => {
    const a2 = await prisma.user.findFirst({ where: { username: "admin2" } });
    const r = await app.inject({ method: "POST", url: `/users/${a2!.id}/disable`, headers: auth(tok.admin) });
    expect(r.statusCode).toBe(403);
    expect(r.json().reason_code).toBe("PEER_ROLE_FORBIDDEN");
  });
  it("19. disabled user refresh tokens are revoked", async () => {
    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { username: "manager", password: PW }
    });
    expect(loginRes.statusCode).toBe(200);
    const refresh = loginRes.json().data.refresh as string;
    const manager = await prisma.user.findFirst({ where: { username: "manager" } });
    const disable = await app.inject({ method: "POST", url: `/users/${manager!.id}/disable`, headers: auth(tok.admin) });
    expect(disable.statusCode).toBe(200);
    const refreshRes = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refresh } });
    expect(refreshRes.statusCode).toBe(401);
  });
});
