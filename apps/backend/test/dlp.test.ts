import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 31).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 33).toString("base64");
process.env.HX_JWT_SECRET = "dlp-test-secret-dlp-test-secret-1234567890";
process.env.DATABASE_URL = "file:./test-dlp.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
const PW = "Secret123!pass";
const tok: Record<string, string> = {};

async function mkUser(username: string, role: string) {
  const { hashPassword } = await import("../src/auth/password.js");
  return prisma.user.create({ data: { tenantId, username, role, status: "active", passwordHash: await hashPassword(PW) } });
}
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data?.access as string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

beforeAll(async () => {
  resetSqliteDatabase("test-dlp.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const { seedDlpPolicies } = await import("../src/dlp/seed.js");
  const t = await prisma.tenant.create({ data: { name: "T" } });
  tenantId = t.id;
  await seedPermissions(prisma);
  await seedDlpPolicies(prisma, tenantId);
  await mkUser("admin", "Admin");
  await mkUser("manager", "Manager");
  await mkUser("agent", "Agent");
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  for (const n of ["admin", "manager", "agent"]) tok[n] = await login(n);
});
afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

describe("M3.11 DLP policies API + RBAC", () => {
  it("seed: Admin sees 7 default policies", async () => {
    const r = await app.inject({ method: "GET", url: "/dlp/policies", headers: auth(tok.admin) });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.length).toBe(7);
  });
  it("Manager can read policies (read-only)", async () => {
    const r = await app.inject({ method: "GET", url: "/dlp/policies", headers: auth(tok.manager) });
    expect(r.statusCode).toBe(200);
  });
  it("Manager cannot create a policy (write denied)", async () => {
    const r = await app.inject({ method: "POST", url: "/dlp/policies", headers: auth(tok.manager), payload: { name: "x", level: "LEVEL_3_ALERT_ONLY", rule_type: "KEYWORD", conditions: { keywords: ["test"] }, actions: ["alert_only"] } });
    expect(r.statusCode).toBe(403);
  });
  it("Agent cannot view policy config at all", async () => {
    const r = await app.inject({ method: "GET", url: "/dlp/policies", headers: auth(tok.agent) });
    expect(r.statusCode).toBe(403);
  });

  it("Agent can fetch runtime enabled policies for Send Guard", async () => {
    const r = await app.inject({ method: "GET", url: "/dlp/policies/runtime", headers: auth(tok.agent) });
    expect(r.statusCode).toBe(200);
    const data = r.json().data as Array<{ enabled: boolean; id: string }>;
    expect(data.length).toBeGreaterThanOrEqual(7);
    expect(data.every((p) => p.enabled)).toBe(true);
  });
  it("Admin creates, disables, and soft-deletes a policy", async () => {
    const create = await app.inject({ method: "POST", url: "/dlp/policies", headers: auth(tok.admin), payload: { name: "regex rule", level: "LEVEL_2_REPLACE_AND_ALERT", rule_type: "REGEX", conditions: { regex: "ABC-\\d+" }, actions: ["replace_with_placeholder"], placeholder: "🔒" } });
    expect(create.statusCode).toBe(201);
    const id = create.json().data.id;
    expect(create.json().data.conditions.regex).toBe("ABC-\\d+"); // decrypted round-trip
    const disable = await app.inject({ method: "POST", url: `/dlp/policies/${id}/disable`, headers: auth(tok.admin) });
    expect(disable.statusCode).toBe(200);
    const del = await app.inject({ method: "DELETE", url: `/dlp/policies/${id}`, headers: auth(tok.admin) });
    expect(del.statusCode).toBe(200);
    const list = await app.inject({ method: "GET", url: "/dlp/policies", headers: auth(tok.admin) });
    expect(list.json().data.find((p: { id: string }) => p.id === id)).toBeUndefined(); // soft-deleted hidden
  });
});

describe("M3.11 DLP evaluate (metadata-only, no text uploaded)", () => {
  it("bank card hit → highest level lock_chat", async () => {
    const r = await app.inject({ method: "POST", url: "/dlp/evaluate", headers: auth(tok.agent), payload: { platform: "whatsapp", role: "Agent", direction: "outgoing", hit_types: ["BANK_CARD"] } });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.action).toBe("lock_chat");
  });
  it("phone hit (outgoing) → replace_with_placeholder", async () => {
    const r = await app.inject({ method: "POST", url: "/dlp/evaluate", headers: auth(tok.agent), payload: { platform: "whatsapp", role: "Agent", direction: "outgoing", hit_types: ["PHONE"] } });
    expect(r.json().data.action).toBe("replace_with_placeholder");
  });
  it("phone + bank card → highest (lock_chat) wins", async () => {
    const r = await app.inject({ method: "POST", url: "/dlp/evaluate", headers: auth(tok.agent), payload: { platform: "whatsapp", role: "Agent", direction: "outgoing", hit_types: ["PHONE", "BANK_CARD"] } });
    expect(r.json().data.action).toBe("lock_chat");
    expect(r.json().data.matched_policy_ids.length).toBeGreaterThanOrEqual(2);
  });
  it("recent-10 digit_unit_count >= 9 → lock_chat", async () => {
    const r = await app.inject({ method: "POST", url: "/dlp/evaluate", headers: auth(tok.agent), payload: { platform: "whatsapp", role: "Agent", direction: "recent_window", hit_types: [], digit_unit_count: 10 } });
    expect(r.json().data.action).toBe("lock_chat");
  });
});

describe("M3.11 DLP alerts + stats (metadata-only)", () => {
  it("Agent posts an alert (metadata-only); dedup on repeat", async () => {
    const payload = { severity: "high", level: "LEVEL_1_LOCK_CHAT", action_taken: "lock_chat", rule_ids: ["seed_l1_bankcard"], sensitive_types: ["BANK_CARD"], counts: { BANK_CARD: 1 }, risk_hash: "rh1", dedup_key: "dk1", conversation_fingerprint_hash: "convh" };
    const r1 = await app.inject({ method: "POST", url: "/dlp/alerts", headers: auth(tok.agent), payload });
    expect(r1.statusCode).toBe(201);
    const r2 = await app.inject({ method: "POST", url: "/dlp/alerts", headers: auth(tok.agent), payload });
    expect(r2.json().data.deduped).toBe(true); // dedup
  });
  it("L3 alert_only 无 level 字段时 hit 记为 LEVEL_3_ALERT_ONLY", async () => {
    const payload = {
      severity: "medium",
      action_taken: "alert_only",
      rule_ids: ["seed_l3_keyword"],
      sensitive_types: ["KEYWORD"],
      counts: { KEYWORD: 1 },
      risk_hash: "rh_l3_fallback",
      dedup_key: "dk_l3_fallback",
      platform: "telegram"
    };
    const r = await app.inject({ method: "POST", url: "/dlp/alerts", headers: auth(tok.agent), payload });
    expect(r.statusCode).toBe(201);
    const hit = await prisma.dlpPolicyHit.findFirst({
      where: { riskHash: "rh_l3_fallback" },
      orderBy: { createdAt: "desc" }
    });
    expect(hit?.level).toBe("LEVEL_3_ALERT_ONLY");
  });
  it("dedup 复用 alert 时仍补写缺失的 DlpPolicyHit", async () => {
    const payload = {
      severity: "medium",
      level: "LEVEL_3_ALERT_ONLY",
      action_taken: "alert_only",
      rule_ids: ["seed_l3_dedup_hit"],
      sensitive_types: ["KEYWORD"],
      counts: { KEYWORD: 1 },
      risk_hash: "rh_l3_dedup_hit",
      dedup_key: "dk_l3_dedup_hit_only",
      platform: "telegram"
    };
    const r1 = await app.inject({ method: "POST", url: "/dlp/alerts", headers: auth(tok.agent), payload });
    expect(r1.statusCode).toBe(201);
    await prisma.dlpPolicyHit.deleteMany({ where: { dedupKey: "dk_l3_dedup_hit_only" } });
    const before = await prisma.dlpPolicyHit.count({ where: { dedupKey: "dk_l3_dedup_hit_only" } });
    expect(before).toBe(0);
    const r2 = await app.inject({ method: "POST", url: "/dlp/alerts", headers: auth(tok.agent), payload });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().data.deduped).toBe(true);
    const hit = await prisma.dlpPolicyHit.findFirst({ where: { dedupKey: "dk_l3_dedup_hit_only" } });
    expect(hit?.level).toBe("LEVEL_3_ALERT_ONLY");
    expect(hit?.policyId).toBe("seed_l3_dedup_hit");
  });
  it("severity=medium 不会被当成 hit.level", async () => {
    const payload = {
      severity: "medium",
      action_taken: "something_unknown",
      rule_ids: ["seed_l3_sev"],
      sensitive_types: ["KEYWORD"],
      counts: { KEYWORD: 1 },
      risk_hash: "rh_l3_sev",
      dedup_key: "dk_l3_sev",
      platform: "telegram"
    };
    const r = await app.inject({ method: "POST", url: "/dlp/alerts", headers: auth(tok.agent), payload });
    expect(r.statusCode).toBe(201);
    const hit = await prisma.dlpPolicyHit.findFirst({ where: { riskHash: "rh_l3_sev" } });
    expect(hit?.level).toBe("LEVEL_3_ALERT_ONLY");
    expect(hit?.level).not.toBe("medium");
  });
  it("alert response/storage carries no plaintext", async () => {
    const r = await app.inject({ method: "GET", url: "/dlp/alerts", headers: auth(tok.manager) });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain("convh"); // raw conv hash input never echoed (stored as HMAC)
    expect(r.body).not.toContain("4111");
  });
  it("Manager can read + ack alerts", async () => {
    const list = await app.inject({ method: "GET", url: "/dlp/alerts", headers: auth(tok.manager) });
    const id = list.json().data[0].id;
    const ack = await app.inject({ method: "POST", url: `/dlp/alerts/${id}/ack`, headers: auth(tok.manager) });
    expect(ack.statusCode).toBe(200);
    expect(ack.json().data.status).toBe("acknowledged");
  });
  it("Agent cannot read alerts list", async () => {
    const r = await app.inject({ method: "GET", url: "/dlp/alerts", headers: auth(tok.agent) });
    expect(r.statusCode).toBe(403);
  });
  it("stats returns counts (no plaintext)", async () => {
    const r = await app.inject({ method: "GET", url: "/dlp/stats", headers: auth(tok.admin) });
    expect(r.statusCode).toBe(200);
    const d = r.json().data;
    expect(typeof d.today_level1_locks).toBe("number");
    expect(typeof d.yesterday_level1_locks).toBe("number");
    expect(typeof d.total_level1_locks).toBe("number");
    expect(typeof d.pending_alerts).toBe("number");
  });
});
