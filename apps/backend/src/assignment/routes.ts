import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { encryptJson, decryptJson, hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";

/*
 * MVP10 客服顺序分配 · 来源追踪。
 * - 分配策略存 SystemSetting("assignment.strategy")；顺序游标按范围键存 AssignmentState。
 * - 客户号/链接敏感：HMAC 去重 + AES 加密原文；列表脱敏，原文经 /customers/:id/identity（SENSITIVE_VIEW）+审计。
 * - operator/来源 用于留痕；分配记录复用 AuditLog（ASSIGNMENT_ASSIGNED / ASSIGNMENT_REASSIGNED）。
 */

const PLATFORMS = ["whatsapp", "telegram", "instagram", "other"] as const;
const STRATEGY_KEY = "assignment.strategy";

interface Strategy {
  mode: "round_robin";
  scope: "env" | "team";
  skip_offline: boolean;
  per_platform: boolean;
}
const DEFAULT_STRATEGY: Strategy = { mode: "round_robin", scope: "env", skip_offline: false, per_platform: false };

const strategySchema = z
  .object({
    mode: z.literal("round_robin").default("round_robin"),
    scope: z.enum(["env", "team"]).default("env"),
    skip_offline: z.boolean().default(false),
    per_platform: z.boolean().default(false)
  })
  .strict();
const intakeSchema = z
  .object({
    platform: z.enum(PLATFORMS),
    source: z.string().min(1).max(64),
    external_ref: z.string().min(1).max(512),
    display_name: z.string().min(1).max(128).optional(),
    origin_link_ref: z.string().min(1).max(512).optional(),
    env_id: z.string().min(1).max(64).optional()
  })
  .strict();
const reassignSchema = z
  .object({
    customer_id: z.string().min(1).max(64),
    to_user_id: z.string().min(1).max(64),
    reason_code: z.string().min(1).max(64)
  })
  .strict();

const bad = (reply: FastifyReply, req: FastifyRequest) =>
  reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";

function maskRef(platform: string, ref: string): string {
  const tail = ref.length > 4 ? ref.slice(-4) : ref;
  return `${platform.slice(0, 2)}:•••${tail}`;
}
function maskName(name: string | null): string | null {
  if (!name) return null;
  return name.slice(0, 1) + "***";
}

export async function assignmentRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  async function readStrategy(tenantId: string): Promise<Strategy> {
    const row = await prisma.systemSetting.findUnique({ where: { tenantId_key: { tenantId, key: STRATEGY_KEY } } });
    if (!row) return DEFAULT_STRATEGY;
    try {
      return { ...DEFAULT_STRATEGY, ...decryptJson<Partial<Strategy>>(row.valueEncrypted) };
    } catch {
      return DEFAULT_STRATEGY;
    }
  }

  function scopeKeyOf(s: Strategy, envId: string | undefined, platform: string): string {
    const base = s.scope === "env" ? `env:${envId ?? "none"}` : "team:none";
    return s.per_platform ? `${base}:pf:${platform}` : base;
  }

  /** 解析分配池：本租户在岗 Agent（按创建序，保证轮询确定性）；scope=env 时优先该环境的 owner/assignee；skip_offline 过滤离线。 */
  async function resolvePool(tenantId: string, s: Strategy, envId: string | undefined): Promise<string[]> {
    const agents = await prisma.user.findMany({
      where: { tenantId, role: "Agent", status: "active" },
      select: { id: true },
      orderBy: { createdAt: "asc" }
    });
    let ids = agents.map((a) => a.id);
    if (s.scope === "env" && envId) {
      const env = await prisma.accountEnv.findFirst({ where: { id: envId, tenantId } });
      if (env) {
        const envPool = [env.ownerUserId, env.assignedUserId].filter((x): x is string => !!x);
        const narrowed = ids.filter((id) => envPool.includes(id));
        if (narrowed.length) ids = narrowed;
      }
    }
    if (s.skip_offline && ids.length) {
      const online = new Set(
        (await prisma.userPresence.findMany({ where: { userId: { in: ids }, status: "online" }, select: { userId: true } })).map(
          (p) => p.userId
        )
      );
      ids = ids.filter((id) => online.has(id));
    }
    return ids;
  }

  /** 顺序取下一个客服；池空返回 null（不强制分配离线/无人）。 */
  async function pickNext(tenantId: string, s: Strategy, envId: string | undefined, platform: string): Promise<string | null> {
    const pool = await resolvePool(tenantId, s, envId);
    if (pool.length === 0) return null;
    const scopeKey = scopeKeyOf(s, envId, platform);
    return prisma.$transaction(async (tx) => {
      const st = await tx.assignmentState.upsert({
        where: { tenantId_scopeKey: { tenantId, scopeKey } },
        create: { tenantId, scopeKey, cursor: 0 },
        update: {}
      });
      const idx = ((st.cursor % pool.length) + pool.length) % pool.length;
      await tx.assignmentState.update({ where: { tenantId_scopeKey: { tenantId, scopeKey } }, data: { cursor: st.cursor + 1 } });
      return pool[idx];
    });
  }

  // ── 分配策略 ──
  app.get("/assignment/config", { preHandler: [requireAuth, requirePermission("ASSIGNMENT_READ")] }, async (req, reply) => {
    return reply.send({ ok: true, data: await readStrategy(req.user!.tenant_id) });
  });

  app.put("/assignment/config", { preHandler: [requireAuth, requirePermission("ASSIGNMENT_WRITE")] }, async (req, reply) => {
    const parsed = strategySchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    await prisma.systemSetting.upsert({
      where: { tenantId_key: { tenantId: u.tenant_id, key: STRATEGY_KEY } },
      create: { tenantId: u.tenant_id, key: STRATEGY_KEY, valueEncrypted: encryptJson(parsed.data), updatedBy: u.sub },
      update: { valueEncrypted: encryptJson(parsed.data), updatedBy: u.sub }
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ASSIGNMENT_RULE_UPDATED",
      resourceType: "setting", resourceId: STRATEGY_KEY,
      metadata: { success: true, settings_keys: ["assignment.strategy"] }, ip: req.ip, userAgent: ua(req)
    });
    return reply.send({ ok: true, data: parsed.data });
  });

  // ── 客户端上报新客户 → 触发顺序分配 ──
  app.post("/customers/intake", { preHandler: [requireAuth, requirePermission("CUSTOMER_INTAKE")] }, async (req, reply) => {
    const parsed = intakeSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const d = parsed.data;
    const hash = hashForLookup(d.external_ref);
    const existing = await prisma.customer.findUnique({
      where: { tenantId_platform_externalRefHash: { tenantId: u.tenant_id, platform: d.platform, externalRefHash: hash } }
    });
    if (existing) {
      // 幂等：老客户不重复建、不改派
      return reply.send({ ok: true, data: { customer_id: existing.id, assigned_user_id: existing.assignedUserId } });
    }
    const strategy = await readStrategy(u.tenant_id);
    const assigned = await pickNext(u.tenant_id, strategy, d.env_id, d.platform);
    const created = await prisma.customer.create({
      data: {
        tenantId: u.tenant_id, platform: d.platform, source: d.source,
        externalRefHash: hash, externalRefEnc: encryptJson(d.external_ref),
        displayNameEnc: d.display_name ? encryptJson(d.display_name) : null,
        originLinkRef: d.origin_link_ref ?? null, envId: d.env_id ?? null,
        assignedUserId: assigned, assignedAt: assigned ? new Date() : null
      }
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "CUSTOMER_INTAKE_RECEIVED",
      resourceType: "customer", resourceId: created.id,
      metadata: { success: true, platform: d.platform }, ip: req.ip, userAgent: ua(req)
    });
    if (assigned) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id, userId: assigned, role: "Agent", actionType: "ASSIGNMENT_ASSIGNED",
        resourceType: "customer", resourceId: created.id,
        metadata: { success: true, action: "auto", account_env_id: d.env_id ?? undefined }, ip: req.ip, userAgent: ua(req)
      });
    }
    return reply.status(201).send({ ok: true, data: { customer_id: created.id, assigned_user_id: assigned } });
  });

  // ── 手动改派 ──
  app.post("/assignment/reassign", { preHandler: [requireAuth, requirePermission("ASSIGNMENT_WRITE")] }, async (req, reply) => {
    const parsed = reassignSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const c = await prisma.customer.findFirst({ where: { id: parsed.data.customer_id, tenantId: u.tenant_id } });
    if (!c) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const target = await prisma.user.findFirst({ where: { id: parsed.data.to_user_id, tenantId: u.tenant_id, status: "active" } });
    if (!target) return bad(reply, req);
    await prisma.customer.update({ where: { id: c.id }, data: { assignedUserId: target.id, assignedAt: new Date() } });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ASSIGNMENT_REASSIGNED",
      resourceType: "customer", resourceId: c.id, reasonCode: parsed.data.reason_code,
      metadata: { success: true, reason_code: parsed.data.reason_code }, ip: req.ip, userAgent: ua(req)
    });
    return reply.send({ ok: true, data: { customer_id: c.id, assigned_user_id: target.id } });
  });

  // ── 客户列表（脱敏；Agent 仅自己） ──
  app.get<{ Querystring: { page?: string; page_size?: string; source?: string; assigned_user_id?: string } }>(
    "/customers",
    { preHandler: [requireAuth, requirePermission("CUSTOMER_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const page = Math.max(Number(req.query.page) || 1, 1);
      const pageSize = Math.min(Math.max(Number(req.query.page_size) || 20, 1), 100);
      const where: Record<string, unknown> = { tenantId: u.tenant_id };
      if (u.role === "Agent") where.assignedUserId = u.sub; // Agent 只见自己
      else if (req.query.assigned_user_id) where.assignedUserId = req.query.assigned_user_id;
      if (req.query.source) where.source = req.query.source;
      const total = await prisma.customer.count({ where });
      const rows = await prisma.customer.findMany({
        where, orderBy: { firstSeenAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize
      });
      const data = rows.map((c) => ({
        id: c.id, platform: c.platform, source: c.source,
        ref_masked: maskRef(c.platform, safeDecrypt(c.externalRefEnc)),
        display_name_masked: maskName(c.displayNameEnc ? safeDecrypt(c.displayNameEnc) : null),
        assigned_user_id: c.assignedUserId, assigned_at: c.assignedAt ? c.assignedAt.toISOString() : null,
        first_seen_at: c.firstSeenAt.toISOString(), status: c.status
      }));
      return reply.send({
        ok: true, data,
        pagination: { page, page_size: pageSize, returned: data.length, filtered_total: total }
      });
    }
  );

  // ── 客户详情（脱敏；Agent 仅自己） ──
  app.get<{ Params: { id: string } }>(
    "/customers/:id",
    { preHandler: [requireAuth, requirePermission("CUSTOMER_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const c = await prisma.customer.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
      if (!c || (u.role === "Agent" && c.assignedUserId !== u.sub))
        return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      return reply.send({
        ok: true,
        data: {
          id: c.id, platform: c.platform, source: c.source,
          ref_masked: maskRef(c.platform, safeDecrypt(c.externalRefEnc)),
          display_name_masked: maskName(c.displayNameEnc ? safeDecrypt(c.displayNameEnc) : null),
          origin_link_ref: c.originLinkRef, env_id: c.envId,
          assigned_user_id: c.assignedUserId, assigned_at: c.assignedAt ? c.assignedAt.toISOString() : null,
          first_seen_at: c.firstSeenAt.toISOString(), status: c.status
        }
      });
    }
  );

  // ── 解密查看原始号/链接（SENSITIVE_VIEW + 审计） ──
  app.get<{ Params: { id: string } }>(
    "/customers/:id/identity",
    { preHandler: [requireAuth, requirePermission("SENSITIVE_VIEW")] },
    async (req, reply) => {
      const u = req.user!;
      const c = await prisma.customer.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
      if (!c) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      await writeAudit(prisma, {
        tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "CUSTOMER_IDENTITY_VIEWED",
        resourceType: "customer", resourceId: c.id, metadata: { success: true }, ip: req.ip, userAgent: ua(req)
      });
      return reply.send({
        ok: true,
        data: {
          id: c.id, platform: c.platform,
          external_ref: safeDecrypt(c.externalRefEnc),
          display_name: c.displayNameEnc ? safeDecrypt(c.displayNameEnc) : null
        }
      });
    }
  );
}

function safeDecrypt(enc: string): string {
  try {
    return decryptJson<string>(enc);
  } catch {
    return "";
  }
}
