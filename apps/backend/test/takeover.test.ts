import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 81).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 83).toString("base64");
process.env.HX_JWT_SECRET = "tko-test-secret-tko-test-secret-12345678";
process.env.DATABASE_URL = "file:./test-tko.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
let port: number;
const PW = "Secret123!pass";
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

async function mkUser(username: string, role: string) {
  const { hashPassword } = await import("../src/auth/password.js");
  const u = await prisma.user.create({ data: { tenantId, username, role, status: "active", passwordHash: await hashPassword(PW) } });
  uid[username] = u.id;
}
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data?.access as string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

type Ev = { event: string; data: Record<string, unknown> };
class Client {
  ws: WebSocket;
  events: Ev[] = [];
  private waiters: { pred: (e: Ev) => boolean; resolve: (e: Ev) => void; timer: NodeJS.Timeout }[] = [];
  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on("message", (raw: Buffer) => {
      const e = JSON.parse(raw.toString()) as Ev;
      this.events.push(e);
      for (const w of [...this.waiters]) if (w.pred(e)) { clearTimeout(w.timer); this.waiters = this.waiters.filter((x) => x !== w); w.resolve(e); }
    });
  }
  waitFor(pred: (e: Ev) => boolean, ms = 2000): Promise<Ev> {
    const found = this.events.find(pred);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiters = this.waiters.filter((x) => x.timer !== timer); reject(new Error("timeout")); }, ms);
      this.waiters.push({ pred, resolve, timer });
    });
  }
  close() { this.ws.close(); }
}
function connect(token: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/realtime?token=${encodeURIComponent(token)}`);
    const c = new Client(ws);
    ws.on("open", () => resolve(c));
    ws.on("error", reject);
  });
}

beforeAll(async () => {
  resetSqliteDatabase("test-tko.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const t = await prisma.tenant.create({ data: { name: "T" } });
  tenantId = t.id;
  await seedPermissions(prisma);
  await mkUser("admin", "Admin");
  await mkUser("a1", "Agent");
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.server.address() as AddressInfo).port;
  for (const n of ["admin", "a1"]) tok[n] = await login(n);
}, 30000);
afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

describe("MVP8 管理员接管", () => {
  let deviceId: string;

  it("扫码绑定：客服出码 → 管理员绑定；令牌消费后不可重用", async () => {
    const qr = await app.inject({ method: "POST", url: "/devices/binding-qr", headers: auth(tok.a1), payload: { fingerprint: "fp-a1-mac", name: "a1 mac", platform: "mac" } });
    expect(qr.statusCode).toBe(201);
    const token = qr.json().data.token;
    expect(qr.json().data.qr_payload).toContain("hxbind:");
    const bind = await app.inject({ method: "POST", url: "/devices/bind", headers: auth(tok.admin), payload: { token } });
    expect(bind.statusCode).toBe(201);
    deviceId = bind.json().data.id;
    expect(bind.json().data.user_id).toBe(uid.a1);
    const again = await app.inject({ method: "POST", url: "/devices/bind", headers: auth(tok.admin), payload: { token } });
    expect(again.statusCode).toBe(409); // 已消费
  });

  it("RBAC：Agent 不能绑定设备/发起接管", async () => {
    const qr = await app.inject({ method: "POST", url: "/devices/binding-qr", headers: auth(tok.a1), payload: { fingerprint: "x" } });
    const bind = await app.inject({ method: "POST", url: "/devices/bind", headers: auth(tok.a1), payload: { token: qr.json().data.token } });
    expect(bind.statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/takeover/start", headers: auth(tok.a1), payload: { target_user_id: uid.a1, reason_code: "X" } })).statusCode).toBe(403);
  });

  it("设备列表：Admin 全量，Agent 仅自己；吊销", async () => {
    expect((await app.inject({ method: "GET", url: "/devices", headers: auth(tok.admin) })).json().data.length).toBeGreaterThanOrEqual(1);
    const mine = await app.inject({ method: "GET", url: "/devices", headers: auth(tok.a1) });
    for (const d of mine.json().data) expect(d.user_id).toBe(uid.a1);
    const rev = await app.inject({ method: "POST", url: `/devices/${deviceId}/revoke`, headers: auth(tok.admin) });
    expect(rev.json().data.status).toBe("revoked");
  });

  it("接管标识：start → state/me=被接管；stop → 解除", async () => {
    const start = await app.inject({ method: "POST", url: "/takeover/start", headers: auth(tok.admin), payload: { target_user_id: uid.a1, env_id: "env1", reason_code: "SUPERVISE" } });
    expect(start.statusCode).toBe(201);
    const sid = start.json().data.session_id;
    const me = await app.inject({ method: "GET", url: "/takeover/state/me", headers: auth(tok.a1) });
    expect(me.json().data.taken_over).toBe(true);
    expect(me.json().data.by_user_id).toBe(uid.admin);
    expect(me.json().data.env_id).toBe("env1");
    const adminView = await app.inject({ method: "GET", url: `/takeover/state?target_user_id=${uid.a1}`, headers: auth(tok.admin) });
    expect(adminView.json().data.taken_over).toBe(true);
    const stop = await app.inject({ method: "POST", url: "/takeover/stop", headers: auth(tok.admin), payload: { session_id: sid } });
    expect(stop.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/takeover/state/me", headers: auth(tok.a1) })).json().data.taken_over).toBe(false);
  });

  it("TG 心跳：会话数 >200 仍可被接受（避免接管侧长期离线）", async () => {
    const chats = Array.from({ length: 250 }, (_, i) => ({
      conversation_id: `tg:chat:${i}`,
      chat_type: i % 2 === 0 ? "direct" : "group",
      peer_name: `peer-${i}`
    }));
    const res = await app.inject({
      method: "POST",
      url: "/presence/tg/heartbeat",
      headers: auth(tok.a1),
      payload: {
        fingerprint: "fp-tg-heartbeat",
        tg_accounts: [{ env_id: "env-tg-1", self_account: "tg:12345", chats }]
      }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    expect(res.json().data.accepted).toBeGreaterThan(200);
  });

  it("WS 推送：接管/解除实时到达被接管客服", async () => {
    const a1c = await connect(tok.a1);
    await a1c.waitFor((e) => e.event === "im.ready");
    const start = await app.inject({ method: "POST", url: "/takeover/start", headers: auth(tok.admin), payload: { target_user_id: uid.a1, reason_code: "SUPERVISE" } });
    const on = await a1c.waitFor((e) => e.event === "takeover.changed" && e.data.taken_over === true);
    expect(on.data.by_user_id).toBe(uid.admin);
    await app.inject({ method: "POST", url: "/takeover/stop", headers: auth(tok.admin), payload: { session_id: start.json().data.session_id } });
    const off = await a1c.waitFor((e) => e.event === "takeover.changed" && e.data.taken_over === false);
    expect(off.data.taken_over).toBe(false);
    a1c.close();
  });
});
