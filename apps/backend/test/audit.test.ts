import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 41).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 43).toString("base64");
process.env.HX_JWT_SECRET = "audit-test-secret-audit-test-secret-123456";
process.env.DATABASE_URL = "file:./test-audit.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
const userIds: Record<string, string> = {};
const tok: Record<string, string> = {};
const PW = "Secret123!pass";
const UA = "AuditPlainAgent/1.0";

async function mkUser(username: string, role: string, tId = tenantId) {
  const { hashPassword } = await import("../src/auth/password.js");
  const user = await prisma.user.create({ data: { tenantId: tId, username, role, status: "active", passwordHash: await hashPassword(PW) } });
  userIds[username] = user.id;
  return user;
}

const auth = (t: string) => ({ authorization: `Bearer ${t}`, "user-agent": UA });
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", headers: { "user-agent": UA }, payload: { username, password: PW } })).json().data?.access as string;

async function postAudit(token: string, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/audit/events", headers: auth(token), payload });
}

beforeAll(async () => {
  resetSqliteDatabase("test-audit.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const t = await prisma.tenant.create({ data: { name: "AuditTenant" } });
  tenantId = t.id;
  const other = await prisma.tenant.create({ data: { name: "OtherTenant" } });
  await seedPermissions(prisma);
  await mkUser("admin", "Admin");
  await mkUser("manager", "Manager");
  await mkUser("agent", "Agent");
  await mkUser("agent2", "Agent");
  await mkUser("outsider", "Admin", other.id);

  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  for (const n of ["admin", "manager", "agent", "agent2", "outsider"]) tok[n] = await login(n);
});

afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

describe("M4.6 Audit API create + encryption", () => {
  it("1/3/4/14/17. authenticated user writes metadata-only audit; DB stores encrypted metadata and hashed request metadata", async () => {
    const r = await postAudit(tok.agent, {
      action_type: "SEND_GUARD_BLOCKED_NO_SEND",
      resource_type: "send_guard",
      resource_id_hash: "resource_hash_send_guard_001",
      reason_code: "DLP_MATCH",
      platform: "whatsapp",
      account_env_id: "acct_env_test",
      conversation_fingerprint_hash: "conv_hash_test_001",
      message_fingerprint_hash: "msg_hash_test_001",
      metadata: {
        severity: "high",
        sensitive_types: ["PHONE"],
        counts: { PHONE: 1 },
        no_chat_text_logged: true,
        no_sensitive_value_logged: true
      }
    });
    expect(r.statusCode).toBe(201);
    const row = await prisma.auditLog.findUnique({ where: { id: r.json().data.id } });
    expect(row?.metadataEncrypted).toBeTruthy();
    expect(row!.metadataEncrypted!).not.toContain("whatsapp");
    expect(row!.metadataEncrypted!).not.toContain("high");
    expect(row!.ipHash).toBeTruthy();
    expect(row!.ipHash).not.toBe("127.0.0.1");
    expect(row!.userAgentHash).toBeTruthy();
    expect(row!.userAgentHash).not.toContain(UA);
    const { decryptJson } = await import("../src/common/utils/encryption.js");
    const meta = decryptJson<Record<string, unknown>>(row!.metadataEncrypted!);
    expect(meta).toMatchObject({ platform: "whatsapp", severity: "high", no_chat_text_logged: true });
  });

  it("2. no token POST /audit/events returns 401", async () => {
    const r = await app.inject({ method: "POST", url: "/audit/events", payload: { action_type: "AUTH_LOGOUT", metadata: { success: true } } });
    expect(r.statusCode).toBe(401);
  });
});

describe("M4.6 Audit metadata rejection", () => {
  it("5. forbidden message_text key returns 400 and writes metadata-only rejection audit", async () => {
    const r = await postAudit(tok.agent, { action_type: "AUTH_LOGOUT", metadata: { message_text: "blocked synthetic text" } });
    expect(r.statusCode).toBe(400);
    expect(r.body).not.toContain("blocked synthetic text");
    const rejected = await prisma.auditLog.findFirst({ where: { actionType: "AUDIT_METADATA_REJECTED" }, orderBy: { createdAt: "desc" } });
    expect(rejected?.reasonCode).toBe("FORBIDDEN_METADATA_KEY");
    expect(rejected?.metadataEncrypted).not.toContain("blocked synthetic text");
  });

  it("6/7/8/15/16. sensitive strings in allowed metadata fields are rejected and never echoed", async () => {
    const cases = [
      ["phone", "prefix +60123456789"],
      ["email", "prefix test@example.invalid"],
      ["bank", "prefix 4111 1111 1111 1111"],
      ["crypto", "prefix 0x52908400098527886E0F7030069857D2E4169EE7"],
      ["mnemonic", "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"]
    ];
    for (const [, value] of cases) {
      const r = await postAudit(tok.agent, { action_type: "AUTH_LOGOUT", metadata: { reason_code: value } });
      expect(r.statusCode).toBe(400);
      expect(r.body).not.toContain(value);
    }
    const logs = await app.inject({ method: "GET", url: "/audit/logs?action_type=AUDIT_METADATA_REJECTED", headers: auth(tok.admin) });
    expect(logs.statusCode).toBe(200);
    expect(logs.body).not.toContain("60123456789");
    expect(logs.body).not.toContain("example.invalid");
    expect(logs.body).not.toContain("4111");
    expect(logs.body).not.toContain("0x529084");
    expect(logs.body).not.toContain("abandon abandon");
    expect(logs.body).not.toContain("metadataEncrypted");
  });
});

describe("M4.6 Audit RBAC filtering", () => {
  it("9/10/11. Admin and Manager can see tenant logs; Agent only sees self", async () => {
    await postAudit(tok.manager, { action_type: "VISIBLE_REDACTION_ENABLED", resource_type: "visible_redaction", platform: "whatsapp", metadata: { no_chat_text_logged: true, severity: "medium" } });
    await postAudit(tok.agent2, { action_type: "AUTH_LOGOUT", resource_type: "auth", metadata: { success: true, no_chat_text_logged: true } });

    const admin = await app.inject({ method: "GET", url: "/audit/logs?page_size=100", headers: auth(tok.admin) });
    expect(admin.statusCode).toBe(200);
    const adminRows = admin.json().data as Array<{ user_id: string | null }>;
    expect(adminRows.some((row) => row.user_id === userIds.agent)).toBe(true);
    expect(adminRows.some((row) => row.user_id === userIds.manager)).toBe(true);
    expect(adminRows.every((row) => row.user_id !== userIds.outsider)).toBe(true);

    const manager = await app.inject({ method: "GET", url: "/audit/logs?page_size=100", headers: auth(tok.manager) });
    expect(manager.statusCode).toBe(200);
    expect((manager.json().data as Array<{ user_id: string | null }>).some((row) => row.user_id === userIds.agent)).toBe(true);

    const agent = await app.inject({ method: "GET", url: "/audit/logs?page_size=100", headers: auth(tok.agent) });
    expect(agent.statusCode).toBe(200);
    expect((agent.json().data as Array<{ user_id: string | null }>).every((row) => row.user_id === userIds.agent)).toBe(true);
  });

  it("12/13. Agent querying another user's audit is denied and audited", async () => {
    const r = await app.inject({ method: "GET", url: `/audit/logs?user_id=${userIds.manager}`, headers: auth(tok.agent) });
    expect(r.statusCode).toBe(403);
    const denied = await prisma.auditLog.findFirst({ where: { actionType: "PERMISSION_DENIED", reasonCode: "AUDIT_OTHER_USER_DENIED" }, orderBy: { createdAt: "desc" } });
    expect(denied?.userId).toBe(userIds.agent);
    expect(denied?.metadataEncrypted).not.toContain(userIds.manager);
  });

  it("GET filters by action_type, platform, severity, role, user_id, resource_type and reason_code", async () => {
    const r = await app.inject({
      method: "GET",
      url: `/audit/logs?action_type=SEND_GUARD_BLOCKED_NO_SEND&platform=whatsapp&severity=high&role=Agent&user_id=${userIds.agent}&resource_type=send_guard&reason_code=DLP_MATCH`,
      headers: auth(tok.admin)
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.length).toBeGreaterThanOrEqual(1);
    expect(r.json().data[0].metadata_summary).toMatchObject({ severity: "high", platform: "whatsapp" });
  });
});

describe("M4.6 Audit supported action types and no delete API", () => {
  it("18. audit logs do not expose DELETE API", async () => {
    const r = await app.inject({ method: "DELETE", url: "/audit/logs", headers: auth(tok.admin) });
    expect(r.statusCode).toBe(404);
  });

  it("19/20. DLP, Send Guard, Recent Message DLP, Visible Redaction and AI action types can write metadata-only events", async () => {
    const actions = [
      "DLP_LEVEL_1_CHAT_LOCKED",
      "DLP_LEVEL_2_REPLACED",
      "DLP_LEVEL_3_ALERT_ONLY",
      "DLP_POLICY_CREATED",
      "DLP_POLICY_UPDATED",
      "DLP_POLICY_ENABLED",
      "DLP_POLICY_DISABLED",
      "DLP_ALERT_ACKED",
      "SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER",
      "SEND_GUARD_POST_SEND_LEAK_DETECTED",
      "RECENT_MESSAGE_DLP_LOCKED",
      "RECENT_MESSAGE_DLP_NUMERIC_WORD_DETECTED",
      "RECENT_MESSAGE_DLP_MIXED_SEQUENCE_DETECTED",
      "VISIBLE_REDACTION_AUTO_APPLIED",
      "BUBBLE_REPLACEMENT_RESCAN",
      "AI_CONTENT_SENT_METADATA_ONLY"
    ];
    for (const action_type of actions) {
      const r = await postAudit(tok.agent, {
        action_type,
        resource_type: "metadata_only_event",
        platform: "whatsapp",
        metadata: { success: true, no_chat_text_logged: true, no_sensitive_value_logged: true, sensitive_types: ["PHONE"], counts: { PHONE: 1 } }
      });
      expect(r.statusCode).toBe(201);
    }
  });
});
