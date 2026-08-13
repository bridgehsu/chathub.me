import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { writeAudit } from "../common/audit.js";
import {
  CUSTOMER_PROFILE_PLATFORMS,
  conversationRefOf,
  emptyProfileFields,
  encryptConversationId,
  encryptPeerName,
  profileFieldsToRowData,
  rowToDto
} from "./service.js";

const bad = (reply: FastifyReply, req: FastifyRequest) =>
  reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });

const profileFieldsSchema = z
  .object({
    name: z.string().max(128).optional(),
    region: z.string().max(128).optional(),
    language: z.string().max(128).optional(),
    phone_masked: z.string().max(64).optional(),
    email_masked: z.string().max(128).optional(),
    summary: z.string().max(4000).optional(),
    tags: z.array(z.string().max(64)).max(32).optional(),
    recharge_history_placeholder: z.string().max(512).optional(),
    source: z.string().max(256).optional(),
    risk: z.string().max(2000).optional(),
    ai_summary: z.string().max(4000).optional(),
    follow_ups: z.array(z.string().max(512)).max(50).optional(),
    agent_note: z.string().max(4000).optional()
  })
  .strict();

const lookupSchema = z
  .object({
    env_id: z.string().min(1).max(64),
    platform: z.enum(CUSTOMER_PROFILE_PLATFORMS),
    conversation_id: z.string().min(1).max(256)
  })
  .strict();

const upsertSchema = lookupSchema
  .extend({
    peer_name: z.string().max(128).nullish(),
    ...profileFieldsSchema.shape
  })
  .strip();

const listSchema = z
  .object({
    platform: z.enum(CUSTOMER_PROFILE_PLATFORMS).optional(),
    env_id: z.string().min(1).max(64).optional(),
    q: z.string().max(128).optional(),
    page: z.coerce.number().int().min(1).default(1),
    page_size: z.coerce.number().int().min(1).max(100).default(20)
  })
  .strict();

const aiInitSchema = lookupSchema.extend({ peer_name: z.string().max(128).optional() }).strict();

export async function customerProfileRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  async function loadUsernames(ids: string[]): Promise<Map<string, string | null>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const rows = await prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, username: true }
    });
    return new Map(rows.map((r) => [r.id, r.username]));
  }

  app.get(
    "/customer-profiles",
    { preHandler: [requireAuth, requirePermission("CUSTOMER_PROFILE_READ")] },
    async (req, reply) => {
      const parsed = listSchema.safeParse(req.query);
      if (!parsed.success) return bad(reply, req);
      const u = req.user!;
      const { platform, env_id, q, page, page_size } = parsed.data;
      const where: Record<string, unknown> = { tenantId: u.tenant_id };
      if (platform) where.platform = platform;
      if (env_id) where.envId = env_id;
      if (q?.trim()) {
        const needle = q.trim();
        where.OR = [
          { name: { contains: needle } },
          { region: { contains: needle } },
          { summary: { contains: needle } },
          { source: { contains: needle } },
          { agentNote: { contains: needle } }
        ];
      }
      const skip = (page - 1) * page_size;
      const [rows, total] = await Promise.all([
        prisma.customerProfile.findMany({
          where,
          orderBy: { updatedAt: "desc" },
          skip,
          take: page_size
        }),
        prisma.customerProfile.count({ where })
      ]);
      const usernameById = await loadUsernames(rows.map((r) => r.updatedByUserId || ""));
      return reply.send({
        ok: true,
        data: {
          rows: rows.map((row) => rowToDto(row, { usernameById, maskConversation: true })),
          pagination: { page, page_size, total }
        }
      });
    }
  );

  app.get(
    "/customer-profiles/lookup",
    { preHandler: [requireAuth, requirePermission("CUSTOMER_PROFILE_READ")] },
    async (req, reply) => {
      const parsed = lookupSchema.safeParse(req.query);
      if (!parsed.success) return bad(reply, req);
      const u = req.user!;
      const { env_id, platform, conversation_id } = parsed.data;
      const conversationRef = conversationRefOf(conversation_id);
      const row = await prisma.customerProfile.findFirst({
        where: { tenantId: u.tenant_id, envId: env_id, platform, conversationRef }
      });
      if (!row) {
        return reply.send({
          ok: true,
          data: {
            exists: false,
            profile: {
              env_id,
              platform,
              conversation_id,
              peer_name: null,
              ...emptyProfileFields(),
              ai_init_status: "none",
              ai_init_at: null
            }
          }
        });
      }
      const usernameById = await loadUsernames([row.updatedByUserId || ""]);
      return reply.send({
        ok: true,
        data: {
          exists: true,
          profile: rowToDto(row, { usernameById })
        }
      });
    }
  );

  app.put(
    "/customer-profiles/upsert",
    { preHandler: [requireAuth, requirePermission("CUSTOMER_PROFILE_WRITE")] },
    async (req, reply) => {
      const parsed = upsertSchema.safeParse(req.body);
      if (!parsed.success) return bad(reply, req);
      const u = req.user!;
      const d = parsed.data;
      const conversationRef = conversationRefOf(d.conversation_id);
      const fieldData = profileFieldsToRowData(d);
      const existing = await prisma.customerProfile.findFirst({
        where: {
          tenantId: u.tenant_id,
          envId: d.env_id,
          platform: d.platform,
          conversationRef
        }
      });
      const aiInitStatus =
        existing?.aiInitStatus === "done" ? "manual" : existing?.aiInitStatus === "manual" ? "manual" : "manual";
      const saved = existing
        ? await prisma.customerProfile.update({
            where: { id: existing.id },
            data: {
              ...fieldData,
              peerNameEnc: encryptPeerName(d.peer_name),
              aiInitStatus,
              updatedByUserId: u.sub
            }
          })
        : await prisma.customerProfile.create({
            data: {
              tenantId: u.tenant_id,
              envId: d.env_id,
              platform: d.platform,
              conversationRef,
              conversationIdEnc: encryptConversationId(d.conversation_id),
              peerNameEnc: encryptPeerName(d.peer_name),
              ...fieldData,
              aiInitStatus: "manual",
              updatedByUserId: u.sub
            }
          });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: existing ? "CUSTOMER_PROFILE_UPDATED" : "CUSTOMER_PROFILE_CREATED",
        resourceType: "customer_profile",
        resourceId: saved.id,
        metadata: {
          success: true,
          profile_id: saved.id,
          account_env_id: d.env_id,
          platform: d.platform,
          conversation_ref: conversationRef,
          ai_init_status: saved.aiInitStatus,
          no_chat_text_logged: true
        },
        ip: req.ip,
        userAgent: String(req.headers["user-agent"] ?? "")
      });
      const usernameById = await loadUsernames([saved.updatedByUserId || ""]);
      return reply.send({ ok: true, data: rowToDto(saved, { usernameById }) });
    }
  );

  /** AI 初始化预留：接入后写入 ai_init_payload_enc 并将 ai_init_status=pending→done。 */
  app.post(
    "/customer-profiles/ai-init",
    { preHandler: [requireAuth, requirePermission("CUSTOMER_PROFILE_WRITE")] },
    async (req, reply) => {
      const parsed = aiInitSchema.safeParse(req.body);
      if (!parsed.success) return bad(reply, req);
      return reply.status(501).send({
        ok: false,
        error: "ai_not_enabled",
        reqId: req.id,
        data: {
          reserved: true,
          planned_flow: ["ai_init_base_profile", "manual_calibration"],
          env_id: parsed.data.env_id,
          platform: parsed.data.platform,
          conversation_id: parsed.data.conversation_id
        }
      });
    }
  );

  // 静态路径（lookup/upsert/ai-init）注册后再挂 :id，避免把 lookup 当成 id。
  app.get(
    "/customer-profiles/:id",
    { preHandler: [requireAuth, requirePermission("CUSTOMER_PROFILE_DETAIL_READ")] },
    async (req, reply) => {
      const id = String((req.params as { id?: string }).id || "").trim();
      if (!id) return bad(reply, req);
      const u = req.user!;
      const row = await prisma.customerProfile.findFirst({
        where: { id, tenantId: u.tenant_id }
      });
      if (!row) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "CUSTOMER_PROFILE_VIEWED",
        resourceType: "customer_profile",
        resourceId: row.id,
        metadata: {
          success: true,
          profile_id: row.id,
          account_env_id: row.envId,
          platform: row.platform,
          conversation_ref: row.conversationRef,
          no_chat_text_logged: true
        },
        ip: req.ip,
        userAgent: String(req.headers["user-agent"] ?? "")
      });
      const usernameById = await loadUsernames([row.updatedByUserId || ""]);
      return reply.send({
        ok: true,
        data: rowToDto(row, { usernameById, maskConversation: true })
      });
    }
  );
}
