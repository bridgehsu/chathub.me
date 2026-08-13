import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 51).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 53).toString("base64");
process.env.HX_JWT_SECRET = "rel-test-secret-rel-test-secret-12345678";
process.env.DATABASE_URL = "file:./test-rel.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
const PW = "Secret123!pass";
const tok: Record<string, string> = {};
const SHA = "a".repeat(64);

async function mkUser(username: string, role: string) {
  const { hashPassword } = await import("../src/auth/password.js");
  await prisma.user.create({ data: { tenantId, username, role, status: "active", passwordHash: await hashPassword(PW) } });
}
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data
    ?.access as string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const publish = (t: string, body: Record<string, unknown>) =>
  app.inject({ method: "POST", url: "/releases", headers: auth(t), payload: { platform: "mac", download_url: "https://x/app.dmg", sha256: SHA, ...body } });
const check = (current: string) =>
  app.inject({ method: "GET", url: `/updates/check?platform=mac&current_version=${current}` });

beforeAll(async () => {
  resetSqliteDatabase("test-rel.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const t = await prisma.tenant.create({ data: { name: "T" } });
  tenantId = t.id;
  await seedPermissions(prisma);
  await mkUser("admin", "Admin");
  await mkUser("manager", "Manager");
  await mkUser("agent", "Agent");
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  for (const n of ["admin", "manager", "agent"]) tok[n] = await login(n);
});
afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("MVP11/18 版本发布 · 强制更新", () => {
  let v12Id: string;

  it("RBAC：Admin 发布成功；Manager/Agent 发布被拒", async () => {
    expect((await publish(tok.admin, { version: "1.0.0" })).statusCode).toBe(201);
    expect((await publish(tok.manager, { version: "9.0.0" })).statusCode).toBe(403);
    expect((await publish(tok.agent, { version: "9.0.0" })).statusCode).toBe(403);
  });

  it("重复 平台+通道+版本 → 409", async () => {
    expect((await publish(tok.admin, { version: "1.0.0" })).statusCode).toBe(409);
  });

  it("列表：Admin/Manager 可读，Agent 被拒", async () => {
    expect((await app.inject({ method: "GET", url: "/releases", headers: auth(tok.admin) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/releases", headers: auth(tok.manager) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/releases", headers: auth(tok.agent) })).statusCode).toBe(403);
  });

  it("check 免鉴权：低版本有更新、非强制", async () => {
    const r = await check("0.9.0");
    expect(r.statusCode).toBe(200);
    expect(r.json().data.update_available).toBe(true);
    expect(r.json().data.must_update).toBe(false);
    expect(r.json().data.latest_version).toBe("1.0.0");
    expect(r.json().data.sha256).toBe(SHA);
  });

  it("mandatory 版本 → must_update=true", async () => {
    await publish(tok.admin, { version: "1.1.0", mandatory: true });
    const r = await check("1.0.0");
    expect(r.json().data.latest_version).toBe("1.1.0");
    expect(r.json().data.must_update).toBe(true);
  });

  it("min_supported_version：低于下限强制，达标不强制", async () => {
    const pub = await publish(tok.admin, { version: "1.2.0", mandatory: false, min_supported_version: "1.1.0" });
    v12Id = pub.json().data.id;
    expect((await check("1.0.0")).json().data.must_update).toBe(true); // 低于 1.1.0
    const ok = await check("1.1.5");
    expect(ok.json().data.update_available).toBe(true); // 1.1.5 < 1.2.0
    expect(ok.json().data.must_update).toBe(false); // 达标且非强制
  });

  it("回滚后 check 忽略该版本，回退到上一发布版", async () => {
    const rb = await app.inject({ method: "POST", url: `/releases/${v12Id}/rollback`, headers: auth(tok.admin) });
    expect(rb.statusCode).toBe(200);
    expect(rb.json().data.status).toBe("rolled_back");
    const r = await check("1.0.0");
    expect(r.json().data.latest_version).toBe("1.1.0"); // 1.2.0 已回滚
    expect(r.json().data.must_update).toBe(true); // 1.1.0 是 mandatory
    const a = await prisma.auditLog.findFirst({ where: { tenantId, actionType: "RELEASE_ROLLED_BACK" } });
    expect(a).toBeTruthy();
  });

  it("已是最新 → 无更新", async () => {
    const r = await check("1.1.0");
    expect(r.json().data.update_available).toBe(false);
    expect(r.json().data.must_update).toBe(false);
  });

  it("非法参数 → 400", async () => {
    expect((await app.inject({ method: "GET", url: "/updates/check?platform=linux&current_version=1.0.0" })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/updates/check?platform=mac&current_version=abc" })).statusCode).toBe(400);
  });
});
