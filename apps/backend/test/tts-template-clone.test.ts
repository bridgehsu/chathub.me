import { describe, expect, it, beforeAll, afterAll } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";
import {
  assertTemplateUsable,
  listAvailableTemplatesForUser,
  saveTemplateAccounts,
  setTemplateStatus,
  updateTemplate,
  VoiceCloneTemplateError
} from "../src/tts/service/template.service.js";
import { createApiKey } from "../src/tts/service/api-key.service.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 61).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 63).toString("base64");
process.env.DATABASE_URL = "file:./test-tts-template-clone.db";

let prisma: PrismaClient;
let tenantId = "";
let userId = "";
let apiKeyId = "";
let disabledApiKeyId = "";
let cloneTemplateId = "";

beforeAll(async () => {
  resetSqliteDatabase("test-tts-template-clone.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const tenant = await prisma.tenant.create({ data: { name: "TtsCloneTenant" } });
  tenantId = tenant.id;
  const user = await prisma.user.create({
    data: { tenantId, username: "agent1", role: "Agent", status: "active", passwordHash: "x" }
  });
  userId = user.id;

  const enabledKey = await createApiKey(prisma, tenantId, userId, {
    provider: "elevenlabs",
    name: "Enabled Key",
    api_key: "sk-enabled-test-key",
    enabled: true
  });
  apiKeyId = enabledKey.id;

  const disabledKey = await createApiKey(prisma, tenantId, userId, {
    provider: "elevenlabs",
    name: "Disabled Key",
    api_key: "sk-disabled-test-key",
    enabled: false
  });
  disabledApiKeyId = disabledKey.id;

  const template = await prisma.ttsTemplate.create({
    data: {
      tenantId,
      templateName: "Agent Voice",
      provider: "elevenlabs",
      apiKeyId,
      modelId: "eleven_multilingual_v2",
      voiceId: "voice-clone-1",
      voiceName: "Agent Voice",
      language: "zh",
      enabled: false,
      isVoiceClone: true,
      ownerAccountId: userId,
      createdBy: userId
    }
  });
  cloneTemplateId = template.id;

  await prisma.ttsTemplateAccount.create({
    data: {
      templateId: cloneTemplateId,
      accountId: userId,
      accountRole: "Agent",
      enabled: true
    }
  });
});

afterAll(async () => {
  await prisma?.$disconnect();
});

describe("voice clone template locks", () => {
  it("allows updating synthesis params on clone templates", async () => {
    const result = await updateTemplate(prisma, tenantId, cloneTemplateId, {
      template_name: "Renamed Clone",
      stability: 0.8,
      similarity_boost: 0.92,
      speed: 1.05
    });
    expect(result?.template_name).toBe("Renamed Clone");
    expect(result?.stability).toBe(0.8);
    expect(result?.similarity_boost).toBe(0.92);
    expect(result?.speed).toBe(1.05);
  });

  it("rejects changing voice_id on clone templates", async () => {
    await expect(
      updateTemplate(prisma, tenantId, cloneTemplateId, { voice_id: "other-voice" })
    ).rejects.toMatchObject({ code: "voice_clone_field_locked" });
  });

  it("rejects changing language on clone templates", async () => {
    await expect(
      updateTemplate(prisma, tenantId, cloneTemplateId, { language: "en" })
    ).rejects.toMatchObject({ code: "voice_clone_field_locked" });
  });

  it("ignores enabled field on clone template PUT updates", async () => {
    await prisma.ttsTemplate.update({ where: { id: cloneTemplateId }, data: { enabled: false } });
    const result = await updateTemplate(prisma, tenantId, cloneTemplateId, {
      template_name: "Still Clone",
      enabled: true
    });
    expect(result?.template_name).toBe("Still Clone");
    expect(result?.enabled).toBe(false);
  });

  it("rejects saveTemplateAccounts for unapproved clone templates", async () => {
    await expect(
      saveTemplateAccounts(prisma, tenantId, cloneTemplateId, [{ account_id: userId, enabled: true }])
    ).rejects.toMatchObject({ code: "voice_clone_not_approved" });
  });

  it("allows saveTemplateAccounts for clone templates after approval", async () => {
    await setTemplateStatus(prisma, tenantId, cloneTemplateId, true);
    const agent2 = await prisma.user.create({
      data: { tenantId, username: "agent2", role: "Agent", status: "active", passwordHash: "x" }
    });
    const agent3 = await prisma.user.create({
      data: { tenantId, username: "agent3", role: "Agent", status: "active", passwordHash: "x" }
    });
    const rows = await saveTemplateAccounts(prisma, tenantId, cloneTemplateId, [
      { account_id: userId, enabled: true },
      { account_id: agent2.id, enabled: true },
      { account_id: agent3.id, enabled: true }
    ]);
    expect(rows).toHaveLength(3);
  });

  it("rejects enable when api key is disabled", async () => {
    await prisma.ttsTemplate.update({
      where: { id: cloneTemplateId },
      data: { apiKeyId: disabledApiKeyId }
    });
    await expect(
      setTemplateStatus(prisma, tenantId, cloneTemplateId, true)
    ).rejects.toBeInstanceOf(VoiceCloneTemplateError);
    await expect(
      setTemplateStatus(prisma, tenantId, cloneTemplateId, true)
    ).rejects.toMatchObject({ code: "api_key_disabled" });
  });

  it("allows enable when api key is enabled", async () => {
    await prisma.ttsTemplate.update({
      where: { id: cloneTemplateId },
      data: { apiKeyId }
    });
    const result = await setTemplateStatus(prisma, tenantId, cloneTemplateId, true);
    expect(result?.enabled).toBe(true);
    expect(result?.is_voice_clone).toBe(true);
    expect(result?.binding_locked).toBe(false);
  });
});

describe("desktop template availability", () => {
  let sharedTemplateId = "";
  let agent2Id = "";

  beforeAll(async () => {
    const agent2 = await prisma.user.create({
      data: { tenantId, username: "agent2_avail", role: "Agent", status: "active", passwordHash: "x" }
    });
    agent2Id = agent2.id;

    const admin = await prisma.user.create({
      data: { tenantId, username: "admin_avail", role: "Admin", status: "active", passwordHash: "x" }
    });

    const shared = await prisma.ttsTemplate.create({
      data: {
        tenantId,
        templateName: "Shared Voice",
        provider: "elevenlabs",
        apiKeyId,
        modelId: "eleven_multilingual_v2",
        voiceId: "voice-shared",
        voiceName: "Shared Voice",
        language: "zh",
        enabled: true,
        createdBy: admin.id
      }
    });
    sharedTemplateId = shared.id;

    await prisma.ttsTemplateAccount.create({
      data: {
        templateId: sharedTemplateId,
        accountId: userId,
        accountRole: "Agent",
        enabled: true
      }
    });
  });

  it("lists only templates bound to the current user", async () => {
    const bound = await listAvailableTemplatesForUser(prisma, tenantId, userId, "Agent");
    expect(bound.some((t) => t.id === sharedTemplateId)).toBe(true);

    const unbound = await listAvailableTemplatesForUser(prisma, tenantId, agent2Id, "Agent");
    expect(unbound.some((t) => t.id === sharedTemplateId)).toBe(false);
  });

  it("does not bypass binding for Admin on desktop list", async () => {
    const admin = await prisma.user.findFirst({ where: { tenantId, username: "admin_avail" } });
    expect(admin).toBeTruthy();
    const items = await listAvailableTemplatesForUser(prisma, tenantId, admin!.id, "Admin");
    expect(items.some((t) => t.id === sharedTemplateId)).toBe(false);
  });

  it("does not list personal clone templates for owner without binding", async () => {
    const ownerOnly = await prisma.ttsTemplate.create({
      data: {
        tenantId,
        templateName: "Owner Only Voice",
        provider: "elevenlabs",
        apiKeyId,
        modelId: "eleven_multilingual_v2",
        voiceId: "voice-owner-only",
        voiceName: "Owner Only Voice",
        language: "zh",
        enabled: true,
        isVoiceClone: true,
        ownerAccountId: agent2Id,
        createdBy: agent2Id
      }
    });

    const items = await listAvailableTemplatesForUser(prisma, tenantId, agent2Id, "Agent");
    expect(items.some((t) => t.id === ownerOnly.id)).toBe(false);
  });

  it("rejects unbound templates for Admin without admin preview", async () => {
    const admin = await prisma.user.findFirst({ where: { tenantId, username: "admin_avail" } });
    expect(admin).toBeTruthy();
    const access = await assertTemplateUsable(prisma, tenantId, admin!.id, "Admin", sharedTemplateId);
    expect(access.ok).toBe(false);
    if (!access.ok) expect(access.code).toBe("template_not_bound");
  });
});
