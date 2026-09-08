import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 11).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 13).toString("base64");
process.env.HX_JWT_SECRET = "auth-test-secret-auth-test-secret-123456";
process.env.DATABASE_URL = "file:./test-auth.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
const PW = "Secret123!pass";

beforeAll(async () => {
  resetSqliteDatabase("test-auth.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { hashPassword } = await import("../src/auth/password.js");
  const t = await prisma.tenant.create({ data: { name: "T" } });
  await prisma.user.create({ data: { tenantId: t.id, username: "alice", role: "Agent", status: "active", passwordHash: await hashPassword(PW) } });
  await prisma.user.create({ data: { tenantId: t.id, username: "bob", role: "Agent", status: "disabled", passwordHash: await hashPassword(PW) } });

  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
});
afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

const login = (username: string, password: string) => app.inject({ method: "POST", url: "/auth/login", payload: { username, password } });

describe("auth API", () => {
  it("1. correct login -> 200, tokens, no secret fields", async () => {
    const r = await login("alice", PW);
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.data.access).toBeTruthy();
    expect(b.data.refresh).toBeTruthy();
    const raw = r.body;
    expect(raw).not.toContain("password_hash");
    expect(raw).not.toContain("email_encrypted");
    expect(raw).not.toContain("token_hash");
  });
  it("2/3. wrong password & unknown user -> identical 401", async () => {
    const wrong = await login("alice", "nope");
    const unknown = await login("ghost", "nope");
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json().error).toBe(unknown.json().error); // no enumeration
  });
  it("4. disabled user blocked", async () => {
    const r = await login("bob", PW);
    expect(r.statusCode).toBe(401);
  });
  it("5/6. /auth/me with and without token", async () => {
    const access = (await login("alice", PW)).json().data.access;
    const ok = await app.inject({ method: "GET", url: "/auth/me", headers: { authorization: `Bearer ${access}` } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data).toMatchObject({ username: "alice", role: "Agent" });
    expect(ok.body).not.toContain("password");
    const no = await app.inject({ method: "GET", url: "/auth/me" });
    expect(no.statusCode).toBe(401);
  });
  it("7/8/9. refresh rotates; stored as hash; old revoked", async () => {
    const first = (await login("alice", PW)).json().data;
    // stored as hash, not plaintext
    const recs = await prisma.refreshToken.findMany();
    expect(recs.some((x) => x.tokenHash === first.refresh)).toBe(false);
    expect(recs.length).toBeGreaterThan(0);
    const refreshed = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refresh: first.refresh } });
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.json().data.access).toBeTruthy();
    // old refresh now revoked -> reuse fails
    const reuse = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refresh: first.refresh } });
    expect(reuse.statusCode).toBe(401);
  });
  it("10/11. logout revokes refresh; revoked cannot be reused", async () => {
    const d = (await login("alice", PW)).json().data;
    const out = await app.inject({ method: "POST", url: "/auth/logout", headers: { authorization: `Bearer ${d.access}` } });
    expect(out.statusCode).toBe(200);
    const reuse = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refresh: d.refresh } });
    expect(reuse.statusCode).toBe(401);
  });
  it("12-15. audit logs written for login/failed/refresh/logout; metadata no secrets", async () => {
    const types = (await prisma.auditLog.findMany({ select: { actionType: true } })).map((x) => x.actionType);
    expect(types).toContain("AUTH_LOGIN");
    expect(types).toContain("AUTH_LOGIN_FAILED");
    expect(types).toContain("AUTH_REFRESH");
    expect(types).toContain("AUTH_LOGOUT");
    const { decryptJson } = await import("../src/common/utils/encryption.js");
    const one = await prisma.auditLog.findFirst({ where: { actionType: "AUTH_LOGIN" } });
    const meta = decryptJson<Record<string, unknown>>(one!.metadataEncrypted!);
    const allowed = new Set(["success", "username_hash", "reason_code", "action"]);
    expect(Object.keys(meta).every((k) => allowed.has(k))).toBe(true);
    expect(JSON.stringify(meta)).not.toContain("alice");
    expect(JSON.stringify(meta)).not.toContain(PW);
  });
  it("single-session: new login revokes prior refresh and stale access", async () => {
    const first = (await login("alice", PW)).json().data;
    const second = (await login("alice", PW)).json().data;
    expect(second.access).toBeTruthy();
    expect(second.user.permission_version).toBeGreaterThan(first.user.permission_version);

    const reuseRefresh = await app.inject({
      method: "POST",
      url: "/auth/refresh",
      payload: { refresh: first.refresh }
    });
    expect(reuseRefresh.statusCode).toBe(401);

    const staleMe = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${first.access}` }
    });
    expect(staleMe.statusCode).toBe(401);
    expect(staleMe.json().reason_code).toBe("PERMISSION_VERSION_MISMATCH");

    const freshMe = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${second.access}` }
    });
    expect(freshMe.statusCode).toBe(200);
    expect(freshMe.json().data.permission_version).toBe(second.user.permission_version);
  });
});
