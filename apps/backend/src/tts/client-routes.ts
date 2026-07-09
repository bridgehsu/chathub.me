import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { listAvailableTemplatesForUser } from "./service/template.service.js";
import { generateTtsAudio } from "./service/generate.service.js";
import { createVoiceCloneFromSamples, listVoiceClonesForUser } from "./service/voice-clone.service.js";
import { TTSError } from "./provider/index.js";
import { TTS_LANGUAGES } from "./utils/constants.js";
import { requestPublicBaseUrl } from "./utils/public-url.js";

const generateSchema = z.object({
  templateId: z.string().min(1),
  language: z.enum(TTS_LANGUAGES),
  text: z.string().min(1).max(1000),
  chatId: z.string().max(128).optional(),
  autoSend: z.boolean().optional()
}).strict();

/** 聊天端 TTS 路由（/tts/*） */
export async function ttsClientRoutes(app: FastifyInstance): Promise<void> {
  app.get("/tts/templates", { preHandler: [requireAuth, requirePermission("TTS_USE")] }, async (req, reply) => {
    const prisma = getPrisma();
    const items = await listAvailableTemplatesForUser(
      prisma,
      req.user!.tenant_id,
      req.user!.sub,
      req.user!.role
    );
    return reply.send({ ok: true, data: items });
  });

  app.get("/tts/voice-clones", { preHandler: [requireAuth, requirePermission("TTS_USE")] }, async (req, reply) => {
    const prisma = getPrisma();
    const items = await listVoiceClonesForUser(prisma, req.user!.tenant_id, req.user!.sub);
    return reply.send({ ok: true, data: items });
  });

  app.post("/tts/voice-clone", { preHandler: [requireAuth, requirePermission("TTS_USE")] }, async (req, reply) => {
    const prisma = getPrisma();
    const samples: Array<{ buffer: Buffer; filename: string; mimetype: string }> = [];
    let voiceName = "";
    let language: "zh" | "en" = "zh";
    let consentConfirmed = false;
    let durationSec: number | undefined;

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
        samples
      });
      return reply.status(201).send({ ok: true, data: result });
    } catch (e) {
      if (e instanceof TTSError) {
        return reply.status(e.statusCode).send({ ok: false, error: e.code, message: e.message });
      }
      throw e;
    }
  });

  app.post("/tts/generate", { preHandler: [requireAuth, requirePermission("TTS_USE")] }, async (req, reply) => {
    const body = generateSchema.parse(req.body);
    const prisma = getPrisma();
    try {
      const result = await generateTtsAudio(prisma, {
        tenantId: req.user!.tenant_id,
        userId: req.user!.sub,
        role: req.user!.role,
        templateId: body.templateId,
        language: body.language,
        text: body.text,
        chatId: body.chatId,
        autoSend: body.autoSend,
        baseUrl: requestPublicBaseUrl(req)
      });
      return reply.send({ ok: true, data: result });
    } catch (e) {
      if (e instanceof TTSError) {
        return reply.status(e.statusCode).send({ ok: false, error: e.code, message: e.message });
      }
      throw e;
    }
  });
}
