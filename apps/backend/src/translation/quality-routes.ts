import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { encryptJson, hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { containsForbiddenTranslationField } from "./sanitize.js";

/** 桌面端 fingerprint：允许 tg_msg_/tg_conv_/含 hash/纯 hex 等 opaque id（绝不含聊天原文）。 */
const safeHashSchema = z
  .string()
  .min(8)
  .max(256)
  .regex(/^(?:[A-Za-z0-9_-]*hash[A-Za-z0-9_-]*|[a-f0-9]{16,128}|tg_(?:msg|conv)(?:_hash)?_[A-Za-z0-9_-]+|[A-Za-z0-9][A-Za-z0-9_-]{7,255})$/i)
  .optional();

const qualityEventSchema = z.object({
  provider: z.string().min(1).max(64),
  direction: z.enum(["inbound", "outbound_preview"]),
  source_lang: z.string().min(2).max(16).optional(),
  target_lang: z.string().min(2).max(16),
  message_fingerprint_hash: safeHashSchema,
  conversation_fingerprint_hash: safeHashSchema,
  score: z.number().int().min(0).max(100),
  quality_flags: z.array(z.string().max(64)).max(20).default([]),
  blocked_term_ids: z.array(z.string().max(128)).max(20).default([]),
  protected_term_missing_ids: z.array(z.string().max(128)).max(20).default([]),
  no_chat_text_logged: z.literal(true)
}).strict();

const statsQuerySchema = z.object({
  date_from: z.string().optional(),
  date_to: z.string().optional(),
  provider: z.string().optional()
}).strict();

function safeDate(s?: string): Date | undefined {
  if (!s) return undefined;
  const d = new Date(s);
  return isNaN(d.getTime()) ? undefined : d;
}

export async function qualityRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.post("/translation/quality-events", {
    preHandler: requireAuth
  }, async (req, reply) => {
    if (containsForbiddenTranslationField(req.body)) {
      return reply.status(400).send({ ok: false, error: "forbidden_field", reqId: req.id });
    }
    const parsed = qualityEventSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const d = parsed.data;

    const metadataToEncrypt = {
      score: d.score,
      quality_flags: d.quality_flags,
      provider: d.provider,
      direction: d.direction,
      source_lang: d.source_lang ?? null,
      target_lang: d.target_lang,
      blocked_term_ids: d.blocked_term_ids,
      protected_term_missing_ids: d.protected_term_missing_ids,
      no_chat_text_logged: true
    };

    const row = await prisma.translationQualityEvent.create({
      data: {
        tenantId: u.tenant_id,
        userId: u.sub,
        provider: d.provider,
        direction: d.direction,
        sourceLang: d.source_lang ?? null,
        targetLang: d.target_lang,
        messageFingerprintHash: d.message_fingerprint_hash ?? null,
        conversationFingerprintHash: d.conversation_fingerprint_hash ?? null,
        score: d.score,
        qualityFlags: JSON.stringify(d.quality_flags),
        metadataEncrypted: encryptJson(metadataToEncrypt)
      }
    });

    if (d.score < 70 || d.quality_flags.includes("BLOCKED_TERM_DETECTED")) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id, userId: u.sub, role: u.role,
        actionType: d.quality_flags.includes("BLOCKED_TERM_DETECTED")
          ? "TRANSLATION_BLOCKED_TERM_DETECTED"
          : "TRANSLATION_LOW_QUALITY_DETECTED",
        resourceType: "translation_quality_event", resourceIdHash: hashForLookup(row.id),
        metadata: {
          success: true,
          score: d.score,
          quality_flags: d.quality_flags,
          provider: d.provider,
          direction: d.direction,
          source_lang: d.source_lang,
          target_lang: d.target_lang,
          message_fingerprint_hash: d.message_fingerprint_hash,
          no_text_logged: true,
          no_chat_text_logged: true
        },
        ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
    }

    return reply.status(201).send({
      ok: true,
      data: {
        id: row.id,
        score: row.score,
        quality_flags: d.quality_flags,
        no_chat_text_logged: true
      }
    });
  });

  app.get("/translation/quality-stats", {
    preHandler: [requireAuth, requirePermission("TRANSLATION_QUALITY_READ")]
  }, async (req, reply) => {
    const parsed = statsQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const q = parsed.data;
    const dateFrom = safeDate(q.date_from);
    const dateTo = safeDate(q.date_to);

    const where = {
      tenantId: u.tenant_id,
      ...(q.provider ? { provider: q.provider } : {}),
      ...(dateFrom || dateTo ? {
        createdAt: {
          ...(dateFrom ? { gte: dateFrom } : {}),
          ...(dateTo ? { lte: dateTo } : {})
        }
      } : {})
    };

    const rows = await prisma.translationQualityEvent.findMany({
      where,
      select: { score: true, qualityFlags: true, provider: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 10000
    });

    const totalEvents = rows.length;
    const lowQualityCount = rows.filter((r) => r.score < 70).length;
    const avgScore = totalEvents > 0 ? Math.round(rows.reduce((s, r) => s + r.score, 0) / totalEvents) : 100;

    let blockedTermHits = 0;
    let protectedTermMissingCount = 0;
    const providerScores: Record<string, { total: number; sum: number }> = {};

    for (const r of rows) {
      const flags: string[] = (() => {
        try { return JSON.parse(r.qualityFlags) as string[]; } catch { return []; }
      })();
      if (flags.includes("BLOCKED_TERM_DETECTED")) blockedTermHits++;
      if (flags.includes("PROTECTED_TERM_MISSING")) protectedTermMissingCount++;
      if (!providerScores[r.provider]) providerScores[r.provider] = { total: 0, sum: 0 };
      providerScores[r.provider].total++;
      providerScores[r.provider].sum += r.score;
    }

    const providerBreakdown: Record<string, { count: number; avg_score: number }> = {};
    for (const [prov, { total, sum }] of Object.entries(providerScores)) {
      providerBreakdown[prov] = { count: total, avg_score: Math.round(sum / total) };
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    // 今日统计独立查库，避免受全局 take:10000 / 日期筛选影响而漏计
    const todayWhere = { tenantId: u.tenant_id, createdAt: { gte: todayStart }, ...(q.provider ? { provider: q.provider } : {}) };
    const todayRows = await prisma.translationQualityEvent.findMany({
      where: todayWhere,
      select: { score: true, qualityFlags: true },
      take: 20000
    });
    const todayCounts = {
      total: todayRows.length,
      low_quality: todayRows.filter((r) => r.score < 70).length,
      blocked_term_hits: todayRows.filter((r) => {
        try {
          return (JSON.parse(r.qualityFlags) as string[]).includes("BLOCKED_TERM_DETECTED");
        } catch {
          return false;
        }
      }).length
    };

    return reply.send({
      ok: true,
      data: {
        total_events: totalEvents,
        low_quality_count: lowQualityCount,
        avg_score: avgScore,
        blocked_term_hits: blockedTermHits,
        protected_term_missing_count: protectedTermMissingCount,
        provider_breakdown: providerBreakdown,
        today_counts: todayCounts,
        no_chat_text_logged: true,
        no_translation_text_stored: true
      }
    });
  });
}
