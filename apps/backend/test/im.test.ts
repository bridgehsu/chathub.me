import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 11).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 13).toString("base64");
process.env.HX_JWT_SECRET = "im-test-secret-im-test-secret-1234567890";
process.env.DATABASE_URL = "file:./test-im.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
const PW = "Secret123!pass";
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

async function mkUser(username: string, role = "Agent") {
  const { hashPassword } = await import("../src/auth/password.js");
  const u = await prisma.user.create({
    data: { tenantId, username, role, status: "active", passwordHash: await hashPassword(PW) }
  });
  uid[username] = u.id;
  return u;
}
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data
    ?.access as string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

beforeAll(async () => {
  resetSqliteDatabase("test-im.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const t = await prisma.tenant.create({ data: { name: "T" } });
  tenantId = t.id;
  await seedPermissions(prisma);
  for (const n of ["a1", "a2", "a3", "outsider"]) await mkUser(n);
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  for (const n of ["a1", "a2", "a3", "outsider"]) tok[n] = await login(n);
});
afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("MVP15 内部 IM", () => {
  let directId: string;
  let msgId: string;

  it("建 1:1 会话并去重（双向命中同一会话）", async () => {
    const r1 = await app.inject({
      method: "POST", url: "/im/conversations", headers: auth(tok.a1),
      payload: { type: "direct", peer_user_id: uid.a2 }
    });
    expect(r1.statusCode).toBe(201);
    directId = r1.json().data.id;
    const r2 = await app.inject({
      method: "POST", url: "/im/conversations", headers: auth(tok.a2),
      payload: { type: "direct", peer_user_id: uid.a1 }
    });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().data.id).toBe(directId);
    expect(r2.json().data.existed).toBe(true);
  });

  it("发消息幂等：同 client_msg_id 不产生重复行", async () => {
    const send = () =>
      app.inject({
        method: "POST", url: `/im/conversations/${directId}/messages`, headers: auth(tok.a1),
        payload: { client_msg_id: "c-1", body: "hello" }
      });
    const r1 = await send();
    expect(r1.statusCode).toBe(201);
    msgId = r1.json().data.id;
    const r2 = await send();
    expect(r2.json().data.id).toBe(msgId);
    expect(await prisma.imMessage.count({ where: { conversationId: directId } })).toBe(1);
  });

  it("未读数：对方=1，已读后=0", async () => {
    const list = await app.inject({ method: "GET", url: "/im/conversations", headers: auth(tok.a2) });
    expect(list.json().data.find((c: { id: string }) => c.id === directId).unread_count).toBe(1);
    await app.inject({
      method: "POST", url: `/im/conversations/${directId}/read`, headers: auth(tok.a2),
      payload: { last_read_message_id: msgId }
    });
    const list2 = await app.inject({ method: "GET", url: "/im/conversations", headers: auth(tok.a2) });
    expect(list2.json().data.find((c: { id: string }) => c.id === directId).unread_count).toBe(0);
  });

  it("编辑/删除留全量修订（create→edit→delete）", async () => {
    const e = await app.inject({
      method: "PATCH", url: `/im/messages/${msgId}`, headers: auth(tok.a1), payload: { body: "hello edited" }
    });
    expect(e.statusCode).toBe(200);
    expect(e.json().data.body).toBe("hello edited");
    const d = await app.inject({ method: "DELETE", url: `/im/messages/${msgId}`, headers: auth(tok.a1) });
    expect(d.statusCode).toBe(200);
    expect(d.json().data.deleted).toBe(true);
    expect(d.json().data.body).toBeNull();
    const revs = await prisma.imMessageRevision.findMany({ where: { messageId: msgId }, orderBy: { revision: "asc" } });
    expect(revs.map((r) => r.op)).toEqual(["create", "edit", "delete"]);
    expect(revs[2].body).toBe("hello edited"); // 删除前内容留痕
  });

  it("非发送者不能编辑消息", async () => {
    const s = await app.inject({
      method: "POST", url: `/im/conversations/${directId}/messages`, headers: auth(tok.a1),
      payload: { client_msg_id: "c-2", body: "x" }
    });
    const id = s.json().data.id;
    const e = await app.inject({
      method: "PATCH", url: `/im/messages/${id}`, headers: auth(tok.a2), payload: { body: "hack" }
    });
    expect(e.statusCode).toBe(403);
  });

  it("非成员不能查看会话（403）", async () => {
    const r = await app.inject({ method: "GET", url: `/im/conversations/${directId}`, headers: auth(tok.outsider) });
    expect(r.statusCode).toBe(403);
  });

  it("建群 + 加人 + 改名权限 + 解散 + 解散后拒收", async () => {
    const g = await app.inject({
      method: "POST", url: "/im/conversations", headers: auth(tok.a1),
      payload: { type: "group", title: "Team", member_ids: [uid.a2] }
    });
    expect(g.statusCode).toBe(201);
    const groupId = g.json().data.id;
    // member(a2) 改名被拒
    const rn = await app.inject({
      method: "PATCH", url: `/im/conversations/${groupId}`, headers: auth(tok.a2), payload: { title: "X" }
    });
    expect(rn.statusCode).toBe(403);
    // owner(a1) 加人
    const add = await app.inject({
      method: "POST", url: `/im/conversations/${groupId}/members`, headers: auth(tok.a1), payload: { user_ids: [uid.a3] }
    });
    expect(add.statusCode).toBe(200);
    expect(add.json().data.added).toBe(1);
    // owner 改名
    const rn2 = await app.inject({
      method: "PATCH", url: `/im/conversations/${groupId}`, headers: auth(tok.a1), payload: { title: "Team2" }
    });
    expect(rn2.statusCode).toBe(200);
    // owner 解散
    const dis = await app.inject({ method: "POST", url: `/im/conversations/${groupId}/dissolve`, headers: auth(tok.a1) });
    expect(dis.statusCode).toBe(200);
    // 解散后发消息 409
    const sm = await app.inject({
      method: "POST", url: `/im/conversations/${groupId}/messages`, headers: auth(tok.a1),
      payload: { client_msg_id: "g-1", body: "hi" }
    });
    expect(sm.statusCode).toBe(409);
  });

  it("全文检索 ?q=", async () => {
    await app.inject({
      method: "POST", url: `/im/conversations/${directId}/messages`, headers: auth(tok.a1),
      payload: { client_msg_id: "c-3", body: "needle in haystack" }
    });
    const r = await app.inject({
      method: "GET", url: `/im/conversations/${directId}/messages?q=needle`, headers: auth(tok.a1)
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.length).toBe(1);
    expect(r.json().data[0].body).toContain("needle");
  });

  it("目录列出同租户员工（含在线态字段）", async () => {
    const r = await app.inject({ method: "GET", url: "/im/users", headers: auth(tok.a1) });
    expect(r.statusCode).toBe(200);
    const names = r.json().data.map((x: { username: string }) => x.username).sort();
    expect(names).toEqual(["a1", "a2", "a3", "outsider"]);
    expect(r.json().data[0]).toHaveProperty("online");
  });

  it("审计：建群写 IM_CONVERSATION_CREATED（不含正文）", async () => {
    const a = await prisma.auditLog.findFirst({ where: { tenantId, actionType: "IM_CONVERSATION_CREATED" } });
    expect(a).toBeTruthy();
  });
});
