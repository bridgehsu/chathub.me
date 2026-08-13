import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { writeAudit } from "../common/audit.js";
import {
  AI_PROVIDERS,
  integrationSettingsDto,
  mergeIntegrationSettings,
  readIntegrationSettings,
  saveIntegrationSettings
} from "./integrations.js";

const aiProviderSchema = z.enum(AI_PROVIDERS);
const providerPatchSchema = z.object({
  api_key: z.string().min(8).max(1024).optional(),
  clear_api_key: z.boolean().optional(),
  model: z.string().min(1).max(128).optional(),
  base_url: z.string().min(1).max(512).nullable().optional(),
  command: z.string().min(1).max(128).nullable().optional()
}).strict();
const agentSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
  provider: aiProviderSchema,
  model: z.string().min(1).max(128),
  role: z.string().min(1).max(128),
  enabled: z.boolean()
}).strict();
const patchSchema = z.object({
  translation: z.object({
    google: z.object({
      api_key: z.string().min(8).max(1024).optional(),
      clear_api_key: z.boolean().optional()
    }).strict().optional(),
    ai_translator: z.object({
      enabled: z.boolean().optional(),
      provider: aiProviderSchema.optional(),
      model: z.string().min(1).max(128).optional(),
      model_version: z.string().min(1).max(128).optional()
    }).strict().optional()
  }).strict().optional(),
  ai: z.object({
    active_provider: aiProviderSchema.optional(),
    providers: z.object({
      openai: providerPatchSchema.optional(),
      claude_code: providerPatchSchema.optional(),
      anthropic: providerPatchSchema.optional(),
      custom: providerPatchSchema.optional()
    }).strict().optional(),
    multi_agent: z.object({
      enabled: z.boolean().optional(),
      strategy: z.enum(["sequential", "parallel", "supervisor"]).optional(),
      agents: z.array(agentSchema).max(12).optional()
    }).strict().optional()
  }).strict().optional()
}).strict();

function countChangedSections(body: unknown): number {
  if (!body || typeof body !== "object") return 0;
  const p = body as Record<string, unknown>;
  let count = 0;
  if (p.translation) count += 1;
  if (p.ai) count += 1;
  return count;
}

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.get("/settings/integrations", { preHandler: [requireAuth, requirePermission("SETTINGS_READ")] }, async (req, reply) => {
    const u = req.user!;
    const settings = await readIntegrationSettings(prisma, u.tenant_id);
    return reply.send({ ok: true, data: integrationSettingsDto(settings) });
  });

  app.patch("/settings/integrations", { preHandler: [requireAuth, requirePermission("SETTINGS_UPDATE")] }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const current = await readIntegrationSettings(prisma, u.tenant_id);
    const next = mergeIntegrationSettings(current, parsed.data);
    await saveIntegrationSettings(prisma, u.tenant_id, u.sub, next);
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "SYSTEM_SETTING_UPDATED",
      resourceType: "system_setting",
      reasonCode: "INTEGRATION_SETTINGS_UPDATED",
      metadata: {
        success: true,
        reason_code: "INTEGRATION_SETTINGS_UPDATED",
        action: "update",
        settings_keys: ["translation", "ai"],
        updated_setting_count: countChangedSections(parsed.data),
        translation_provider: "google",
        translation_engine: next.translation.ai_translator.enabled ? "ai_translation" : "google",
        translation_model: next.translation.ai_translator.model,
        model_version: next.translation.ai_translator.model_version,
        active_provider: next.ai.active_provider,
        multi_agent_enabled: next.ai.multi_agent.enabled,
        agent_count: next.ai.multi_agent.agents.length,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true,
        no_token_logged: true,
        no_password_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: integrationSettingsDto(next) });
  });
}
