import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 71).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 73).toString("base64");
process.env.HX_JWT_SECRET = "grp-test-secret-grp-test-secret-12345678";
process.env.DATABASE_URL = "file:./test-grp.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
const PW = "Secret123!pass";
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

async function mkUser(username: string, role: string) {
  const { hashPassword } = await import("../src/auth/password.js");
  const u = await prisma.user.create({ data: { tenantId, username, role, status: "active", passwordHash: await hashPassword(PW) } });
  uid[username] = u.id;
}
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data
    ?.access as string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const upsert = (t: string, body: Record<string, unknown>) =>
  app.inject({ method: "POST", url: "/archive/groups", headers: auth(t), payload: body });

beforeAll(async () => {
  resetSqliteDatabase("test-grp.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const t = await prisma.tenant.create({ data: { name: "T" } });
  tenantId = t.id;
  await seedPermissions(prisma);
  await mkUser("admin", "Admin");
  await mkUser("agent", "Agent");
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  for (const n of ["admin", "agent"]) tok[n] = await login(n);
}, 30000);
afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("MVP9 群聊创建/解散留痕", () => {
  let gid: string;
  const G = "wa-group-1";

  it("Agent 上报建群：created + operator", async () => {
    const r = await upsert(tok.agent, { group_id: G, title: "Team", creator: "+8613800000001", member_count: 3, event: "created" });
    expect(r.statusCode).toBe(201);
    expect(r.json().data.event).toBe("created");
    gid = r.json().data.id;
    const g = await prisma.archivedGroup.findUnique({ where: { id: gid } });
    expect(g!.operatorUserId).toBe(uid.agent);
    expect(g!.memberCount).toBe(3);
  });

  it("幂等 upsert：人数变化=member_count_changed，标题变化=title_changed", async () => {
    const r1 = await upsert(tok.agent, { group_id: G, member_count: 5, event: "updated" });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().data.event).toBe("member_count_changed");
    expect(r1.json().data.id).toBe(gid); // 未新建
    const r2 = await upsert(tok.agent, { group_id: G, title: "Team2", event: "updated" });
    expect(r2.json().data.event).toBe("title_changed");
    expect(await prisma.archivedGroup.count({ where: { tenantId } })).toBe(1);
  });

  it("解散：status=dissolved + 事件", async () => {
    const d = await app.inject({ method: "POST", url: "/archive/groups/dissolve", headers: auth(tok.agent), payload: { group_id: G } });
    expect(d.statusCode).toBe(200);
    expect(d.json().data.status).toBe("dissolved");
  });

  it("列表脱敏 + 标题可显示 + 状态筛选；Agent 不可读(403)", async () => {
    const admin = await app.inject({ method: "GET", url: "/archive/groups", headers: auth(tok.admin) });
    const row = admin.json().data[0];
    expect(row.title).toBe("Team2");
    expect(row.group_masked).toContain("•••");
    expect(row.creator_masked).toContain("•••");
    expect(row.member_count).toBe(5);
    expect(row.status).toBe("dissolved");
    const dissolved = await app.inject({ method: "GET", url: "/archive/groups?status=dissolved", headers: auth(tok.admin) });
    expect(dissolved.json().data.length).toBe(1);
    const active = await app.inject({ method: "GET", url: "/archive/groups?status=active", headers: auth(tok.admin) });
    expect(active.json().data.length).toBe(0);
    expect((await app.inject({ method: "GET", url: "/archive/groups", headers: auth(tok.agent) })).statusCode).toBe(403);
  });

  it("详情：SENSITIVE_VIEW 见群 id/创建人原文 + 审计", async () => {
    const r = await app.inject({ method: "GET", url: `/archive/groups/${gid}`, headers: auth(tok.admin) });
    expect(r.json().data.group_id).toBe(G);
    expect(r.json().data.creator).toBe("+8613800000001");
    const a = await prisma.auditLog.findFirst({ where: { tenantId, actionType: "ARCHIVE_GROUP_VIEWED" } });
    expect(a).toBeTruthy();
  });

  it("事件流水：created→member_count_changed→title_changed→dissolved（含人数趋势）", async () => {
    const r = await app.inject({ method: "GET", url: `/archive/groups/${gid}/events`, headers: auth(tok.admin) });
    const evs = r.json().data;
    expect(evs.map((e: { event: string }) => e.event)).toEqual(["created", "member_count_changed", "title_changed", "dissolved"]);
    expect(evs[1].member_count).toBe(5); // 人数趋势
    expect(evs[0].operator_user_id).toBe(uid.agent);
  });
});
