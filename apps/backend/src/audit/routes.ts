import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { decryptJson, hashForLookup } from "../common/utils/encryption.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import {
  auditMetadataSummary,
  isSupportedAuditActionType,
  sanitizeAuditMetadata,
  writeAudit
} from "../common/audit.js";

const auditEventSchema = z.object({
  action_type: z.string().min(1).max(96),
  resource_type: z.string().min(1).max(96).optional(),
  resource_id_hash: z.string().min(8).max(256).optional(),
  reason_code: z.string().min(1).max(128).optional(),
  metadata: z.record(z.unknown()).optional(),
  account_env_id: z.string().min(1).max(128).optional(),
  conversation_fingerprint_hash: z.string().min(8).max(256).optional(),
  message_fingerprint_hash: z.string().min(8).max(256).optional(),
  platform: z.string().min(1).max(64).optional()
});

const logsQuerySchema = z.object({
  action_type: z.string().optional(),
  role: z.string().optional(),
  user_id: z.string().optional(),
  resource_type: z.string().optional(),
  reason_code: z.string().optional(),
  date_from: z.string().optional(),
  date_to: z.string().optional(),
  platform: z.string().optional(),
  severity: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(50)
});

function safeDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function extractMetadataSummary(encrypted: string | null): Record<string, unknown> {
  if (!encrypted) return {};
  try {
    const meta = decryptJson<Record<string, unknown>>(encrypted);
    return auditMetadataSummary(meta);
  } catch {
    return { reason_code: "METADATA_DECRYPT_FAILED", no_chat_text_logged: true };
  }
}

export async function auditRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.post("/audit/events", { preHandler: requireAuth }, async (req, reply) => {
    const parsed = auditEventSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const body = parsed.data;
    if (!isSupportedAuditActionType(body.action_type)) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "AUDIT_METADATA_REJECTED",
        resourceType: "audit_event",
        reasonCode: "UNSUPPORTED_ACTION_TYPE",
        metadata: { success: false, reason_code: "UNSUPPORTED_ACTION_TYPE", rejected_count: 1, no_chat_text_logged: true, no_sensitive_value_logged: true },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      return reply.status(400).send({ ok: false, error: "unsupported_action_type", reqId: req.id });
    }

    const metadata = {
      ...(body.metadata ?? {}),
      ...(body.account_env_id ? { account_env_id: body.account_env_id } : {}),
      ...(body.conversation_fingerprint_hash ? { conversation_fingerprint_hash: body.conversation_fingerprint_hash } : {}),
      ...(body.message_fingerprint_hash ? { message_fingerprint_hash: body.message_fingerprint_hash } : {}),
      ...(body.platform ? { platform: body.platform } : {})
    };
    const sanitized = sanitizeAuditMetadata(metadata, { rejectUnknownKeys: true });
    if (!sanitized.ok) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "AUDIT_METADATA_REJECTED",
        resourceType: body.resource_type ?? "audit_event",
        reasonCode: sanitized.reasonCode,
        metadata: sanitized.clean,
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      return reply.status(400).send({ ok: false, error: "audit_metadata_rejected", reason_code: sanitized.reasonCode, reqId: req.id });
    }

    const created = await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: body.action_type,
      resourceType: body.resource_type ?? null,
      resourceIdHash: body.resource_id_hash ?? null,
      reasonCode: body.reason_code ?? null,
      metadata: sanitized.clean,
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.status(201).send({ ok: true, data: { id: created.id } });
  });

  app.get("/audit/logs", { preHandler: [requireAuth, requirePermission("AUDIT_READ")] }, async (req, reply) => {
    const parsed = logsQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const q = parsed.data;

    if (u.role === "Agent" && q.user_id && q.user_id !== u.sub) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "PERMISSION_DENIED",
        resourceType: "audit_log",
        resourceIdHash: hashForLookup(q.user_id),
        reasonCode: "AUDIT_OTHER_USER_DENIED",
        metadata: { success: false, reason_code: "AUDIT_OTHER_USER_DENIED", no_chat_text_logged: true, no_sensitive_value_logged: true },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    }

    const createdAt: { gte?: Date; lte?: Date } = {};
    const from = safeDate(q.date_from);
    const to = safeDate(q.date_to);
    if (from) createdAt.gte = from;
    if (to) createdAt.lte = to;
    const where = {
      tenantId: u.tenant_id,
      ...(u.role === "Agent" ? { userId: u.sub } : {}),
      ...(q.user_id && u.role !== "Agent" ? { userId: q.user_id } : {}),
      ...(q.role ? { role: q.role } : {}),
      ...(q.action_type ? { actionType: q.action_type } : {}),
      ...(q.resource_type ? { resourceType: q.resource_type } : {}),
      ...(q.reason_code ? { reasonCode: q.reason_code } : {}),
      ...(Object.keys(createdAt).length ? { createdAt } : {})
    };

    const rows = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: Math.min(1000, q.page * q.page_size + 200)
    });
    const filtered = rows
      .map((row) => ({ row, summary: extractMetadataSummary(row.metadataEncrypted) }))
      .filter(({ summary }) => !q.platform || summary.platform === q.platform)
      .filter(({ summary }) => !q.severity || summary.severity === q.severity);
    const start = (q.page - 1) * q.page_size;
    const data = filtered.slice(start, start + q.page_size).map(({ row, summary }) => ({
      id: row.id,
      created_at: row.createdAt,
      user_id: row.userId,
      role: row.role,
      action_type: row.actionType,
      resource_type: row.resourceType,
      resource_id_hash: row.resourceIdHash,
      reason_code: row.reasonCode,
      platform: typeof summary.platform === "string" ? summary.platform : null,
      metadata_summary: summary,
      ip_hash: row.ipHash,
      user_agent_hash: row.userAgentHash
    }));

    return reply.send({
      ok: true,
      data,
      pagination: { page: q.page, page_size: q.page_size, returned: data.length, filtered_total: filtered.length }
    });
  });
}
