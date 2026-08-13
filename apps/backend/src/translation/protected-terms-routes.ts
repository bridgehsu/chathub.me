import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { encryptJson, hashForLookup, decryptJson } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { detectSensitiveTranslationInput } from "./sanitize.js";

const MAX_REGEX_LEN = 256;

function validateRegex(pattern: string): string | null {
  if (pattern.length > MAX_REGEX_LEN) return "REGEX_TOO_LONG";
  try {
    new RegExp(pattern);
    return null;
  } catch {
    return "REGEX_INVALID";
  }
}

const createSchema = z.object({
  term: z.string().min(1).max(500),
  match_type: z.enum(["exact", "contains", "regex"]).default("exact"),
  category: z.string().min(1).max(64).default("brand")
}).strict();

const patchSchema = z.object({
  category: z.string().min(1).max(64).optional(),
  enabled: z.boolean().optional()
}).strict();

const listQuerySchema = z.object({
  category: z.string().min(1).max(64).optional(),
  enabled: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(50)
}).strict();

function safeRow(row: {
  id: string; matchType: string; category: string; enabled: boolean;
  termHash: string; termEncrypted: string;
  createdBy: string | null; updatedBy: string | null;
  createdAt: Date; updatedAt: Date;
}) {
  let term = "";
  try {
    term = decryptJson<string>(row.termEncrypted);
  } catch {
    term = "";
  }
  return {
    id: row.id,
    term,
    match_type: row.matchType,
    category: row.category,
    enabled: row.enabled,
    term_hash: row.termHash,
    created_by: row.createdBy,
    updated_by: row.updatedBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt
  };
}

export async function protectedTermsRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.get("/translation/protected-terms", {
    preHandler: [requireAuth, requirePermission("TRANSLATION_TERMS_READ")]
  }, async (req, reply) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const q = parsed.data;
    const where = {
      tenantId: u.tenant_id,
      ...(q.category ? { category: q.category } : {}),
      ...(q.enabled !== undefined ? { enabled: q.enabled } : {})
    };
    const [rows, total] = await Promise.all([
      prisma.translationProtectedTerm.findMany({
        where, orderBy: { createdAt: "desc" },
        skip: (q.page - 1) * q.page_size, take: q.page_size
      }),
      prisma.translationProtectedTerm.count({ where })
    ]);
    return reply.send({
      ok: true,
      data: rows.map(safeRow),
      pagination: { page: q.page, page_size: q.page_size, returned: rows.length, filtered_total: total },
      no_chat_text_logged: true
    });
  });

  app.post("/translation/protected-terms", {
    preHandler: [requireAuth, requirePermission("TRANSLATION_TERMS_WRITE")]
  }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const d = parsed.data;

    // 🔴 DLP 优先：敏感值不得作为 protected term
    const sensitiveType = detectSensitiveTranslationInput(d.term);
    if (sensitiveType) {
      return reply.status(400).send({
        ok: false,
        error: "sensitive_term_rejected",
        reason_code: "SENSITIVE_VALUE_CANNOT_BE_PROTECTED_TERM",
        sensitive_type: sensitiveType,
        reqId: req.id
      });
    }

    // regex 安全校验
    if (d.match_type === "regex") {
      const regexErr = validateRegex(d.term);
      if (regexErr) {
        return reply.status(400).send({ ok: false, error: "invalid_regex", reason_code: regexErr, reqId: req.id });
      }
    }

    const termHash = hashForLookup(d.term);
    const row = await prisma.translationProtectedTerm.create({
      data: {
        tenantId: u.tenant_id,
        termHash,
        termEncrypted: encryptJson(d.term),
        matchType: d.match_type,
        category: d.category,
        enabled: true,
        createdBy: u.sub,
        updatedBy: u.sub
      }
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType: "TRANSLATION_PROTECTED_TERM_CREATED",
      resourceType: "translation_protected_term", resourceIdHash: hashForLookup(row.id),
      metadata: {
        success: true,
        term_hash: termHash,
        term_category: d.category,
        match_type: d.match_type,
        no_text_logged: true,
        no_chat_text_logged: true
      },
      ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.status(201).send({ ok: true, data: safeRow(row) });
  });

  app.patch("/translation/protected-terms/:id", {
    preHandler: [requireAuth, requirePermission("TRANSLATION_TERMS_WRITE")]
  }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const id = (req.params as { id?: string }).id ?? "";
    const existing = await prisma.translationProtectedTerm.findFirst({ where: { id, tenantId: u.tenant_id } });
    if (!existing) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const d = parsed.data;
    const updateData: Record<string, unknown> = { updatedBy: u.sub };
    if (d.category !== undefined) updateData.category = d.category;
    if (d.enabled !== undefined) updateData.enabled = d.enabled;
    const updated = await prisma.translationProtectedTerm.update({ where: { id }, data: updateData });
    const actionType = d.enabled === false ? "TRANSLATION_PROTECTED_TERM_DISABLED" : "TRANSLATION_PROTECTED_TERM_UPDATED";
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType,
      resourceType: "translation_protected_term", resourceIdHash: hashForLookup(id),
      metadata: {
        success: true,
        term_hash: existing.termHash,
        term_category: updated.category,
        enabled: updated.enabled,
        no_text_logged: true,
        no_chat_text_logged: true
      },
      ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: safeRow(updated) });
  });

  // 物理删除：启停请走 PATCH enabled。DELETE 与「禁用」分离，满足运营删除词条需求。
  app.delete("/translation/protected-terms/:id", {
    preHandler: [requireAuth, requirePermission("TRANSLATION_TERMS_WRITE")]
  }, async (req, reply) => {
    const u = req.user!;
    const id = (req.params as { id?: string }).id ?? "";
    const existing = await prisma.translationProtectedTerm.findFirst({ where: { id, tenantId: u.tenant_id } });
    if (!existing) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    await prisma.translationProtectedTerm.delete({ where: { id } });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role,
      actionType: "TRANSLATION_PROTECTED_TERM_DELETED",
      resourceType: "translation_protected_term", resourceIdHash: hashForLookup(id),
      metadata: {
        success: true,
        term_hash: existing.termHash,
        term_category: existing.category,
        match_type: existing.matchType,
        no_text_logged: true,
        no_chat_text_logged: true
      },
      ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: { id, deleted: true } });
  });

  // Desktop client: fetch enabled protected terms (decrypted for local use)
  app.get("/translation/protected-terms/rules", {
    preHandler: requireAuth
  }, async (req, reply) => {
    const u = req.user!;
    const rows = await prisma.translationProtectedTerm.findMany({
      where: { tenantId: u.tenant_id, enabled: true },
      orderBy: { createdAt: "asc" },
      take: 1000
    });
    const rules = rows.map((row) => ({
      id: row.id,
      term: decryptJson<string>(row.termEncrypted),
      match_type: row.matchType,
      category: row.category
    }));
    return reply.send({ ok: true, data: rules, no_chat_text_logged: true });
  });
}
