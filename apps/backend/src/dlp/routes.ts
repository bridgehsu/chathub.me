import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { encryptJson, decryptJson, hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";

/*
 * M3.11 DLP API。conditions/action_config/metadata 加密存储；hash 用 HMAC；绝不存原文。
 * RBAC：Admin 全权（DLP_POLICY_WRITE）；Manager 只读（DLP_POLICY_READ / DLP_ALERT_READ）；Agent 不可见规则。
 */

const LEVELS = ["LEVEL_1_LOCK_CHAT", "LEVEL_2_REPLACE_AND_ALERT", "LEVEL_3_ALERT_ONLY"] as const;
const RULE_TYPES = ["KEYWORD", "REGEX", "SENSITIVE_TYPE", "NUMERIC_SEQUENCE", "DIGIT_WORD_SEQUENCE", "MIXED_DIGIT_SEQUENCE", "RECENT_10_WINDOW", "CUSTOM"] as const;
const LEVEL_RANK: Record<string, number> = { LEVEL_1_LOCK_CHAT: 3, LEVEL_2_REPLACE_AND_ALERT: 2, LEVEL_3_ALERT_ONLY: 1 };
const LEVEL_ACTION: Record<string, string> = { LEVEL_1_LOCK_CHAT: "lock_chat", LEVEL_2_REPLACE_AND_ALERT: "replace_with_placeholder", LEVEL_3_ALERT_ONLY: "alert_only" };

const conditionsSchema = z.object({
  keywords: z.array(z.string()).optional(),
  regex: z.string().optional(),
  sensitive_types: z.array(z.string()).optional(),
  digit_unit_threshold: z.number().int().optional(),
  recent_window_size: z.number().int().optional()
});
const createSchema = z.object({
  name: z.string().min(1).max(128),
  description: z.string().max(512).optional(),
  level: z.enum(LEVELS),
  rule_type: z.enum(RULE_TYPES),
  enabled: z.boolean().default(true),
  priority: z.number().int().default(0),
  conditions: conditionsSchema.default({}),
  actions: z.array(z.string()).default([]),
  placeholder: z.string().max(16).optional(),
  applies_to_roles: z.array(z.string()).optional(),
  applies_to_platforms: z.array(z.string()).optional(),
  scan_direction: z.string().default("all"),
  recent_window_size: z.number().int().default(10)
});
const patchSchema = createSchema.partial();

interface PolicyRow {
  id: string; tenantId: string; name: string; description: string | null; level: string; ruleType: string;
  enabled: boolean; priority: number; conditionsEncrypted: string; actionConfigEncrypted: string;
  placeholder: string | null; appliesToRoles: string | null; appliesToPlatforms: string | null;
  scanDirection: string; recentWindowSize: number; createdAt: Date; updatedAt: Date;
}
function toPolicyDto(p: PolicyRow): Record<string, unknown> {
  const conditions = decryptJson<Record<string, unknown>>(p.conditionsEncrypted);
  const actionConfig = decryptJson<{ actions: string[]; placeholder: string | null }>(p.actionConfigEncrypted);
  return {
    id: p.id, name: p.name, description: p.description, level: p.level, rule_type: p.ruleType,
    enabled: p.enabled, priority: p.priority, conditions, actions: actionConfig.actions,
    placeholder: p.placeholder, applies_to_roles: p.appliesToRoles ? JSON.parse(p.appliesToRoles) : [],
    applies_to_platforms: p.appliesToPlatforms ? JSON.parse(p.appliesToPlatforms) : [],
    scan_direction: p.scanDirection, recent_window_size: p.recentWindowSize,
    created_at: p.createdAt, updated_at: p.updatedAt
  };
}

const evaluateSchema = z.object({
  platform: z.string().default("whatsapp"),
  role: z.string().default("Agent"),
  direction: z.string().default("outgoing"),
  hit_types: z.array(z.string()).default([]), // 客户端预计算的命中类型（PHONE/EMAIL/BANK_CARD/... 或 KEYWORD:<id>），不含原文
  digit_unit_count: z.number().int().default(0)
});
const alertSchema = z.object({
  severity: z.string().default("high"),
  source: z.string().default("client"),
  platform: z.string().default("whatsapp"),
  conversation_fingerprint_hash: z.string().optional(),
  rule_ids: z.array(z.string()).default([]),
  action_taken: z.string().optional(),
  level: z.string().optional(),
  risk_hash: z.string().optional(),
  dedup_key: z.string().optional(),
  // metadata 白名单（无原文）
  sensitive_types: z.array(z.string()).default([]),
  counts: z.record(z.number()).default({}),
  reason_code: z.string().optional()
});

export async function dlpRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  // ── Policies ──
  app.get("/dlp/policies", { preHandler: [requireAuth, requirePermission("DLP_POLICY_READ")] }, async (req, reply) => {
    const u = req.user!;
    const rows = await prisma.dlpPolicy.findMany({ where: { tenantId: u.tenant_id, deletedAt: null }, orderBy: [{ priority: "desc" }, { createdAt: "asc" }] });
    return reply.send({ ok: true, data: rows.map((r) => toPolicyDto(r as PolicyRow)) });
  });

  // Desktop Send Guard 运行时拉取：任意已登录角色可取「已启用」策略（Agent 不可走管理列表 /dlp/policies）。
  // 必须注册在 /dlp/policies/:id 之前，避免 "runtime" 被当成 id。
  app.get("/dlp/policies/runtime", { preHandler: [requireAuth] }, async (req, reply) => {
    const u = req.user!;
    const rows = await prisma.dlpPolicy.findMany({
      where: { tenantId: u.tenant_id, deletedAt: null, enabled: true },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }]
    });
    return reply.send({
      ok: true,
      data: rows.map((r) => toPolicyDto(r as PolicyRow)),
      no_chat_text_logged: true
    });
  });

  app.post("/dlp/policies", { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] }, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const d = parsed.data;
    const created = await prisma.dlpPolicy.create({
      data: {
        tenantId: u.tenant_id, name: d.name, description: d.description ?? null, level: d.level, ruleType: d.rule_type,
        enabled: d.enabled, priority: d.priority,
        conditionsEncrypted: encryptJson(d.conditions), actionConfigEncrypted: encryptJson({ actions: d.actions, placeholder: d.placeholder ?? null }),
        placeholder: d.placeholder ?? null,
        appliesToRoles: d.applies_to_roles ? JSON.stringify(d.applies_to_roles) : null,
        appliesToPlatforms: d.applies_to_platforms ? JSON.stringify(d.applies_to_platforms) : null,
        scanDirection: d.scan_direction, recentWindowSize: d.recent_window_size, createdBy: u.sub, updatedBy: u.sub
      }
    });
    await writeAudit(prisma, { tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "DLP_POLICY_CREATE", reasonCode: "DLP_POLICY_CREATE", resourceType: "dlp_policy", resourceId: created.id, metadata: { success: true }, ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? "" });
    return reply.status(201).send({ ok: true, data: toPolicyDto(created as PolicyRow) });
  });

  app.get<{ Params: { id: string } }>("/dlp/policies/:id", { preHandler: [requireAuth, requirePermission("DLP_POLICY_READ")] }, async (req, reply) => {
    const u = req.user!;
    const p = await prisma.dlpPolicy.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id, deletedAt: null } });
    if (!p) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    return reply.send({ ok: true, data: toPolicyDto(p as PolicyRow) });
  });

  app.patch<{ Params: { id: string } }>("/dlp/policies/:id", { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] }, async (req, reply) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const existing = await prisma.dlpPolicy.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id, deletedAt: null } });
    if (!existing) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const d = parsed.data;
    const data: Record<string, unknown> = { updatedBy: u.sub };
    if (d.name !== undefined) data.name = d.name;
    if (d.description !== undefined) data.description = d.description;
    if (d.level !== undefined) data.level = d.level;
    if (d.rule_type !== undefined) data.ruleType = d.rule_type;
    if (d.enabled !== undefined) data.enabled = d.enabled;
    if (d.priority !== undefined) data.priority = d.priority;
    if (d.conditions !== undefined) data.conditionsEncrypted = encryptJson(d.conditions);
    if (d.actions !== undefined || d.placeholder !== undefined) data.actionConfigEncrypted = encryptJson({ actions: d.actions ?? decryptJson<{ actions: string[] }>(existing.actionConfigEncrypted).actions, placeholder: d.placeholder ?? existing.placeholder });
    if (d.placeholder !== undefined) data.placeholder = d.placeholder;
    if (d.applies_to_roles !== undefined) data.appliesToRoles = JSON.stringify(d.applies_to_roles);
    if (d.applies_to_platforms !== undefined) data.appliesToPlatforms = JSON.stringify(d.applies_to_platforms);
    if (d.scan_direction !== undefined) data.scanDirection = d.scan_direction;
    if (d.recent_window_size !== undefined) data.recentWindowSize = d.recent_window_size;
    const updated = await prisma.dlpPolicy.update({ where: { id: existing.id }, data });
    await writeAudit(prisma, { tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "DLP_POLICY_UPDATE", reasonCode: "DLP_POLICY_UPDATE", resourceType: "dlp_policy", resourceId: existing.id, metadata: { success: true }, ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? "" });
    return reply.send({ ok: true, data: toPolicyDto(updated as PolicyRow) });
  });

  const setEnabled = (enabled: boolean) => async (req: { params: { id: string }; user?: { tenant_id: string; sub: string; role: string }; id: string; ip: string; headers: Record<string, unknown> }, reply: { status: (n: number) => { send: (b: unknown) => unknown }; send: (b: unknown) => unknown }) => {
    const u = req.user!;
    const existing = await prisma.dlpPolicy.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id, deletedAt: null } });
    if (!existing) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    await prisma.dlpPolicy.update({ where: { id: existing.id }, data: { enabled, updatedBy: u.sub } });
    await writeAudit(prisma, { tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: enabled ? "DLP_POLICY_ENABLE" : "DLP_POLICY_DISABLE", reasonCode: enabled ? "DLP_POLICY_ENABLE" : "DLP_POLICY_DISABLE", resourceType: "dlp_policy", resourceId: existing.id, metadata: { success: true }, ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? "" });
    return reply.send({ ok: true, data: { id: existing.id, enabled } });
  };
  app.post<{ Params: { id: string } }>("/dlp/policies/:id/enable", { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] }, setEnabled(true) as never);
  app.post<{ Params: { id: string } }>("/dlp/policies/:id/disable", { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] }, setEnabled(false) as never);

  app.delete<{ Params: { id: string } }>("/dlp/policies/:id", { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] }, async (req, reply) => {
    const u = req.user!;
    const existing = await prisma.dlpPolicy.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id, deletedAt: null } });
    if (!existing) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    await prisma.dlpPolicy.update({ where: { id: existing.id }, data: { deletedAt: new Date(), updatedBy: u.sub } });
    await writeAudit(prisma, { tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "DLP_POLICY_DELETE", reasonCode: "DLP_POLICY_DELETE", resourceType: "dlp_policy", resourceId: existing.id, metadata: { success: true }, ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? "" });
    return reply.send({ ok: true, data: { id: existing.id, deleted: true } });
  });

  // ── Evaluate（metadata-only：仅命中类型/计数，绝不含聊天原文）──
  app.post("/dlp/evaluate", { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = evaluateSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const { platform, role, direction, hit_types, digit_unit_count } = parsed.data;
    const policies = await prisma.dlpPolicy.findMany({ where: { tenantId: u.tenant_id, deletedAt: null, enabled: true } });
    const matchedIds: string[] = [];
    let bestLevel = "none";
    let bestRank = 0;
    let placeholder = "🔒";
    for (const p of policies) {
      const roles = p.appliesToRoles ? (JSON.parse(p.appliesToRoles) as string[]) : [];
      const platforms = p.appliesToPlatforms ? (JSON.parse(p.appliesToPlatforms) as string[]) : [];
      if (roles.length && !roles.includes(role)) continue;
      if (platforms.length && !platforms.includes(platform)) continue;
      const dir = p.scanDirection || "all";
      if (dir !== "all" && dir !== "both" && dir !== direction) continue;
      const cond = decryptJson<{ sensitive_types?: string[]; digit_unit_threshold?: number; keywords?: string[] }>(p.conditionsEncrypted);
      let hit = false;
      if (p.ruleType === "SENSITIVE_TYPE") hit = (cond.sensitive_types || []).some((t) => hit_types.includes(t));
      else if (p.ruleType === "RECENT_10_WINDOW") hit = digit_unit_count >= (cond.digit_unit_threshold ?? 9);
      else if (["NUMERIC_SEQUENCE", "DIGIT_WORD_SEQUENCE", "MIXED_DIGIT_SEQUENCE"].includes(p.ruleType)) hit = hit_types.includes(p.ruleType) || digit_unit_count >= 9;
      else if (p.ruleType === "KEYWORD") hit = hit_types.includes("KEYWORD:" + p.id) || hit_types.includes("KEYWORD");
      else if (p.ruleType === "REGEX") hit = hit_types.includes("REGEX:" + p.id);
      if (!hit) continue;
      matchedIds.push(p.id);
      const rank = LEVEL_RANK[p.level] ?? 0;
      if (rank > bestRank) { bestRank = rank; bestLevel = p.level; placeholder = p.placeholder ?? "🔒"; }
    }
    const action = bestLevel === "none" ? "none" : LEVEL_ACTION[bestLevel];
    return reply.send({ ok: true, data: { matched: matchedIds.length > 0, highest_level: bestLevel, action, matched_policy_ids: matchedIds, placeholder, no_chat_text_logged: true } });
  });

  // ── Alerts ──
  app.post("/dlp/alerts", { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = alertSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const a = parsed.data;
    // dedup：同 tenant + dedup_key + open 且 60s 内 → 复用 alert；但仍补写缺失的 DlpPolicyHit（统计靠 hit）
    const resolveHitLevel = (a: z.infer<typeof alertSchema>): string => {
      if (a.level && ["LEVEL_1_LOCK_CHAT", "LEVEL_2_REPLACE_AND_ALERT", "LEVEL_3_ALERT_ONLY"].includes(a.level)) {
        return a.level;
      }
      if (a.action_taken === "alert_only" || a.action_taken === "DLP_LEVEL_3_ALERT_ONLY" || a.action_taken === "DLP_POLICY_LEVEL3_ALERT_ONLY") {
        return "LEVEL_3_ALERT_ONLY";
      }
      if (a.action_taken === "replace_with_placeholder" || (a.action_taken || "").includes("LEVEL_2")) {
        return "LEVEL_2_REPLACE_AND_ALERT";
      }
      if (a.action_taken === "lock_chat" || (a.action_taken || "").includes("LEVEL_1")) {
        return "LEVEL_1_LOCK_CHAT";
      }
      // 绝不能把 severity（medium/high）当成 level，否则今日三级统计永远为 0
      if (a.severity === "critical") return "LEVEL_1_LOCK_CHAT";
      if (a.severity === "high") return "LEVEL_2_REPLACE_AND_ALERT";
      return "LEVEL_3_ALERT_ONLY";
    };
    if (a.dedup_key) {
      const since = new Date(Date.now() - 60_000);
      const existing = await prisma.dlpAlert.findFirst({ where: { tenantId: u.tenant_id, dedupKey: a.dedup_key, status: "open", createdAt: { gte: since } }, orderBy: { createdAt: "desc" } });
      if (existing) {
        const resolvedLevel = resolveHitLevel(a);
        const metadata = { sensitive_types: a.sensitive_types, counts: a.counts, reason_code: a.reason_code ?? null, level: resolvedLevel, risk_hash: a.risk_hash ?? null, no_chat_text_logged: true, no_sensitive_value_logged: true };
        for (const pid of a.rule_ids) {
          const hitExists = await prisma.dlpPolicyHit.findFirst({
            where: { tenantId: u.tenant_id, policyId: pid, dedupKey: a.dedup_key, createdAt: { gte: since } }
          });
          if (hitExists) continue;
          await prisma.dlpPolicyHit.create({
            data: {
              tenantId: u.tenant_id, policyId: pid, userId: u.sub, role: u.role, platform: a.platform,
              conversationHash: a.conversation_fingerprint_hash ? hashForLookup(a.conversation_fingerprint_hash) : null,
              riskHash: a.risk_hash ?? null, level: resolvedLevel, actionTaken: a.action_taken ?? "alert_only",
              sensitiveTypes: JSON.stringify(a.sensitive_types), hitCounts: JSON.stringify(a.counts),
              metadataEncrypted: encryptJson(metadata), dedupKey: a.dedup_key ?? null
            }
          });
        }
        return reply.status(200).send({ ok: true, data: { id: existing.id, deduped: true } });
      }
    }
    const resolvedLevel = resolveHitLevel(a);
    const metadata = { sensitive_types: a.sensitive_types, counts: a.counts, reason_code: a.reason_code ?? null, level: resolvedLevel, risk_hash: a.risk_hash ?? null, no_chat_text_logged: true, no_sensitive_value_logged: true };
    const created = await prisma.dlpAlert.create({
      data: {
        tenantId: u.tenant_id, severity: a.severity, status: "open", source: a.source,
        userId: u.sub, role: u.role, platform: a.platform,
        conversationHash: a.conversation_fingerprint_hash ? hashForLookup(a.conversation_fingerprint_hash) : null,
        ruleIds: JSON.stringify(a.rule_ids), actionTaken: a.action_taken ?? null,
        metadataEncrypted: encryptJson(metadata), dedupKey: a.dedup_key ?? null
      }
    });
    // 每条命中规则写 DlpPolicyHit（metadata-only）
    for (const pid of a.rule_ids) {
      await prisma.dlpPolicyHit.create({
        data: {
          tenantId: u.tenant_id, policyId: pid, userId: u.sub, role: u.role, platform: a.platform,
          conversationHash: a.conversation_fingerprint_hash ? hashForLookup(a.conversation_fingerprint_hash) : null,
          riskHash: a.risk_hash ?? null, level: resolvedLevel, actionTaken: a.action_taken ?? "alert_only",
          sensitiveTypes: JSON.stringify(a.sensitive_types), hitCounts: JSON.stringify(a.counts),
          metadataEncrypted: encryptJson({ ...metadata, level: resolvedLevel }), dedupKey: a.dedup_key ?? null
        }
      });
    }
    return reply.status(201).send({ ok: true, data: { id: created.id, deduped: false } });
  });

  app.get("/dlp/alerts", { preHandler: [requireAuth, requirePermission("DLP_ALERT_READ")] }, async (req, reply) => {
    const u = req.user!;
    const rows = await prisma.dlpAlert.findMany({ where: { tenantId: u.tenant_id }, orderBy: { createdAt: "desc" }, take: 200 });
    const data = rows.map((r) => ({
      id: r.id, severity: r.severity, status: r.status, source: r.source, role: r.role, platform: r.platform,
      conversation_hash: r.conversationHash, rule_ids: r.ruleIds ? JSON.parse(r.ruleIds) : [], action_taken: r.actionTaken,
      metadata: decryptJson(r.metadataEncrypted), acknowledged_by: r.acknowledgedBy, acknowledged_at: r.acknowledgedAt, created_at: r.createdAt
    }));
    return reply.send({ ok: true, data });
  });

  app.post<{ Params: { id: string } }>("/dlp/alerts/:id/ack", { preHandler: [requireAuth, requirePermission("DLP_ALERT_ACK")] }, async (req, reply) => {
    const u = req.user!;
    const existing = await prisma.dlpAlert.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
    if (!existing) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    await prisma.dlpAlert.update({ where: { id: existing.id }, data: { status: "acknowledged", acknowledgedBy: u.sub, acknowledgedAt: new Date() } });
    await writeAudit(prisma, { tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "DLP_ALERT_ACK", reasonCode: "DLP_ALERT_ACK", resourceType: "dlp_alert", resourceId: existing.id, metadata: { success: true }, ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? "" });
    return reply.send({ ok: true, data: { id: existing.id, status: "acknowledged" } });
  });

  // ── Stats（计数，无原文）──
  app.get("/dlp/stats", { preHandler: [requireAuth, requirePermission("DLP_ALERT_READ")] }, async (req, reply) => {
    const u = req.user!;
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfYesterday = new Date(startOfToday);
    startOfYesterday.setDate(startOfYesterday.getDate() - 1);
    const tenant = u.tenant_id;
    const hit = (level: string, createdAt?: { gte?: Date; lt?: Date }) =>
      prisma.dlpPolicyHit.count({
        where: { tenantId: tenant, level, ...(createdAt ? { createdAt } : {}) }
      });
    const [
      todayL1, todayL2, todayL3,
      yesterdayL1, yesterdayL2, yesterdayL3,
      totalL1, totalL2, totalL3,
      pending, byPolicy
    ] = await Promise.all([
      hit("LEVEL_1_LOCK_CHAT", { gte: startOfToday }),
      hit("LEVEL_2_REPLACE_AND_ALERT", { gte: startOfToday }),
      hit("LEVEL_3_ALERT_ONLY", { gte: startOfToday }),
      hit("LEVEL_1_LOCK_CHAT", { gte: startOfYesterday, lt: startOfToday }),
      hit("LEVEL_2_REPLACE_AND_ALERT", { gte: startOfYesterday, lt: startOfToday }),
      hit("LEVEL_3_ALERT_ONLY", { gte: startOfYesterday, lt: startOfToday }),
      hit("LEVEL_1_LOCK_CHAT"),
      hit("LEVEL_2_REPLACE_AND_ALERT"),
      hit("LEVEL_3_ALERT_ONLY"),
      prisma.dlpAlert.count({ where: { tenantId: tenant, status: "open" } }),
      prisma.dlpPolicyHit.groupBy({
        by: ["policyId"],
        where: { tenantId: tenant, createdAt: { gte: startOfToday } },
        _count: { policyId: true }
      })
    ]);
    return reply.send({
      ok: true,
      data: {
        today_level1_locks: todayL1,
        today_level2_replaces: todayL2,
        today_level3_alerts: todayL3,
        yesterday_level1_locks: yesterdayL1,
        yesterday_level2_replaces: yesterdayL2,
        yesterday_level3_alerts: yesterdayL3,
        total_level1_locks: totalL1,
        total_level2_replaces: totalL2,
        total_level3_alerts: totalL3,
        pending_alerts: pending,
        by_policy: byPolicy.map((b) => ({ policy_id: b.policyId, count: b._count.policyId })),
        no_chat_text_logged: true
      }
    });
  });
}
