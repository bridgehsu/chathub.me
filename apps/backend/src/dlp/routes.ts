import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { encryptJson, decryptJson, hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { sessionLockDedupKey, toSessionLockDto, upsertSessionLock } from "./session-locks.js";
import { dispatchDlpAlertNotification, testDlpTelegramNotify } from "./alert-notify.js";
import {
  dlpNotifySettingsDto,
  mergeDlpNotifySettings,
  readDlpNotifySettings,
  saveDlpNotifySettings
} from "./notify-settings.js";
import {
  dlpModelReviewSettingsDto,
  mergeDlpModelReviewSettings,
  readDlpModelReviewSettings,
  saveDlpModelReviewSettings
} from "./model-review-settings.js";
import { runDlpModelReview, testDlpModelReview } from "./model-review.js";
import {
  MAX_RECENT_EXCLUSIONS_PER_ACCOUNT,
  persistPendingExclusionsFromSessionLocks,
  upsertRecentExclusionMessageIds
} from "./recent-exclusions.js";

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
  account_env_id: z.string().max(128).optional(),
  conversation_fingerprint_hash: z.string().optional(),
  rule_ids: z.array(z.string()).default([]),
  action_taken: z.string().optional(),
  level: z.string().optional(),
  risk_hash: z.string().optional(),
  dedup_key: z.string().optional(),
  // metadata 白名单；trigger_text 为触发时的输入/消息原文（加密存储，仅详情页展示）
  sensitive_types: z.array(z.string()).default([]),
  counts: z.record(z.number()).default({}),
  reason_code: z.string().optional(),
  trigger_text: z.string().max(4096).optional(),
  /** 锁定时待豁免出站 message id；L1 建会话锁时一并写入。 */
  pending_exclusion_message_ids: z.array(z.string().min(1).max(256)).max(200).optional()
});

const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["locked", "unlocked", "all"]).default("all")
});

const alertPageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["open", "acknowledged", "all"]).default("all")
});

const lockCreateSchema = z.object({
  lock_source: z.enum(["recent_message_dlp", "send_guard"]),
  platform: z.string().default("whatsapp"),
  account_env_id: z.string().optional(),
  conversation_fingerprint_hash: z.string().optional(),
  rule_ids: z.array(z.string()).default([]),
  lock_reason: z.string().optional(),
  dedup_key: z.string().optional(),
  alert_id: z.string().optional(),
  sensitive_types: z.array(z.string()).default([]),
  counts: z.record(z.number()).default({}),
  reason_code: z.string().optional(),
  risk_hash: z.string().optional(),
  trigger_text: z.string().max(4096).optional(),
  /** 锁定时桌面快照的待豁免出站 message id；解锁时先落库再解锁。 */
  pending_exclusion_message_ids: z.array(z.string().min(1).max(256)).max(200).optional()
});

const unlockSchema = z.object({
  reason: z.string().max(256).optional()
});

const notifySettingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  endpoint_url: z.string().max(512).optional(),
  bot_token: z.string().max(256).optional(),
  clear_bot_token: z.boolean().optional(),
  request_body: z.record(z.unknown()).optional()
});

const modelReviewSettingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  endpoint_url: z.string().max(512).optional(),
  api_key: z.string().max(512).optional(),
  clear_api_key: z.boolean().optional(),
  default_region: z.string().max(8).optional()
});

const modelReviewMessageSchema = z.object({
  message_id: z.string().min(1).max(128),
  conversation_id: z.string().min(1).max(128),
  sender_id: z.string().min(1).max(128),
  text: z.string().min(1).max(4000),
  sent_at: z.string().min(1).max(64)
});

const modelReviewRequestSchema = z.object({
  platform: z.string().default("whatsapp"),
  account_env_id: z.string().max(128).optional(),
  conversation_fingerprint_hash: z.string().max(256).optional(),
  rule_ids: z.array(z.string()).max(32).default([]),
  digit_unit_count: z.number().int().optional(),
  risk_hash: z.string().max(256).optional(),
  pending_exclusion_message_ids: z.array(z.string().min(1).max(256)).max(200).optional(),
  /** 桌面端已汇总的触发原文（含最近已发）；缺省由后端用 history 组装 */
  trigger_text: z.string().max(4096).optional(),
  message: modelReviewMessageSchema,
  history: z.array(modelReviewMessageSchema).max(10).default([])
});

function toAlertDto(r: {
  id: string; severity: string; status: string; source: string | null; userId: string | null; role: string | null;
  platform: string | null; conversationHash: string | null; ruleIds: string | null; actionTaken: string | null;
  metadataEncrypted: string; acknowledgedBy: string | null; acknowledgedAt: Date | null; createdAt: Date;
}, username?: string | null): Record<string, unknown> {
  const metadata = decryptJson<Record<string, unknown>>(r.metadataEncrypted);
  const metadataUsername =
    typeof metadata.username === "string" && metadata.username.trim() ? metadata.username.trim() : null;
  const resolvedUsername =
    typeof username === "string" && username.trim() ? username.trim() : metadataUsername;
  const telegramStatus =
    typeof metadata.telegram_notify_status === "string" ? metadata.telegram_notify_status : null;
  const telegramAt =
    typeof metadata.telegram_notify_at === "string" ? metadata.telegram_notify_at : null;
  return {
    id: r.id, severity: r.severity, status: r.status, source: r.source, user_id: r.userId, username: resolvedUsername ?? null, role: r.role, platform: r.platform,
    conversation_hash: r.conversationHash, rule_ids: r.ruleIds ? JSON.parse(r.ruleIds) : [], action_taken: r.actionTaken,
    metadata,
    telegram_notify_status: telegramStatus,
    telegram_notify_at: telegramAt,
    acknowledged_by: r.acknowledgedBy, acknowledged_at: r.acknowledgedAt, created_at: r.createdAt
  };
}

async function alertDtosWithUsernames(
  prisma: import("@prisma/client").PrismaClient,
  rows: Array<{
    id: string; severity: string; status: string; source: string | null; userId: string | null; role: string | null;
    platform: string | null; conversationHash: string | null; ruleIds: string | null; actionTaken: string | null;
    metadataEncrypted: string; acknowledgedBy: string | null; acknowledgedAt: Date | null; createdAt: Date;
  }>
): Promise<Record<string, unknown>[]> {
  const userIds = [...new Set(rows.map((r) => r.userId).filter((id): id is string => Boolean(id)))];
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true } })
    : [];
  const nameById = new Map(users.map((u) => [u.id, u.username]));
  return rows.map((r) => toAlertDto(r, r.userId ? nameById.get(r.userId) ?? null : null));
}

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
        const metadata = {
          sensitive_types: a.sensitive_types,
          counts: a.counts,
          reason_code: a.reason_code ?? null,
          level: resolvedLevel,
          risk_hash: a.risk_hash ?? null,
          trigger_text: a.trigger_text ?? null,
          no_chat_text_logged: !a.trigger_text,
          no_sensitive_value_logged: true
        };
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
        if (resolvedLevel === "LEVEL_1_LOCK_CHAT" && (a.pending_exclusion_message_ids?.length || a.account_env_id)) {
          const alertUser = await prisma.user.findUnique({ where: { id: u.sub }, select: { username: true } });
          await upsertSessionLock({
            prisma,
            tenantId: u.tenant_id,
            userId: u.sub,
            username: alertUser?.username ?? null,
            role: u.role,
            platform: a.platform,
            accountEnvId: a.account_env_id ?? null,
            conversationFingerprintHash: a.conversation_fingerprint_hash ?? null,
            lockSource: a.source?.includes("recent") ? "recent_message_dlp" : "send_guard",
            ruleIds: a.rule_ids,
            lockReason: a.reason_code ?? a.action_taken ?? "level1_lock",
            metadata: { sensitive_types: a.sensitive_types, counts: a.counts, risk_hash: a.risk_hash ?? null, level: resolvedLevel },
            dedupKey: sessionLockDedupKey(u.sub),
            alertId: existing.id,
            pendingExclusionMessageIds: a.pending_exclusion_message_ids ?? null
          });
        }
        return reply.status(200).send({ ok: true, data: { id: existing.id, deduped: true } });
      }
    }
    const resolvedLevel = resolveHitLevel(a);
    const alertUser = await prisma.user.findUnique({ where: { id: u.sub }, select: { username: true } });
    const metadata = {
      sensitive_types: a.sensitive_types,
      counts: a.counts,
      reason_code: a.reason_code ?? null,
      level: resolvedLevel,
      risk_hash: a.risk_hash ?? null,
      username: alertUser?.username ?? null,
      trigger_text: a.trigger_text ?? null,
      no_chat_text_logged: !a.trigger_text,
      no_sensitive_value_logged: true
    };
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
    if (resolvedLevel === "LEVEL_1_LOCK_CHAT") {
      await upsertSessionLock({
        prisma,
        tenantId: u.tenant_id,
        userId: u.sub,
        username: alertUser?.username ?? null,
        role: u.role,
        platform: a.platform,
        accountEnvId: a.account_env_id ?? null,
        conversationFingerprintHash: a.conversation_fingerprint_hash ?? null,
        lockSource: a.source?.includes("recent") ? "recent_message_dlp" : "send_guard",
        ruleIds: a.rule_ids,
        lockReason: a.reason_code ?? a.action_taken ?? "level1_lock",
        metadata: { sensitive_types: a.sensitive_types, counts: a.counts, risk_hash: a.risk_hash ?? null, level: resolvedLevel },
        dedupKey: sessionLockDedupKey(u.sub),
        alertId: created.id,
        pendingExclusionMessageIds: a.pending_exclusion_message_ids ?? null
      });
    }
    void dispatchDlpAlertNotification(prisma, {
      tenantId: u.tenant_id,
      eventId: created.id,
      kind: "alert",
      username: alertUser?.username ?? null,
      role: u.role,
      platform: a.platform,
      severity: a.severity,
      ruleIds: a.rule_ids,
      sensitiveTypes: a.sensitive_types,
      counts: a.counts,
      actionTaken: a.action_taken ?? null,
      triggerText: a.trigger_text ?? null,
      createdAt: created.createdAt
    }).catch(() => undefined);
    return reply.status(201).send({ ok: true, data: { id: created.id, deduped: false } });
  });

  app.get("/dlp/alerts", { preHandler: [requireAuth, requirePermission("DLP_ALERT_READ")] }, async (req, reply) => {
    const parsed = alertPageQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const q = parsed.data;
    const where = {
      tenantId: u.tenant_id,
      ...(q.status === "all" ? {} : { status: q.status })
    };
    const [total, rows] = await Promise.all([
      prisma.dlpAlert.count({ where }),
      prisma.dlpAlert.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (q.page - 1) * q.page_size,
        take: q.page_size
      })
    ]);
    return reply.send({
      ok: true,
      data: await alertDtosWithUsernames(prisma, rows),
      pagination: { page: q.page, page_size: q.page_size, returned: rows.length, filtered_total: total }
    });
  });

  app.get<{ Params: { id: string } }>("/dlp/alerts/:id", { preHandler: [requireAuth, requirePermission("DLP_ALERT_READ")] }, async (req, reply) => {
    const u = req.user!;
    const row = await prisma.dlpAlert.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
    if (!row) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    const [dto] = await alertDtosWithUsernames(prisma, [row]);
    return reply.send({ ok: true, data: dto });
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

  // ── Session locks（一级 DLP 锁定会话）──
  app.post("/dlp/locks", { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = lockCreateSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const body = parsed.data;
    const me = await prisma.user.findUnique({ where: { id: u.sub }, select: { username: true } });
    const { row, created: lockCreated } = await upsertSessionLock({
      prisma,
      tenantId: u.tenant_id,
      userId: u.sub,
      username: me?.username ?? null,
      role: u.role,
      platform: body.platform,
      accountEnvId: body.account_env_id ?? null,
      conversationFingerprintHash: body.conversation_fingerprint_hash ?? null,
      lockSource: body.lock_source,
      ruleIds: body.rule_ids,
      lockReason: body.lock_reason ?? body.reason_code ?? "level1_lock",
      metadata: {
        sensitive_types: body.sensitive_types,
        counts: body.counts,
        risk_hash: body.risk_hash ?? null,
        reason_code: body.reason_code ?? null
      },
      dedupKey: body.dedup_key ?? sessionLockDedupKey(u.sub),
      alertId: body.alert_id ?? null,
      pendingExclusionMessageIds: body.pending_exclusion_message_ids ?? null
    });
    if (lockCreated && !body.alert_id) {
      const lockMeta = {
        sensitive_types: body.sensitive_types,
        counts: body.counts,
        reason_code: body.reason_code ?? null,
        level: "LEVEL_1_LOCK_CHAT",
        risk_hash: body.risk_hash ?? null,
        trigger_text: body.trigger_text ?? null,
        no_chat_text_logged: !body.trigger_text,
        no_sensitive_value_logged: true
      };
      const alertRow = await prisma.dlpAlert.create({
        data: {
          tenantId: u.tenant_id,
          severity: "critical",
          status: "open",
          source: body.lock_source,
          userId: u.sub,
          role: u.role,
          platform: body.platform,
          conversationHash: body.conversation_fingerprint_hash
            ? hashForLookup(body.conversation_fingerprint_hash)
            : null,
          ruleIds: JSON.stringify(body.rule_ids),
          actionTaken: "lock_chat",
          metadataEncrypted: encryptJson(lockMeta),
          dedupKey: body.dedup_key ?? null
        }
      });
      await prisma.dlpSessionLock.update({
        where: { id: row.id },
        data: { alertId: alertRow.id }
      });
      void dispatchDlpAlertNotification(prisma, {
        tenantId: u.tenant_id,
        eventId: alertRow.id,
        kind: "lock",
        username: me?.username ?? null,
        role: u.role,
        platform: body.platform,
        severity: "critical",
        ruleIds: body.rule_ids,
        sensitiveTypes: body.sensitive_types,
        counts: body.counts,
        actionTaken: "lock_chat",
        triggerText: body.trigger_text ?? null,
        createdAt: alertRow.createdAt
      }).catch(() => undefined);
    }
    return reply.status(201).send({ ok: true, data: toSessionLockDto(row) });
  });

  app.get("/dlp/locks", { preHandler: [requireAuth, requirePermission("DLP_ALERT_READ")] }, async (req, reply) => {
    const parsed = pageQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const q = parsed.data;
    const where = {
      tenantId: u.tenant_id,
      ...(q.status === "all" ? {} : { status: q.status })
    };
    const [total, rows] = await Promise.all([
      prisma.dlpSessionLock.count({ where }),
      prisma.dlpSessionLock.findMany({
        where,
        orderBy: { lockedAt: "desc" },
        skip: (q.page - 1) * q.page_size,
        take: q.page_size
      })
    ]);
    return reply.send({
      ok: true,
      data: rows.map((r) => toSessionLockDto(r)),
      pagination: { page: q.page, page_size: q.page_size, returned: rows.length, filtered_total: total }
    });
  });

  app.get("/dlp/locks/active", { preHandler: [requireAuth] }, async (req, reply) => {
    const u = req.user!;
    const since = new Date(Date.now() - 10 * 60_000);
    const [locked, recentlyUnlocked] = await Promise.all([
      prisma.dlpSessionLock.findMany({
        where: { tenantId: u.tenant_id, userId: u.sub, status: "locked" },
        orderBy: { lockedAt: "desc" },
        take: 20
      }),
      prisma.dlpSessionLock.findMany({
        where: { tenantId: u.tenant_id, userId: u.sub, status: "unlocked", unlockedAt: { gte: since } },
        orderBy: { unlockedAt: "desc" },
        take: 20
      })
    ]);
    return reply.send({
      ok: true,
      data: {
        locked: locked.map((r) => toSessionLockDto(r)),
        recently_unlocked: recentlyUnlocked.map((r) => toSessionLockDto(r))
      }
    });
  });

  app.get<{ Params: { id: string } }>("/dlp/locks/:id", { preHandler: [requireAuth, requirePermission("DLP_ALERT_READ")] }, async (req, reply) => {
    const u = req.user!;
    const row = await prisma.dlpSessionLock.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
    if (!row) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    return reply.send({ ok: true, data: toSessionLockDto(row) });
  });

  app.post<{ Params: { id: string } }>("/dlp/locks/:id/unlock", { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] }, async (req, reply) => {
    const parsed = unlockSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const existing = await prisma.dlpSessionLock.findFirst({ where: { id: req.params.id, tenantId: u.tenant_id } });
    if (!existing) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (existing.status === "unlocked") {
      return reply.send({ ok: true, data: toSessionLockDto(existing) });
    }
    const now = new Date();
    const unlockReason = parsed.data.reason ?? "admin_unlock";
    // 先把锁定行上挂的 pending message id 落入豁免表，完成后再解锁（桌面重登只认线上库）。
    const exclusionPersist = await persistPendingExclusionsFromSessionLocks({
      prisma,
      tenantId: u.tenant_id,
      userId: existing.userId,
      unlockedBy: u.sub
    });
    await prisma.dlpSessionLock.updateMany({
      where: { tenantId: u.tenant_id, userId: existing.userId, status: "locked" },
      data: {
        status: "unlocked",
        unlockedAt: now,
        unlockedBy: u.sub,
        unlockReason
      }
    });
    // 强制桌面端重新登录：递增 permission_version 使旧 access 立即 401，并吊销 refresh。
    await prisma.user.update({
      where: { id: existing.userId },
      data: { permissionVersion: { increment: 1 } }
    });
    await prisma.refreshToken.updateMany({
      where: { userId: existing.userId, revokedAt: null },
      data: { revokedAt: now }
    });
    const updated = await prisma.dlpSessionLock.findFirst({ where: { id: existing.id, tenantId: u.tenant_id } });
    if (!updated) {
      return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    }
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "DLP_SESSION_UNLOCK",
      reasonCode: "DLP_SESSION_UNLOCK",
      resourceType: "dlp_session_lock",
      resourceId: existing.id,
      metadata: {
        success: true,
        target_user_id: existing.userId,
        platform: existing.platform,
        bulk_unlock: true,
        force_logout: true,
        exclusion_locks: exclusionPersist.locks,
        exclusion_inserted: exclusionPersist.inserted,
        no_chat_text_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: toSessionLockDto(updated) });
  });

  // ── DLP 报警推送（Telegram 等）──
  app.get("/dlp/notify-settings", { preHandler: [requireAuth, requirePermission("DLP_POLICY_READ")] }, async (req, reply) => {
    const u = req.user!;
    const settings = await readDlpNotifySettings(prisma, u.tenant_id);
    return reply.send({ ok: true, data: dlpNotifySettingsDto(settings) });
  });

  app.patch("/dlp/notify-settings", { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] }, async (req, reply) => {
    const parsed = notifySettingsPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const current = await readDlpNotifySettings(prisma, u.tenant_id);
    const next = mergeDlpNotifySettings(current, parsed.data);
    await saveDlpNotifySettings(prisma, u.tenant_id, u.sub, next);
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "DLP_NOTIFY_SETTINGS_UPDATE",
      reasonCode: "DLP_NOTIFY_SETTINGS_UPDATE",
      resourceType: "system_setting",
      resourceId: "dlp.telegram_notify",
      metadata: { success: true, enabled: next.enabled },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: dlpNotifySettingsDto(next) });
  });

  app.post("/dlp/notify-settings/test", { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] }, async (req, reply) => {
    const u = req.user!;
    const result = await testDlpTelegramNotify(prisma, u.tenant_id);
    if (!result.ok) {
      return reply.status(502).send({ ok: false, error: result.error ?? "notify_test_failed", reqId: req.id });
    }
    return reply.send({ ok: true, data: { sent: true } });
  });

  // ── DLP 模型判断（Agent /v1/review 代理；密钥加密存储，GET 不回明文）──
  app.get("/dlp/model-review/settings", { preHandler: [requireAuth, requirePermission("DLP_POLICY_READ")] }, async (req, reply) => {
    const u = req.user!;
    const settings = await readDlpModelReviewSettings(prisma, u.tenant_id);
    return reply.send({ ok: true, data: dlpModelReviewSettingsDto(settings) });
  });

  /** 桌面端只需 enabled；任意已登录角色可读（不含密钥/URL）。 */
  app.get("/dlp/model-review/runtime", { preHandler: [requireAuth] }, async (req, reply) => {
    const u = req.user!;
    const settings = await readDlpModelReviewSettings(prisma, u.tenant_id);
    return reply.send({
      ok: true,
      data: { enabled: settings.enabled === true },
      no_chat_text_logged: true
    });
  });

  app.put("/dlp/model-review/settings", { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] }, async (req, reply) => {
    const parsed = modelReviewSettingsPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const current = await readDlpModelReviewSettings(prisma, u.tenant_id);
    const next = mergeDlpModelReviewSettings(current, parsed.data);
    await saveDlpModelReviewSettings(prisma, u.tenant_id, u.sub, next);
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "DLP_MODEL_REVIEW_SETTINGS_UPDATE",
      reasonCode: "DLP_MODEL_REVIEW_SETTINGS_UPDATE",
      resourceType: "system_setting",
      resourceId: "dlp.model_review",
      metadata: {
        success: true,
        enabled: next.enabled,
        default_region: next.default_region,
        api_key_configured: Boolean(next.api_key?.trim()),
        no_chat_text_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: dlpModelReviewSettingsDto(next) });
  });

  /** 与 PUT 同义（Admin UI 可用 patch）。 */
  app.patch("/dlp/model-review/settings", { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] }, async (req, reply) => {
    const parsed = modelReviewSettingsPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const current = await readDlpModelReviewSettings(prisma, u.tenant_id);
    const next = mergeDlpModelReviewSettings(current, parsed.data);
    await saveDlpModelReviewSettings(prisma, u.tenant_id, u.sub, next);
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "DLP_MODEL_REVIEW_SETTINGS_UPDATE",
      reasonCode: "DLP_MODEL_REVIEW_SETTINGS_UPDATE",
      resourceType: "system_setting",
      resourceId: "dlp.model_review",
      metadata: {
        success: true,
        enabled: next.enabled,
        default_region: next.default_region,
        api_key_configured: Boolean(next.api_key?.trim()),
        no_chat_text_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({ ok: true, data: dlpModelReviewSettingsDto(next) });
  });

  /** 管理端连通性测试：样例报文打 Agent，不写报警、不锁会话。 */
  app.post(
    "/dlp/model-review/settings/test",
    { preHandler: [requireAuth, requirePermission("DLP_POLICY_WRITE")] },
    async (req, reply) => {
      const u = req.user!;
      const result = await testDlpModelReview(prisma, u.tenant_id);
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "DLP_MODEL_REVIEW_TEST",
        reasonCode: result.ok ? "DLP_MODEL_REVIEW_TEST_OK" : "DLP_MODEL_REVIEW_TEST_FAILED",
        resourceType: "system_setting",
        resourceId: "dlp.model_review",
        metadata: {
          success: result.ok,
          error: result.ok ? null : result.error,
          risk_level: result.ok ? result.risk_level : null,
          model_status: result.ok ? (result.model_status ?? null) : null,
          no_chat_text_logged: true
        },
        ip: req.ip,
        userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
      });
      if (!result.ok) {
        return reply
          .status(502)
          .send({ ok: false, error: result.error ?? "model_review_test_failed", reqId: req.id });
      }
      return reply.send({
        ok: true,
        data: {
          risk_level: result.risk_level,
          message: result.message ?? null,
          reasons: result.reasons,
          model_status: result.model_status ?? null,
          degraded: result.degraded === true
        }
      });
    }
  );

  app.post("/dlp/model-review", { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = modelReviewRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const d = parsed.data;
    const result = await runDlpModelReview({
      prisma,
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      platform: d.platform,
      accountEnvId: d.account_env_id,
      conversationFingerprintHash: d.conversation_fingerprint_hash,
      ruleIds: d.rule_ids,
      message: d.message,
      history: d.history,
      digitUnitCount: d.digit_unit_count,
      riskHash: d.risk_hash,
      pendingExclusionMessageIds: d.pending_exclusion_message_ids,
      triggerText: d.trigger_text
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "DLP_MODEL_REVIEW",
      reasonCode: result.skipped ? "DLP_MODEL_REVIEW_SKIPPED" : "DLP_MODEL_REVIEW",
      resourceType: "dlp_alert",
      resourceId: result.alert_id ?? undefined,
      metadata: {
        success: !result.error,
        skipped: result.skipped,
        risk_level: result.risk_level,
        locked: !!result.locked,
        model_status: result.model_status ?? null,
        degraded: result.degraded === true,
        platform: d.platform,
        reason_count: result.reasons.length,
        no_chat_text_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({
      ok: true,
      data: {
        skipped: result.skipped,
        risk_level: result.risk_level,
        message: result.message ?? null,
        reasons: result.reasons,
        model_status: result.model_status ?? null,
        degraded: result.degraded === true,
        alert_id: result.alert_id ?? null,
        locked: !!result.locked,
        error: result.error ?? null
      }
    });
  });

  // ── 最近10条解锁豁免（出站 message id；主路径由 unlock 从 lock.pending 写入；Agent 仍可补写）──
  const exclusionUpsertSchema = z.object({
    account_env_id: z.string().min(1).max(128),
    platform: z.enum(["whatsapp", "telegram"]),
    conversation_fingerprint_hash: z.string().min(1).max(256),
    message_ids: z.array(z.string().min(1).max(256)).min(1).max(200),
    source_lock_id: z.string().max(64).optional()
  });
  const exclusionListSchema = z.object({
    account_env_id: z.string().min(1),
    platform: z.enum(["whatsapp", "telegram"]),
    conversation_fingerprint_hash: z.string().min(1).optional()
  });

  app.post("/dlp/recent-exclusions", { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = exclusionUpsertSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const d = parsed.data;
    const result = await upsertRecentExclusionMessageIds({
      prisma,
      tenantId: u.tenant_id,
      userId: u.sub,
      accountEnvId: d.account_env_id,
      platform: d.platform,
      conversationHashOrFingerprint: d.conversation_fingerprint_hash,
      conversationHashAlreadyHashed: false,
      messageIds: d.message_ids,
      sourceLockId: d.source_lock_id ?? null,
      createdBy: u.sub
    });
    const conversationHash = hashForLookup(d.conversation_fingerprint_hash);
    await writeAudit(prisma, {
      tenantId: u.tenant_id,
      userId: u.sub,
      role: u.role,
      actionType: "DLP_RECENT_EXCLUSION_UPSERT",
      reasonCode: "DLP_RECENT_EXCLUSION_UPSERT",
      resourceType: "dlp_recent_exclusion",
      resourceId: conversationHash.slice(0, 32),
      metadata: {
        success: true,
        platform: d.platform,
        account_env_id: d.account_env_id,
        inserted: result.inserted,
        requested: result.requested,
        no_chat_text_logged: true
      },
      ip: req.ip,
      userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
    });
    return reply.send({
      ok: true,
      data: { inserted: result.inserted, requested: result.requested, conversation_hash: conversationHash }
    });
  });

  app.get("/dlp/recent-exclusions", { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = exclusionListSchema.safeParse(req.query ?? {});
    if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const d = parsed.data;
    const where: {
      tenantId: string;
      userId: string;
      accountEnvId: string;
      platform: string;
      conversationHash?: string;
    } = {
      tenantId: u.tenant_id,
      userId: u.sub,
      accountEnvId: d.account_env_id,
      platform: d.platform
    };
    if (d.conversation_fingerprint_hash) {
      where.conversationHash = hashForLookup(d.conversation_fingerprint_hash);
    }
    const rows = await prisma.dlpRecentExclusion.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: where.conversationHash ? MAX_RECENT_EXCLUSIONS_PER_ACCOUNT : MAX_RECENT_EXCLUSIONS_PER_ACCOUNT,
      select: {
        messageId: true,
        conversationHash: true,
        platform: true,
        accountEnvId: true,
        createdAt: true
      }
    });
    return reply.send({
      ok: true,
      data: {
        items: rows.map((r) => ({
          message_id: r.messageId,
          conversation_hash: r.conversationHash,
          platform: r.platform,
          account_env_id: r.accountEnvId,
          created_at: r.createdAt
        }))
      }
    });
  });
}
