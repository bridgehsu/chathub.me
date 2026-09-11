import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";
import {
  mergeDlpModelReviewSettings,
  dlpModelReviewSettingsDto,
  resolveModelReviewEndpoint
} from "../src/dlp/model-review-settings.js";
import { buildAgentReviewBody, buildModelReviewTriggerText } from "../src/dlp/model-review.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 31).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 33).toString("base64");
process.env.HX_JWT_SECRET = "dlp-model-review-test-secret-1234567890";
process.env.DATABASE_URL = "file:./test-dlp-model-review.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId: string;
const PW = "Secret123!pass";
const tok: Record<string, string> = {};

async function mkUser(username: string, role: string) {
  const { hashPassword } = await import("../src/auth/password.js");
  return prisma.user.create({
    data: { tenantId, username, role, status: "active", passwordHash: await hashPassword(PW) }
  });
}
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data
    ?.access as string;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

describe("DLP model-review settings helpers", () => {
  it("merge keeps encrypted key unless cleared or replaced", () => {
    const current = {
      enabled: false,
      endpoint_url: "http://192.168.1.200:8092",
      api_key: "secret-key",
      default_region: "CN"
    };
    const merged = mergeDlpModelReviewSettings(current, { enabled: true, default_region: "us" });
    expect(merged.enabled).toBe(true);
    expect(merged.api_key).toBe("secret-key");
    expect(merged.default_region).toBe("US");
    const cleared = mergeDlpModelReviewSettings(merged, { clear_api_key: true });
    expect(cleared.api_key).toBeUndefined();
  });

  it("dto never returns plaintext api_key", () => {
    const dto = dlpModelReviewSettingsDto({
      enabled: true,
      endpoint_url: "http://agent:8092",
      api_key: "plaintext-never",
      default_region: "CN"
    });
    expect(dto.api_key_configured).toBe(true);
    expect(JSON.stringify(dto)).not.toContain("plaintext-never");
  });

  it("resolveModelReviewEndpoint appends /v1/review", () => {
    expect(
      resolveModelReviewEndpoint({
        enabled: true,
        endpoint_url: "http://192.168.1.200:8092/",
        default_region: "CN"
      })
    ).toBe("http://192.168.1.200:8092/v1/review");
    expect(
      resolveModelReviewEndpoint({
        enabled: true,
        endpoint_url: "http://192.168.1.200:8092/v1/review",
        default_region: "CN"
      })
    ).toBe("http://192.168.1.200:8092/v1/review");
  });

  it("buildAgentReviewBody caps history at 10", () => {
    const hist = Array.from({ length: 12 }, (_, i) => ({
      message_id: `m${i}`,
      conversation_id: "c1",
      sender_id: "u1",
      text: `t${i}`,
      sent_at: "2026-09-10T12:00:00+08:00"
    }));
    const body = buildAgentReviewBody(
      { enabled: true, endpoint_url: "http://x", default_region: "CN" },
      hist[11],
      hist.slice(0, 11)
    );
    expect(body.history).toHaveLength(10);
    expect(body.default_region).toBe("CN");
  });

  it("buildModelReviewTriggerText includes history and draft", () => {
    const text = buildModelReviewTriggerText(
      {
        message_id: "cur",
        conversation_id: "c1",
        sender_id: "u1",
        text: "后四位 0123",
        sent_at: "2026-09-10T12:00:20+08:00"
      },
      [
        {
          message_id: "m1",
          conversation_id: "c1",
          sender_id: "u1",
          text: "WhatsApp +1 202 555",
          sent_at: "2026-09-10T12:00:00+08:00"
        }
      ]
    );
    expect(text).toContain("[已发送1] WhatsApp +1 202 555");
    expect(text).toContain("[阻止发送] 后四位 0123");
  });
});

describe("DLP model-review API", () => {
  beforeAll(async () => {
    resetSqliteDatabase("test-dlp-model-review.db");
    const { PrismaClient } = await import("@prisma/client");
    prisma = new PrismaClient();
    const { seedPermissions } = await import("../src/rbac/permissions.js");
    const { seedDlpPolicies } = await import("../src/dlp/seed.js");
    const t = await prisma.tenant.create({ data: { name: "T-MR" } });
    tenantId = t.id;
    await seedPermissions(prisma);
    await seedDlpPolicies(prisma, tenantId);
    await mkUser("admin", "Admin");
    await mkUser("agent", "Agent");
    const { buildServer } = await import("../src/server.js");
    const { loadConfig } = await import("../src/common/config.js");
    app = await buildServer(loadConfig());
    await app.ready();
    tok.admin = await login("admin");
    tok.agent = await login("agent");
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it("Admin can save settings without returning api_key plaintext", async () => {
    const put = await app.inject({
      method: "PUT",
      url: "/dlp/model-review/settings",
      headers: auth(tok.admin),
      payload: {
        enabled: true,
        endpoint_url: "http://192.168.1.200:8092",
        api_key: "agent-secret-key",
        default_region: "CN"
      }
    });
    expect(put.statusCode).toBe(200);
    const data = put.json().data;
    expect(data.enabled).toBe(true);
    expect(data.api_key_configured).toBe(true);
    expect(data.api_key).toBeUndefined();
    expect(JSON.stringify(data)).not.toContain("agent-secret-key");
  });

  it("Agent can read runtime enabled flag only", async () => {
    const r = await app.inject({
      method: "GET",
      url: "/dlp/model-review/runtime",
      headers: auth(tok.agent)
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.enabled).toBe(true);
    expect(r.json().data.endpoint_url).toBeUndefined();
  });

  it("Agent cannot read full settings", async () => {
    const r = await app.inject({
      method: "GET",
      url: "/dlp/model-review/settings",
      headers: auth(tok.agent)
    });
    expect(r.statusCode).toBe(403);
  });

  it("disabled skip returns low without calling agent", async () => {
    await app.inject({
      method: "PATCH",
      url: "/dlp/model-review/settings",
      headers: auth(tok.admin),
      payload: { enabled: false }
    });
    const spy = vi.spyOn(globalThis, "fetch");
    const r = await app.inject({
      method: "POST",
      url: "/dlp/model-review",
      headers: auth(tok.agent),
      payload: {
        platform: "whatsapp",
        message: {
          message_id: "m2",
          conversation_id: "c1",
          sender_id: "u1",
          text: "后四位 0123",
          sent_at: "2026-09-10T12:00:20+08:00"
        },
        history: []
      }
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.skipped).toBe(true);
    expect(r.json().data.risk_level).toBe("low");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("enabled high risk creates alert + session lock", async () => {
    await app.inject({
      method: "PATCH",
      url: "/dlp/model-review/settings",
      headers: auth(tok.admin),
      payload: {
        enabled: true,
        endpoint_url: "http://192.168.1.200:8092",
        api_key: "agent-secret-key"
      }
    });
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        risk_level: "high",
        message: "高风险",
        reasons: ["可重建为疑似电话号码"],
        model_status: "succeeded",
        degraded: false
      })
    } as Response);
    const r = await app.inject({
      method: "POST",
      url: "/dlp/model-review",
      headers: auth(tok.agent),
      payload: {
        platform: "whatsapp",
        rule_ids: ["seed_l1_recent10_numeric"],
        digit_unit_count: 12,
        risk_hash: "risk-high-1",
        message: {
          message_id: "m2",
          conversation_id: "c1",
          sender_id: "u1",
          text: "后四位 0123",
          sent_at: "2026-09-10T12:00:20+08:00"
        },
        history: [
          {
            message_id: "m1",
            conversation_id: "c1",
            sender_id: "u1",
            text: "WhatsApp +1 202 555",
            sent_at: "2026-09-10T12:00:00+08:00"
          }
        ]
      }
    });
    spy.mockRestore();
    expect(r.statusCode).toBe(200);
    const data = r.json().data;
    expect(data.skipped).toBe(false);
    expect(data.risk_level).toBe("high");
    expect(data.locked).toBe(true);
    expect(data.alert_id).toBeTruthy();
    expect(data.reasons[0]).toContain("电话");

    const alert = await prisma.dlpAlert.findUnique({ where: { id: data.alert_id } });
    expect(alert).toBeTruthy();
    const { decryptJson } = await import("../src/common/utils/encryption.js");
    const meta = decryptJson<Record<string, unknown>>(alert!.metadataEncrypted);
    expect(meta.reason_code).toBe("ai_model_review");
    expect(meta.ai_risk_level).toBe("high");
    expect(Array.isArray(meta.ai_reasons)).toBe(true);
    expect(String(meta.trigger_text || "")).toContain("[已发送1] WhatsApp +1 202 555");
    expect(String(meta.trigger_text || "")).toContain("[阻止发送] 后四位 0123");

    const lock = await prisma.dlpSessionLock.findFirst({
      where: { tenantId, userId: (await prisma.user.findFirst({ where: { username: "agent" } }))!.id, status: "locked" }
    });
    expect(lock).toBeTruthy();
  });

  it("enabled low risk creates alert only (no lock) with full trigger history", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        risk_level: "low",
        message: "低风险",
        reasons: ["普通回复"],
        model_status: "succeeded",
        degraded: false
      })
    } as Response);
    const agent = await prisma.user.findFirst({ where: { username: "agent" } });
    await prisma.dlpSessionLock.updateMany({
      where: { tenantId, userId: agent!.id, status: "locked" },
      data: { status: "unlocked", unlockedAt: new Date() }
    });
    const r = await app.inject({
      method: "POST",
      url: "/dlp/model-review",
      headers: auth(tok.agent),
      payload: {
        platform: "telegram",
        risk_hash: "risk-low-1",
        message: {
          message_id: "m9",
          conversation_id: "c9",
          sender_id: "u9",
          text: "谢谢",
          sent_at: "2026-09-10T12:00:20+08:00"
        },
        history: [
          {
            message_id: "m8",
            conversation_id: "c9",
            sender_id: "u9",
            text: "前半段 123456",
            sent_at: "2026-09-10T12:00:00+08:00"
          }
        ]
      }
    });
    spy.mockRestore();
    expect(r.statusCode).toBe(200);
    expect(r.json().data.risk_level).toBe("low");
    expect(r.json().data.locked).toBe(false);
    const locks = await prisma.dlpSessionLock.count({
      where: { tenantId, userId: agent!.id, status: "locked" }
    });
    expect(locks).toBe(0);
    const alert = await prisma.dlpAlert.findUnique({ where: { id: r.json().data.alert_id } });
    const { decryptJson } = await import("../src/common/utils/encryption.js");
    const meta = decryptJson<Record<string, unknown>>(alert!.metadataEncrypted);
    expect(String(meta.trigger_text || "")).toContain("[已发送1] 前半段 123456");
    expect(String(meta.trigger_text || "")).toContain("[阻止发送] 谢谢");
    const excl = await prisma.dlpRecentExclusion.count({
      where: { tenantId, userId: agent!.id, platform: "telegram", messageId: "prior-m8" }
    });
    // 无 pending ids 时不应误写；带 pending 的用例见下
    expect(excl).toBe(0);
  });

  it("low risk with pending exclusion ids persists them", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        risk_level: "low",
        message: "低风险",
        reasons: ["普通回复"],
        model_status: "succeeded",
        degraded: false
      })
    } as Response);
    const agent = await prisma.user.findFirst({ where: { username: "agent" } });
    const r = await app.inject({
      method: "POST",
      url: "/dlp/model-review",
      headers: auth(tok.agent),
      payload: {
        platform: "whatsapp",
        account_env_id: "env-ai-low-excl",
        conversation_fingerprint_hash: "conv-ai-low",
        risk_hash: "risk-low-excl-1",
        pending_exclusion_message_ids: ["MSG_A", "MSG_B"],
        message: {
          message_id: "m-draft",
          conversation_id: "c-excl",
          sender_id: "u-excl",
          text: "尾号 99",
          sent_at: "2026-09-10T12:00:20+08:00"
        },
        history: [
          {
            message_id: "m-hist",
            conversation_id: "c-excl",
            sender_id: "u-excl",
            text: "前缀 12345678",
            sent_at: "2026-09-10T12:00:00+08:00"
          }
        ]
      }
    });
    spy.mockRestore();
    expect(r.statusCode).toBe(200);
    expect(r.json().data.locked).toBe(false);
    const rows = await prisma.dlpRecentExclusion.findMany({
      where: { tenantId, userId: agent!.id, accountEnvId: "env-ai-low-excl" },
      select: { messageId: true }
    });
    const ids = rows.map((x) => x.messageId).sort();
    expect(ids).toEqual(["MSG_A", "MSG_B"]);
  });
});
