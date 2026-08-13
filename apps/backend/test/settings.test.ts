import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 61).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 63).toString("base64");
process.env.HX_JWT_SECRET = "settings-test-secret-settings-test-secret";
process.env.DATABASE_URL = "file:./test-settings.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let tenantId = "";
const tok: Record<string, string> = {};
const PW = "Secret123!pass";

async function mkUser(username: string, role: string) {
  const { hashPassword } = await import("../src/auth/password.js");
  return prisma.user.create({ data: { tenantId, username, role, status: "active", passwordHash: await hashPassword(PW) } });
}

const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data?.access as string;

beforeAll(async () => {
  resetSqliteDatabase("test-settings.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  const tenant = await prisma.tenant.create({ data: { name: "SettingsTenant" } });
  tenantId = tenant.id;
  await seedPermissions(prisma);
  await mkUser("admin", "Admin");
  await mkUser("manager", "Manager");
  await mkUser("agent", "Agent");
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  for (const name of ["admin", "manager", "agent"]) tok[name] = await login(name);
});

beforeEach(() => {
  delete process.env.GOOGLE_TRANSLATE_API_KEY;
});

afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

describe("integration settings API", () => {
  it("requires auth", async () => {
    const r = await app.inject({ method: "GET", url: "/settings/integrations" });
    expect(r.statusCode).toBe(401);
  });

  it("Admin can read defaults without secret plaintext", async () => {
    const r = await app.inject({ method: "GET", url: "/settings/integrations", headers: auth(tok.admin) });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.translation.google.configured).toBe(false);
    expect(r.json().data.translation.ai_translator).toMatchObject({ provider: "openai", model_version: "stable" });
    expect(r.json().data.safety).toMatchObject({ no_key_plaintext_returned: true, encrypted_at_rest: true });
    expect(r.body).not.toMatch(/api_key|fake-google|sk-/i);
  });

  it("Admin updates Google, AI providers and multi-agent config; DB stores encrypted value only", async () => {
    const googleKey = "fake-google-key-for-settings-tests";
    const openAiKey = "fake-openai-key-for-settings-tests";
    const r = await app.inject({
      method: "PATCH",
      url: "/settings/integrations",
      headers: auth(tok.admin),
      payload: {
        translation: {
          google: { api_key: googleKey },
          ai_translator: { enabled: true, provider: "openai", model: "gpt-test", model_version: "quality" }
        },
        ai: {
          active_provider: "openai",
          providers: { openai: { api_key: openAiKey, model: "gpt-test" }, claude_code: { model: "claude-code-test", command: "claude" } },
          multi_agent: {
            enabled: true,
            strategy: "supervisor",
            agents: [{ id: "a1", name: "Safety", provider: "claude_code", model: "claude-code-test", role: "safety_review", enabled: true }]
          }
        }
      }
    });
    expect(r.statusCode).toBe(200);
    const body = r.json().data;
    expect(body.translation.google.configured).toBe(true);
    expect(body.translation.ai_translator).toMatchObject({ enabled: true, provider: "openai", model: "gpt-test", model_version: "quality" });
    expect(body.ai.providers.openai.configured).toBe(true);
    expect(body.ai.providers.claude_code.model).toBe("claude-code-test");
    expect(body.ai.multi_agent.enabled).toBe(true);
    expect(r.body).not.toContain(googleKey);
    expect(r.body).not.toContain(openAiKey);

    const row = await prisma.systemSetting.findUnique({ where: { tenantId_key: { tenantId, key: "integrations.translation_ai" } } });
    expect(row?.valueEncrypted).toBeTruthy();
    expect(row!.valueEncrypted).not.toContain(googleKey);
    expect(row!.valueEncrypted).not.toContain(openAiKey);
    const { decryptJson } = await import("../src/common/utils/encryption.js");
    const decrypted = decryptJson<Record<string, unknown>>(row!.valueEncrypted);
    expect(JSON.stringify(decrypted)).toContain(googleKey);
    expect(JSON.stringify(decrypted)).toContain(openAiKey);

    const audit = await prisma.auditLog.findFirst({ where: { actionType: "SYSTEM_SETTING_UPDATED" }, orderBy: { createdAt: "desc" } });
    expect(audit?.metadataEncrypted).toBeTruthy();
    expect(audit!.metadataEncrypted!).not.toContain(googleKey);
    expect(audit!.metadataEncrypted!).not.toContain(openAiKey);
    const meta = decryptJson<Record<string, unknown>>(audit!.metadataEncrypted!);
    expect(meta).toMatchObject({ translation_engine: "ai_translation", translation_model: "gpt-test", model_version: "quality" });
  });

  it("Manager can read settings, Agent cannot update and the denial is audited", async () => {
    const managerRead = await app.inject({ method: "GET", url: "/settings/integrations", headers: auth(tok.manager) });
    expect(managerRead.statusCode).toBe(200);
    const agentPatch = await app.inject({
      method: "PATCH",
      url: "/settings/integrations",
      headers: auth(tok.agent),
      payload: { ai: { active_provider: "claude_code" } }
    });
    expect(agentPatch.statusCode).toBe(403);
    const denied = await prisma.auditLog.findFirst({ where: { actionType: "PERMISSION_DENIED", reasonCode: "CAP_SETTINGS_UPDATE" }, orderBy: { createdAt: "desc" } });
    expect(denied).toBeTruthy();
    expect(denied!.metadataEncrypted).not.toMatch(/key|password|token/i);
  });

  it("clear flags remove saved provider keys without returning plaintext", async () => {
    const r = await app.inject({
      method: "PATCH",
      url: "/settings/integrations",
      headers: auth(tok.admin),
      payload: { translation: { google: { clear_api_key: true } }, ai: { providers: { openai: { clear_api_key: true } } } }
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.translation.google.configured).toBe(false);
    expect(r.json().data.ai.providers.openai.configured).toBe(false);
    expect(r.body).not.toMatch(/fake-google|fake-openai/i);
  });
});
