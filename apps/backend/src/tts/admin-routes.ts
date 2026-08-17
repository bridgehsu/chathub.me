import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { writeAudit } from "../common/audit.js";
import {
  createApiKey,
  deleteApiKey,
  listApiKeys,
  resolveDecryptedApiKey,
  setApiKeyStatus,
  updateApiKey
} from "./service/api-key.service.js";
import {
  createTemplate,
  deleteTemplate,
  getTemplate,
  listBindableAccounts,
  listTemplateAccounts,
  listTemplates,
  removeTemplateAccount,
  saveTemplateAccounts,
  setTemplateStatus,
  updateTemplate,
  VoiceCloneTemplateError
} from "./service/template.service.js";
import { generateTtsAudio } from "./service/generate.service.js";
import { listElevenLabsVoices } from "./service/voice.service.js";
import { cleanupTestAudio } from "./utils/storage.js";
import { listApiKeysUsageSummary, getApiKeyUsage } from "./service/usage.service.js";
import { TTS_LANGUAGES, TTS_PROVIDERS, TTS_DEFAULT_MODEL_ID, TTS_DEFAULT_OUTPUT_FORMAT } from "./utils/constants.js";
import { TTSError } from "./provider/index.js";
import { createVoiceCloneFromSamples } from "./service/voice-clone.service.js";
import { requestPublicBaseUrl } from "./utils/public-url.js";

const providerSchema = z.enum(TTS_PROVIDERS);
const languageSchema = z.enum(TTS_LANGUAGES);

const createApiKeySchema = z.object({
  provider: providerSchema.default("elevenlabs"),
  name: z.string().min(1).max(64),
  api_key: z.string().min(8).max(512),
  remark: z.string().max(256).nullable().optional(),
  enabled: z.boolean().optional()
}).strict();

const updateApiKeySchema = z.object({
  name: z.string().min(1).max(64).optional(),
  api_key: z.string().min(8).max(512).optional(),
  remark: z.string().max(256).nullable().optional(),
  enabled: z.boolean().optional()
}).strict();

const templateBodySchema = z.object({
  template_name: z.string().min(1).max(64),
  provider: providerSchema.default("elevenlabs"),
  api_key_id: z.string().min(1),
  model_id: z.string().min(1).max(128).default(TTS_DEFAULT_MODEL_ID),
  voice_id: z.string().min(1).max(128),
  voice_name: z.string().min(1).max(128),
  language: languageSchema,
  stability: z.number().min(0).max(1).optional(),
  similarity_boost: z.number().min(0).max(1).optional(),
  style: z.number().min(0).max(1).optional(),
  speed: z.number().min(0.5).max(2).optional(),
  output_format: z.string().min(1).max(64).default(TTS_DEFAULT_OUTPUT_FORMAT),
  enabled: z.boolean().optional(),
  remark: z.string().max(256).nullable().optional()
}).strict();

const bindAccountsSchema = z.object({
  accounts: z.array(z.object({
    account_id: z.string().min(1),
    enabled: z.boolean().optional()
  })).max(500)
}).strict();

const testGenerateSchema = z.object({
  text: z.string().min(1).max(1000),
  language: languageSchema.optional()
}).strict();

function templateServiceErrorReply(reply: { status: (code: number) => { send: (body: unknown) => unknown } }, err: unknown) {
  if (err instanceof VoiceCloneTemplateError) {
    const status = err.code === "voice_clone_template_locked" || err.code === "voice_clone_field_locked" || err.code === "voice_clone_not_approved" ? 403
      : err.code === "api_key_not_found" || err.code === "api_key_disabled" ? 400
        : 400;
    return reply.status(status).send({ ok: false, error: err.code, message: err.message });
  }
  return null;
}

/** 后台 TTS 管理路由（/admin/tts/*） */
export async function ttsAdminRoutes(app: FastifyInstance): Promise<void> {
  const readGuard = [requireAuth, requirePermission("TTS_SETTINGS_READ")] as const;
  const writeGuard = [requireAuth, requirePermission("TTS_SETTINGS_WRITE")] as const;

  app.get("/admin/tts/api-keys", { preHandler: [...readGuard] }, async (req, reply) => {
    const prisma = getPrisma();
    return reply.send({ ok: true, data: await listApiKeys(prisma, req.user!.tenant_id) });
  });

  app.get("/admin/tts/api-keys/usage", { preHandler: [...readGuard] }, async (req, reply) => {
    const q = z.object({
      include_platform: z.enum(["true", "false"]).optional()
    }).safeParse(req.query);
    const includePlatform = q.success && q.data.include_platform === "true";
    const prisma = getPrisma();
    const data = await listApiKeysUsageSummary(prisma, req.user!.tenant_id, { includePlatform });
    return reply.send({ ok: true, data });
  });

  app.get("/admin/tts/api-keys/:id/usage", { preHandler: [...readGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = z.object({
      include_platform: z.enum(["true", "false"]).optional()
    }).safeParse(req.query);
    const includePlatform = q.success && q.data.include_platform !== "false";
    const prisma = getPrisma();
    const data = await getApiKeyUsage(prisma, req.user!.tenant_id, id, { includePlatform });
    if (!data) return reply.status(404).send({ ok: false, error: "not_found" });
    return reply.send({ ok: true, data });
  });

  app.post("/admin/tts/api-keys", { preHandler: [...writeGuard] }, async (req, reply) => {
    const body = createApiKeySchema.parse(req.body);
    const prisma = getPrisma();
    const item = await createApiKey(prisma, req.user!.tenant_id, req.user!.sub, body);
    await writeAudit(prisma, {
      tenantId: req.user!.tenant_id,
      userId: req.user!.sub,
      role: req.user!.role,
      actionType: "TTS_API_KEY_CREATED",
      resourceType: "tts_api_key",
      reasonCode: "admin_create",
      metadata: { provider: body.provider, no_key_plaintext_logged: true }
    });
    return reply.status(201).send({ ok: true, data: item });
  });

  app.put("/admin/tts/api-keys/:id", { preHandler: [...writeGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = updateApiKeySchema.parse(req.body);
    const prisma = getPrisma();
    const item = await updateApiKey(prisma, req.user!.tenant_id, id, body);
    if (!item) return reply.status(404).send({ ok: false, error: "not_found" });
    return reply.send({ ok: true, data: item });
  });

  app.delete("/admin/tts/api-keys/:id", { preHandler: [...writeGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const prisma = getPrisma();
    const ok = await deleteApiKey(prisma, req.user!.tenant_id, id);
    if (!ok) return reply.status(404).send({ ok: false, error: "not_found" });
    return reply.send({ ok: true, data: { id, deleted: true } });
  });

  app.patch("/admin/tts/api-keys/:id/status", { preHandler: [...writeGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    const prisma = getPrisma();
    const item = await setApiKeyStatus(prisma, req.user!.tenant_id, id, body.enabled);
    if (!item) return reply.status(404).send({ ok: false, error: "not_found" });
    return reply.send({ ok: true, data: item });
  });

  app.get("/admin/tts/api-keys/:id/voices", { preHandler: [...readGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const prisma = getPrisma();
    const apiKey = await resolveDecryptedApiKey(prisma, req.user!.tenant_id, id);
    if (!apiKey) return reply.status(404).send({ ok: false, error: "api_key_not_found", message: "API Key 不存在或未启用" });
    try {
      const voices = await listElevenLabsVoices(apiKey);
      return reply.send({ ok: true, data: voices });
    } catch (e) {
      if (e instanceof TTSError) {
        return reply.status(e.statusCode).send({ ok: false, error: e.code, message: e.message });
      }
      throw e;
    }
  });

  app.get("/admin/tts/templates", { preHandler: [...readGuard] }, async (req, reply) => {
    const prisma = getPrisma();
    return reply.send({ ok: true, data: await listTemplates(prisma, req.user!.tenant_id) });
  });

  app.post("/admin/tts/templates", { preHandler: [...writeGuard] }, async (req, reply) => {
    const body = templateBodySchema.parse(req.body);
    const prisma = getPrisma();
    try {
      const item = await createTemplate(prisma, req.user!.tenant_id, req.user!.sub, body);
      return reply.status(201).send({ ok: true, data: item });
    } catch (e) {
      if (e instanceof Error && e.message === "api_key_not_found") {
        return reply.status(400).send({ ok: false, error: "api_key_not_found" });
      }
      throw e;
    }
  });

  app.get("/admin/tts/templates/:id", { preHandler: [...readGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const prisma = getPrisma();
    const item = await getTemplate(prisma, req.user!.tenant_id, id);
    if (!item) return reply.status(404).send({ ok: false, error: "not_found" });
    return reply.send({ ok: true, data: item });
  });

  app.put("/admin/tts/templates/:id", { preHandler: [...writeGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = templateBodySchema.partial().parse(req.body);
    const prisma = getPrisma();
    try {
      const item = await updateTemplate(prisma, req.user!.tenant_id, id, body);
      if (!item) return reply.status(404).send({ ok: false, error: "not_found" });
      return reply.send({ ok: true, data: item });
    } catch (e) {
      const locked = templateServiceErrorReply(reply, e);
      if (locked) return locked;
      if (e instanceof Error && e.message === "api_key_not_found") {
        return reply.status(400).send({ ok: false, error: "api_key_not_found" });
      }
      throw e;
    }
  });

  app.delete("/admin/tts/templates/:id", { preHandler: [...writeGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const prisma = getPrisma();
    const ok = await deleteTemplate(prisma, req.user!.tenant_id, id);
    if (!ok) return reply.status(404).send({ ok: false, error: "not_found" });
    return reply.send({ ok: true, data: { id, deleted: true } });
  });

  app.patch("/admin/tts/templates/:id/status", { preHandler: [...writeGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    const prisma = getPrisma();
    try {
      const item = await setTemplateStatus(prisma, req.user!.tenant_id, id, body.enabled);
      if (!item) return reply.status(404).send({ ok: false, error: "not_found" });
      return reply.send({ ok: true, data: item });
    } catch (e) {
      const locked = templateServiceErrorReply(reply, e);
      if (locked) return locked;
      throw e;
    }
  });

  app.get("/admin/tts/templates/:id/accounts", { preHandler: [...readGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const prisma = getPrisma();
    const items = await listTemplateAccounts(prisma, req.user!.tenant_id, id);
    if (!items) return reply.status(404).send({ ok: false, error: "not_found" });
    return reply.send({ ok: true, data: items });
  });

  app.post("/admin/tts/templates/:id/accounts", { preHandler: [...writeGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = bindAccountsSchema.parse(req.body);
    const prisma = getPrisma();
    try {
      const items = await saveTemplateAccounts(prisma, req.user!.tenant_id, id, body.accounts);
      if (!items) return reply.status(404).send({ ok: false, error: "not_found" });
      return reply.send({ ok: true, data: items });
    } catch (e) {
      const locked = templateServiceErrorReply(reply, e);
      if (locked) return locked;
      throw e;
    }
  });

  app.delete("/admin/tts/templates/:id/accounts/:accountId", { preHandler: [...writeGuard] }, async (req, reply) => {
    const { id, accountId } = req.params as { id: string; accountId: string };
    const prisma = getPrisma();
    try {
      const ok = await removeTemplateAccount(prisma, req.user!.tenant_id, id, accountId);
      if (!ok) return reply.status(404).send({ ok: false, error: "not_found" });
      return reply.send({ ok: true, data: { template_id: id, account_id: accountId, removed: true } });
    } catch (e) {
      const locked = templateServiceErrorReply(reply, e);
      if (locked) return locked;
      throw e;
    }
  });

  app.get("/admin/tts/accounts", { preHandler: [...readGuard] }, async (req, reply) => {
    const prisma = getPrisma();
    return reply.send({ ok: true, data: await listBindableAccounts(prisma, req.user!.tenant_id) });
  });

  app.post("/admin/tts/templates/:id/test", { preHandler: [...writeGuard] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = testGenerateSchema.parse(req.body);
    const prisma = getPrisma();
    const template = await getTemplate(prisma, req.user!.tenant_id, id);
    if (!template) return reply.status(404).send({ ok: false, error: "not_found" });
    const language = (body.language ?? template.language) as "zh" | "en";
    try {
      const result = await generateTtsAudio(prisma, {
        tenantId: req.user!.tenant_id,
        userId: req.user!.sub,
        role: req.user!.role,
        templateId: id,
        language,
        text: body.text,
        baseUrl: requestPublicBaseUrl(req),
        testMode: true
      });
      return reply.send({ ok: true, data: result });
    } catch (e) {
      if (e instanceof TTSError) {
        return reply.status(e.statusCode).send({ ok: false, error: e.code, message: e.message });
      }
      throw e;
    }
  });

  app.post("/admin/tts/cleanup-test-audio", { preHandler: [...writeGuard] }, async (_req, reply) => {
    const removed = cleanupTestAudio(24);
    return reply.send({ ok: true, data: { removed } });
  });

  app.post("/admin/tts/voice-clone", { preHandler: [...writeGuard] }, async (req, reply) => {
    const prisma = getPrisma();
    const samples: Array<{ buffer: Buffer; filename: string; mimetype: string }> = [];
    let voiceName = "";
    let language: "zh" | "en" = "zh";
    let consentConfirmed = false;
    let durationSec: number | undefined;
    let apiKeyId: string | undefined;

    try {
      for await (const part of req.parts()) {
        if (part.type === "file") {
          const buffer = await part.toBuffer();
          samples.push({
            buffer,
            filename: part.filename || "sample.webm",
            mimetype: part.mimetype || "audio/webm"
          });
        } else if (part.fieldname === "voice_name") {
          voiceName = String(part.value ?? "");
        } else if (part.fieldname === "language") {
          const lang = String(part.value ?? "zh");
          if (lang === "zh" || lang === "en") language = lang;
        } else if (part.fieldname === "consent_confirmed") {
          consentConfirmed = String(part.value ?? "") === "true";
        } else if (part.fieldname === "duration_sec") {
          const n = Number(part.value);
          if (Number.isFinite(n) && n > 0) durationSec = n;
        } else if (part.fieldname === "api_key_id") {
          const id = String(part.value ?? "").trim();
          if (id) apiKeyId = id;
        }
      }

      const result = await createVoiceCloneFromSamples(prisma, {
        tenantId: req.user!.tenant_id,
        userId: req.user!.sub,
        role: req.user!.role,
        voiceName,
        language,
        consentConfirmed,
        durationSec,
        samples,
        apiKeyId,
        source: "admin"
      });

      await writeAudit(prisma, {
        tenantId: req.user!.tenant_id,
        userId: req.user!.sub,
        role: req.user!.role,
        actionType: "TTS_VOICE_CLONE_CREATED",
        resourceType: "tts_template",
        reasonCode: "admin_record",
        metadata: {
          template_id: result.template_id,
          clone_id: result.clone_id,
          sample_count: samples.length,
          no_chat_text_logged: true
        }
      });

      return reply.status(201).send({ ok: true, data: result });
    } catch (e) {
      if (e instanceof TTSError) {
        return reply.status(e.statusCode).send({ ok: false, error: e.code, message: e.message });
      }
      throw e;
    }
  });
}
