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
    expect(r.json().data.length).toBe(8);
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
  it("alerts list supports pagination envelope", async () => {
    const r = await app.inject({ method: "GET", url: "/dlp/alerts?page=1&page_size=5", headers: auth(tok.manager) });
    expect(r.statusCode).toBe(200);
    expect(Array.isArray(r.json().data)).toBe(true);
    expect(r.json().pagination?.page).toBe(1);
    expect(r.json().pagination?.page_size).toBe(5);
  });
});

describe("M3.11 DLP session locks", () => {
  it("L1 alert creates a session lock row", async () => {
    const payload = {
      severity: "critical",
      level: "LEVEL_1_LOCK_CHAT",
      action_taken: "lock_chat",
      rule_ids: ["seed_l1_bankcard"],
      sensitive_types: ["BANK_CARD"],
      counts: { BANK_CARD: 1 },
      risk_hash: "rh_lock_seed",
      dedup_key: "dk_lock_seed",
      conversation_fingerprint_hash: "conv_lock_seed"
    };
    const r = await app.inject({ method: "POST", url: "/dlp/alerts", headers: auth(tok.agent), payload });
    expect(r.statusCode).toBe(201);
    const agent = await prisma.user.findFirst({ where: { username: "agent" } });
    expect(agent).toBeTruthy();
    const lock = await prisma.dlpSessionLock.findFirst({ where: { userId: agent!.id, status: "locked" } });
    expect(lock?.status).toBe("locked");
    expect(lock?.role).toBe("Agent");
  });
  it("Repeated lock posts for same user update one row", async () => {
    const agent = await prisma.user.findFirst({ where: { username: "agent" } });
    expect(agent).toBeTruthy();
    const payload = {
      lock_source: "recent_message_dlp",
      platform: "whatsapp",
      rule_ids: [],
      lock_reason: "test_lock",
      sensitive_types: ["NUMERIC_SEQUENCE"],
      counts: { NUMERIC_SEQUENCE: 1 },
      risk_hash: "rh_dup"
    };
    const r1 = await app.inject({ method: "POST", url: "/dlp/locks", headers: auth(tok.agent), payload });
    const r2 = await app.inject({ method: "POST", url: "/dlp/locks", headers: auth(tok.agent), payload });
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    expect(r1.json().data.id).toBe(r2.json().data.id);
    const rows = await prisma.dlpSessionLock.findMany({ where: { userId: agent!.id, status: "locked" } });
    expect(rows).toHaveLength(1);
  });
  it("Admin lists and unlocks a session lock", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/dlp/locks",
      headers: auth(tok.agent),
      payload: {
        lock_source: "recent_message_dlp",
        platform: "whatsapp",
        rule_ids: [],
        lock_reason: "test_lock",
        dedup_key: "dk_manual_lock",
        sensitive_types: ["NUMERIC_SEQUENCE"],
        counts: { NUMERIC_SEQUENCE: 1 },
        risk_hash: "rh_manual"
      }
    });
    expect(create.statusCode).toBe(201);
    const lockId = create.json().data.id as string;
    const list = await app.inject({ method: "GET", url: "/dlp/locks?status=locked&page=1&page_size=10", headers: auth(tok.admin) });
    expect(list.statusCode).toBe(200);
    expect(list.json().data.some((x: { id: string }) => x.id === lockId)).toBe(true);
    const unlock = await app.inject({
      method: "POST",
      url: `/dlp/locks/${lockId}/unlock`,
      headers: auth(tok.admin),
      payload: { reason: "test_unlock" }
    });
    expect(unlock.statusCode).toBe(200);
    expect(unlock.json().data.status).toBe("unlocked");
    const staleMe = await app.inject({ method: "GET", url: "/auth/me", headers: auth(tok.agent) });
    expect(staleMe.statusCode).toBe(401);
    expect(staleMe.json().reason_code).toBe("PERMISSION_VERSION_MISMATCH");
    tok.agent = await login("agent");
    const freshMe = await app.inject({ method: "GET", url: "/auth/me", headers: auth(tok.agent) });
    expect(freshMe.statusCode).toBe(200);
  });
  it("Admin unlock persists pending exclusion ids from lock before unlock", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/dlp/locks",
      headers: auth(tok.agent),
      payload: {
        lock_source: "recent_message_dlp",
        platform: "whatsapp",
        account_env_id: "env_pending_excl",
        conversation_fingerprint_hash: "conv_pending_excl",
        rule_ids: [],
        lock_reason: "test_lock",
        sensitive_types: ["NUMERIC_SEQUENCE"],
        counts: { NUMERIC_SEQUENCE: 1 },
        risk_hash: "rh_pending_excl",
        pending_exclusion_message_ids: ["true_chat@c.us_P1", "true_chat@c.us_P2", "true_chat@c.us_P1"]
      }
    });
    expect(create.statusCode).toBe(201);
    expect(create.json().data.pending_exclusion_count).toBe(2);
    expect(create.json().data.pending_exclusion_message_ids).toEqual([
      "true_chat@c.us_P1",
      "true_chat@c.us_P2"
    ]);
    const lockId = create.json().data.id as string;
    const unlock = await app.inject({
      method: "POST",
      url: `/dlp/locks/${lockId}/unlock`,
      headers: auth(tok.admin),
      payload: { reason: "test_unlock_excl" }
    });
    expect(unlock.statusCode).toBe(200);
    expect(unlock.json().data.status).toBe("unlocked");
    tok.agent = await login("agent");
    const list = await app.inject({
      method: "GET",
      url: "/dlp/recent-exclusions?account_env_id=env_pending_excl&platform=whatsapp",
      headers: auth(tok.agent)
    });
    expect(list.statusCode).toBe(200);
    const ids = (list.json().data.items as Array<{ message_id: string }>).map((x) => x.message_id).sort();
    expect(ids).toEqual(["true_chat@c.us_P1", "true_chat@c.us_P2"]);
  });
  it("Agent can read active locks for remote unlock polling", async () => {
    const r = await app.inject({ method: "GET", url: "/dlp/locks/active", headers: auth(tok.agent) });
    expect(r.statusCode).toBe(200);
    expect(Array.isArray(r.json().data.locked)).toBe(true);
    expect(Array.isArray(r.json().data.recently_unlocked)).toBe(true);
  });
  it("Reposting after admin unlock creates a new locked row", async () => {
    const agent = await prisma.user.findFirst({ where: { username: "agent" } });
    expect(agent).toBeTruthy();
    const create = await app.inject({
      method: "POST",
      url: "/dlp/locks",
      headers: auth(tok.agent),
      payload: {
        lock_source: "recent_message_dlp",
        platform: "whatsapp",
        rule_ids: [],
        lock_reason: "test_lock",
        sensitive_types: ["NUMERIC_SEQUENCE"],
        counts: { NUMERIC_SEQUENCE: 1 },
        risk_hash: "rh_repost"
      }
    });
    expect(create.statusCode).toBe(201);
    const lockId = create.json().data.id as string;
    const unlock = await app.inject({
      method: "POST",
      url: `/dlp/locks/${lockId}/unlock`,
      headers: auth(tok.admin),
      payload: { reason: "test_unlock" }
    });
    expect(unlock.statusCode).toBe(200);
    tok.agent = await login("agent");
    const repost = await app.inject({
      method: "POST",
      url: "/dlp/locks",
      headers: auth(tok.agent),
      payload: {
        lock_source: "recent_message_dlp",
        platform: "whatsapp",
        rule_ids: [],
        lock_reason: "test_lock",
        sensitive_types: ["NUMERIC_SEQUENCE"],
        counts: { NUMERIC_SEQUENCE: 1 },
        risk_hash: "rh_repost"
      }
    });
    expect(repost.statusCode).toBe(201);
    expect(repost.json().data.id).not.toBe(lockId);
    expect(repost.json().data.status).toBe("locked");
    const rows = await prisma.dlpSessionLock.findMany({
      where: { userId: agent!.id },
      orderBy: { createdAt: "asc" }
    });
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[rows.length - 1]?.status).toBe("locked");
    expect(rows.some((r) => r.status === "unlocked")).toBe(true);
  });
});

describe("DLP recent exclusions (message-id)", () => {
  beforeAll(async () => {
    tok.agent = await login("agent");
  });
  it("Agent can upsert and list own exclusions", async () => {
    const payload = {
      account_env_id: "env_wa_1",
      platform: "whatsapp",
      conversation_fingerprint_hash: "conv_fp_excl_1",
      message_ids: ["true_chat@c.us_A1", "true_chat@c.us_A2", "true_chat@c.us_A1"]
    };
    const post = await app.inject({
      method: "POST",
      url: "/dlp/recent-exclusions",
      headers: auth(tok.agent),
      payload
    });
    expect(post.statusCode).toBe(200);
    expect(post.json().ok).toBe(true);
    expect(post.json().data.inserted).toBe(2);
    expect(post.json().data.requested).toBe(2);

    const again = await app.inject({
      method: "POST",
      url: "/dlp/recent-exclusions",
      headers: auth(tok.agent),
      payload
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().data.inserted).toBe(0);

    const list = await app.inject({
      method: "GET",
      url: "/dlp/recent-exclusions?account_env_id=env_wa_1&platform=whatsapp",
      headers: auth(tok.agent)
    });
    expect(list.statusCode).toBe(200);
    const ids = (list.json().data.items as Array<{ message_id: string }>).map((x) => x.message_id).sort();
    expect(ids).toEqual(["true_chat@c.us_A1", "true_chat@c.us_A2"]);
  });

  it("filters by conversation fingerprint when provided", async () => {
    await app.inject({
      method: "POST",
      url: "/dlp/recent-exclusions",
      headers: auth(tok.agent),
      payload: {
        account_env_id: "env_wa_2",
        platform: "whatsapp",
        conversation_fingerprint_hash: "conv_a",
        message_ids: ["id_a"]
      }
    });
    await app.inject({
      method: "POST",
      url: "/dlp/recent-exclusions",
      headers: auth(tok.agent),
      payload: {
        account_env_id: "env_wa_2",
        platform: "whatsapp",
        conversation_fingerprint_hash: "conv_b",
        message_ids: ["id_b"]
      }
    });
    const scoped = await app.inject({
      method: "GET",
      url: "/dlp/recent-exclusions?account_env_id=env_wa_2&platform=whatsapp&conversation_fingerprint_hash=conv_a",
      headers: auth(tok.agent)
    });
    expect(scoped.statusCode).toBe(200);
    const ids = (scoped.json().data.items as Array<{ message_id: string }>).map((x) => x.message_id);
    expect(ids).toEqual(["id_a"]);
  });
});
