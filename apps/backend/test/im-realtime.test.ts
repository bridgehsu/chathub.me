import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 21).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 23).toString("base64");
process.env.HX_JWT_SECRET = "imrt-test-secret-imrt-test-secret-123456";
process.env.DATABASE_URL = "file:./test-imrt.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
let port: number;
let directId: string;
const PW = "Secret123!pass";
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

type Ev = { event: string; data: Record<string, unknown> };

/** 缓冲事件 + waitFor(predicate) 的 WS 测试客户端。 */
class Client {
  ws: WebSocket;
  events: Ev[] = [];
  private waiters: { pred: (e: Ev) => boolean; resolve: (e: Ev) => void; timer: NodeJS.Timeout }[] = [];
  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on("message", (raw: Buffer) => {
      const e = JSON.parse(raw.toString()) as Ev;
      this.events.push(e);
      for (const w of [...this.waiters]) {
        if (w.pred(e)) {
          clearTimeout(w.timer);
          this.waiters = this.waiters.filter((x) => x !== w);
          w.resolve(e);
        }
      }
    });
  }
  waitFor(pred: (e: Ev) => boolean, ms = 2000): Promise<Ev> {
    const found = this.events.find(pred);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((x) => x.timer !== timer);
        reject(new Error("waitFor timeout"));
      }, ms);
      this.waiters.push({ pred, resolve, timer });
    });
  }
  send(obj: unknown): void {
    this.ws.send(JSON.stringify(obj));
  }
  close(): void {
    this.ws.close();
  }
}

function connect(token: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/realtime?token=${encodeURIComponent(token)}`);
    const c = new Client(ws);
    ws.on("open", () => resolve(c));
    ws.on("error", reject);
  });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function mkUser(username: string) {
  const { hashPassword } = await import("../src/auth/password.js");
  const u = await prisma.user.create({
    data: { tenantId, username, role: "Agent", status: "active", passwordHash: await hashPassword(PW) }
  });
  uid[username] = u.id;
}
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data
    ?.access as string;
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

let a1c: Client;
let a2c: Client;

beforeAll(async () => {
  resetSqliteDatabase("test-imrt.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const t = await prisma.tenant.create({ data: { name: "T" } });
  tenantId = t.id;
  await seedPermissions(prisma);
  for (const n of ["a1", "a2"]) await mkUser(n);
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.server.address() as AddressInfo).port;
  for (const n of ["a1", "a2"]) tok[n] = await login(n);

  const conv = await app.inject({
    method: "POST", url: "/im/conversations", headers: bearer(tok.a1),
    payload: { type: "direct", peer_user_id: uid.a2 }
  });
  directId = conv.json().data.id;

  a1c = await connect(tok.a1);
  await a1c.waitFor((e) => e.event === "im.ready");
  a2c = await connect(tok.a2); // a1 应收到 a2 上线
  await a2c.waitFor((e) => e.event === "im.ready");
});
afterAll(async () => {
  a1c?.close();
  a2c?.close();
  await app?.close();
  await prisma?.$disconnect();
});

describe("MVP15 内部 IM · WebSocket 实时", () => {
  it("鉴权失败的连接被关闭（1008）", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/realtime?token=bad.token.here`);
    const code = await new Promise<number>((resolve) => ws.on("close", (c) => resolve(c)));
    expect(code).toBe(1008);
  });

  it("presence：a2 上线时 a1 收到 im.presence online", async () => {
    const e = await a1c.waitFor((x) => x.event === "im.presence" && x.data.user_id === uid.a2 && x.data.status === "online");
    expect(e.data.status).toBe("online");
  });

  let msgId: string;
  it("发消息：a1 发送，a2 实时收到 im.message", async () => {
    const r = await app.inject({
      method: "POST", url: `/im/conversations/${directId}/messages`, headers: bearer(tok.a1),
      payload: { client_msg_id: "rt-1", body: "realtime hi" }
    });
    expect(r.statusCode).toBe(201);
    msgId = r.json().data.id;
    const e = await a2c.waitFor((x) => x.event === "im.message");
    expect(e.data.body).toBe("realtime hi");
    expect(e.data.sender_id).toBe(uid.a1);
  });

  it("编辑：a2 实时收到 im.message_edited", async () => {
    await app.inject({ method: "PATCH", url: `/im/messages/${msgId}`, headers: bearer(tok.a1), payload: { body: "edited rt" } });
    const e = await a2c.waitFor((x) => x.event === "im.message_edited");
    expect(e.data.body).toBe("edited rt");
  });

  it("删除：a2 实时收到 im.message_deleted", async () => {
    await app.inject({ method: "DELETE", url: `/im/messages/${msgId}`, headers: bearer(tok.a1) });
    const e = await a2c.waitFor((x) => x.event === "im.message_deleted");
    expect(e.data.message_id).toBe(msgId);
  });

  it("typing 开关关闭：a2 发 typing，a1 收不到", async () => {
    a2c.send({ type: "im.typing", conversation_id: directId });
    await sleep(400);
    expect(a1c.events.some((e) => e.event === "im.typing")).toBe(false);
  });

  it("typing 开关打开：a2 发 typing，a1 收到 im.typing", async () => {
    const { encryptJson } = await import("../src/common/utils/encryption.js");
    await prisma.systemSetting.create({
      data: { tenantId, key: "im.typing_enabled", valueEncrypted: encryptJson({ enabled: true }) }
    });
    a2c.send({ type: "im.typing", conversation_id: directId });
    const e = await a1c.waitFor((x) => x.event === "im.typing");
    expect(e.data.user_id).toBe(uid.a2);
    expect(e.data.conversation_id).toBe(directId);
  });

  it("presence：a2 断开时 a1 收到 im.presence offline", async () => {
    a2c.close();
    const e = await a1c.waitFor((x) => x.event === "im.presence" && x.data.user_id === uid.a2 && x.data.status === "offline");
    expect(e.data.status).toBe("offline");
  });
});
