import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { encryptJson, hashForLookup, decryptJson } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";

const createSchema = z.object({
  source_term: z.string().min(1).max(500),
  target_term: z.string().min(1).max(500),
  source_lang: z.string().min(2).max(16),
  target_lang: z.string().min(2).max(16),
  category: z.string().min(1).max(64).default("general"),
  priority: z.number().int().min(0).max(100).default(0)
}).strict();

const patchSchema = z.object({
  target_term: z.string().min(1).max(500).optional(),
  category: z.string().min(1).max(64).optional(),
  priority: z.number().int().min(0).max(100).optional(),
  enabled: z.boolean().optional()
}).strict();

const listQuerySchema = z.object({
  source_lang: z.string().min(2).max(16).optional(),
  target_lang: z.string().min(2).max(16).optional(),
  category: z.string().min(1).max(64).optional(),
  enabled: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(50)
}).strict();

function safeTermRow(row: {
  id: string; sourceLang: string; targetLang: string;
  category: string; priority: number; enabled: boolean;
  createdBy: string | null; updatedBy: string | null;
  createdAt: Date; updatedAt: Date;
  sourceTermHash: string;
}) {
  return {
    id: row.id,
    source_lang: row.sourceLang,
    target_lang: row.targetLang,
    category: row.category,
    priority: row.priority,
    enabled: row.enabled,
    source_term_hash: row.sourceTermHash,
    created_by: row.createdBy,
    updated_by: row.updatedBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt
  };
}

export async function glossaryRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.get("/translation/glossary", {
    preHandler: [requireAuth, requirePermission("TRANSLATION_GLOSSARY_READ")]
  }, async (req, reply) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const q = parsed.data;
    const where = {
      tenantId: u.tenant_id,
      ...(q.source_lang ? { sourceLang: q.source_lang } : {}),
      ...(q.target_lang ? { targetLang: q.target_lang } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(q.enabled !== undefined ? { enabled: q.enabled } : {})
    };
    const [rows, total] = await Promise.all([
      prisma.translationGlossaryTerm.findMany({
        where, orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
        skip: (q.page - 1) * q.page_size, take: q.page_size
      }),
      prisma.translationGlossaryTerm.count({ where })
    ]);
    return reply.send({
      ok: true,
      data: rows.map(safeTermRow),
      pagination: { page: q.page, page_size: q.page_size, returned: rows.length, filtered_total: total },
      no_chat_text_logged: true
    });
  });

  app.post("/translation/glossary", {
    preHandler: [requireAuth, requirePermission("TRANSLATION_GLOSSARY_WRITE")]
  }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const d = parsed.data;
    const sourceTermHash = hashForLookup(d.source_term);
    const row = await prisma.translationGlossaryTerm.create({
      data: {
        tenantId: u.tenant_id,
        sourceTermHash,
        sourceTermEncrypted: encryptJson(d.source_term),
        targetTermEncrypted: encryptJson(d.target_term),
        sourceLang: d.source_lang,
        targetLang: d.target_lang,
        category: d.category,
        priority: d.priority,
        enabled: true,
        createdBy: u.sub,
        updatedBy: u.sub
      }
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType: "TRANSLATION_GLOSSARY_CREATED",
      resourceType: "translation_glossary_term", resourceIdHash: hashForLookup(row.id),
      metadata: {
        success: true,
        term_hash: sourceTermHash,
        term_category: d.category,
        source_lang: d.source_lang,
        target_lang: d.target_lang,
        no_text_logged: true,
        no_chat_text_logged: true
      },
      ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.status(201).send({ ok: true, data: safeTermRow(row) });
  });

  app.patch("/translation/glossary/:id", {
    preHandler: [requireAuth, requirePermission("TRANSLATION_GLOSSARY_WRITE")]
  }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const id = (req.params as { id?: string }).id ?? "";
    const existing = await prisma.translationGlossaryTerm.findFirst({ where: { id, tenantId: u.tenant_id } });
    if (!existing) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const d = parsed.data;
    const updateData: Record<string, unknown> = { updatedBy: u.sub };
    if (d.target_term !== undefined) updateData.targetTermEncrypted = encryptJson(d.target_term);
    if (d.category !== undefined) updateData.category = d.category;
    if (d.priority !== undefined) updateData.priority = d.priority;
    if (d.enabled !== undefined) updateData.enabled = d.enabled;
    const updated = await prisma.translationGlossaryTerm.update({ where: { id }, data: updateData });
    const actionType = d.enabled === false ? "TRANSLATION_GLOSSARY_DISABLED" : "TRANSLATION_GLOSSARY_UPDATED";
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType,
      resourceType: "translation_glossary_term", resourceIdHash: hashForLookup(id),
      metadata: {
        success: true,
        term_hash: existing.sourceTermHash,
        term_category: updated.category,
        source_lang: updated.sourceLang,
        target_lang: updated.targetLang,
        enabled: updated.enabled,
        no_text_logged: true,
        no_chat_text_logged: true
      },
      ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: safeTermRow(updated) });
  });

  // 物理删除：启停请走 PATCH enabled。DELETE 与「禁用」分离。
  app.delete("/translation/glossary/:id", {
    preHandler: [requireAuth, requirePermission("TRANSLATION_GLOSSARY_WRITE")]
  }, async (req, reply) => {
    const u = req.user!;
    const id = (req.params as { id?: string }).id ?? "";
    const existing = await prisma.translationGlossaryTerm.findFirst({ where: { id, tenantId: u.tenant_id } });
    if (!existing) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    await prisma.translationGlossaryTerm.delete({ where: { id } });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType: "TRANSLATION_GLOSSARY_DELETED",
      resourceType: "translation_glossary_term", resourceIdHash: hashForLookup(id),
      metadata: {
        success: true,
        term_hash: existing.sourceTermHash,
        term_category: existing.category,
        source_lang: existing.sourceLang,
        target_lang: existing.targetLang,
        no_text_logged: true,
        no_chat_text_logged: true
      },
      ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: { id, deleted: true } });
  });

  // Desktop client: fetch enabled glossary terms (decrypted for local use)
  app.get("/translation/glossary/rules", {
    preHandler: requireAuth
  }, async (req, reply) => {
    const u = req.user!;
    const rows = await prisma.translationGlossaryTerm.findMany({
      where: { tenantId: u.tenant_id, enabled: true },
      orderBy: [{ priority: "desc" }],
      take: 500
    });
    const rules = rows.map((row) => ({
      id: row.id,
      source_term: decryptJson<string>(row.sourceTermEncrypted),
      target_term: decryptJson<string>(row.targetTermEncrypted),
      source_lang: row.sourceLang,
      target_lang: row.targetLang,
      category: row.category,
      priority: row.priority
    }));
    return reply.send({ ok: true, data: rules, no_chat_text_logged: true });
  });
}
