import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 41).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 43).toString("base64");
process.env.HX_JWT_SECRET = "asgn-test-secret-asgn-test-secret-123456";
process.env.DATABASE_URL = "file:./test-asgn.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
const PW = "Secret123!pass";
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

async function mkUser(username: string, role: string) {
  const { hashPassword } = await import("../src/auth/password.js");
  const u = await prisma.user.create({
    data: { tenantId, username, role, status: "active", passwordHash: await hashPassword(PW) }
  });
  uid[username] = u.id;
}
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data
    ?.access as string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const intake = (t: string, ext: string, extra: Record<string, unknown> = {}) =>
  app.inject({ method: "POST", url: "/customers/intake", headers: auth(t), payload: { platform: "whatsapp", source: "whatsapp", external_ref: ext, ...extra } });

beforeAll(async () => {
  resetSqliteDatabase("test-asgn.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const t = await prisma.tenant.create({ data: { name: "T" } });
  tenantId = t.id;
  await seedPermissions(prisma);
  await mkUser("admin", "Admin");
  await mkUser("manager", "Manager");
  for (const n of ["a1", "a2", "a3"]) await mkUser(n, "Agent"); // 创建序 = 轮询序
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  for (const n of ["admin", "manager", "a1", "a2", "a3"]) tok[n] = await login(n);
});
afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("MVP10 客服顺序分配 · 来源追踪", () => {
  const cid: Record<string, string> = {};

  it("默认策略 round_robin/env；Agent 不能读配置(403)", async () => {
    const r = await app.inject({ method: "GET", url: "/assignment/config", headers: auth(tok.admin) });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.mode).toBe("round_robin");
    const deny = await app.inject({ method: "GET", url: "/assignment/config", headers: auth(tok.a1) });
    expect(deny.statusCode).toBe(403);
  });

  it("顺序分配：依次落到 a1→a2→a3→a1", async () => {
    const r1 = await intake(tok.admin, "+8613800000100");
    expect(r1.statusCode).toBe(201);
    cid.c1 = r1.json().data.customer_id;
    expect(r1.json().data.assigned_user_id).toBe(uid.a1);
    expect((await intake(tok.admin, "+8613800000200")).json().data.assigned_user_id).toBe(uid.a2);
    expect((await intake(tok.admin, "+8613800000300")).json().data.assigned_user_id).toBe(uid.a3);
    const r4 = await intake(tok.admin, "+8613800000400");
    cid.c4 = r4.json().data.customer_id;
    expect(r4.json().data.assigned_user_id).toBe(uid.a1);
  });

  it("同一号码幂等：不新建、不改派", async () => {
    const again = await intake(tok.admin, "+8613800000100");
    expect(again.statusCode).toBe(200);
    expect(again.json().data.customer_id).toBe(cid.c1);
    expect(again.json().data.assigned_user_id).toBe(uid.a1);
    expect(await prisma.customer.count({ where: { tenantId } })).toBe(4);
  });

  it("来源追踪：source 落库并可按来源筛选", async () => {
    await intake(tok.admin, "+8613800000900", { source: "telegram_link" });
    const r = await app.inject({ method: "GET", url: "/customers?source=telegram_link", headers: auth(tok.admin) });
    expect(r.json().data.length).toBe(1);
    expect(r.json().data[0].source).toBe("telegram_link");
  });

  it("skip_offline：仅在线客服进池", async () => {
    const put = await app.inject({
      method: "PUT", url: "/assignment/config", headers: auth(tok.admin),
      payload: { mode: "round_robin", scope: "env", skip_offline: true, per_platform: false }
    });
    expect(put.statusCode).toBe(200);
    await prisma.userPresence.create({ data: { userId: uid.a2, tenantId, status: "online" } });
    const r = await intake(tok.admin, "+8613800000500");
    expect(r.json().data.assigned_user_id).toBe(uid.a2); // 只有 a2 在线
  });

  it("手动改派 + 审计", async () => {
    const r = await app.inject({
      method: "POST", url: "/assignment/reassign", headers: auth(tok.admin),
      payload: { customer_id: cid.c1, to_user_id: uid.a3, reason_code: "VIP_ESCALATION" }
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.assigned_user_id).toBe(uid.a3);
    const a = await prisma.auditLog.findFirst({ where: { tenantId, actionType: "ASSIGNMENT_REASSIGNED" } });
    expect(a?.reasonCode).toBe("VIP_ESCALATION");
  });

  it("列表脱敏 + Agent 仅见自己", async () => {
    const admin = await app.inject({ method: "GET", url: "/customers", headers: auth(tok.admin) });
    expect(admin.json().pagination.filtered_total).toBeGreaterThanOrEqual(5);
    expect(admin.json().data[0].ref_masked).toContain("•••"); // 脱敏
    const a1list = await app.inject({ method: "GET", url: "/customers", headers: auth(tok.a1) });
    for (const row of a1list.json().data) expect(row.assigned_user_id).toBe(uid.a1);
  });

  it("原文查看：Agent 403，SENSITIVE_VIEW 可解密 + 审计", async () => {
    const deny = await app.inject({ method: "GET", url: `/customers/${cid.c4}/identity`, headers: auth(tok.a1) });
    expect(deny.statusCode).toBe(403);
    const ok = await app.inject({ method: "GET", url: `/customers/${cid.c4}/identity`, headers: auth(tok.admin) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.external_ref).toBe("+8613800000400");
    const a = await prisma.auditLog.findFirst({ where: { tenantId, actionType: "CUSTOMER_IDENTITY_VIEWED" } });
    expect(a).toBeTruthy();
  });
});
