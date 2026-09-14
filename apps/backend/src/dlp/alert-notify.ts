import type { PrismaClient } from "@prisma/client";
import * as hub from "../im/hub.js";
import { decryptJson, encryptJson } from "../common/utils/encryption.js";
import { outboundFetch } from "../http/proxy.js";
import { readDlpNotifySettings, resolveNotifyEndpoint } from "./notify-settings.js";

const RULE_TYPE_LABEL: Record<string, string> = {
  KEYWORD: "关键词",
  REGEX: "正则",
  SENSITIVE_TYPE: "敏感类型",
  NUMERIC_SEQUENCE: "数字序列",
  DIGIT_WORD_SEQUENCE: "数字词序列",
  MIXED_DIGIT_SEQUENCE: "混合数字序列",
  RECENT_10_WINDOW: "最近10条窗口",
  CUSTOM: "自定义"
};

export interface DlpNotifyContext {
  tenantId: string;
  eventId: string;
  kind: "alert" | "lock";
  username: string | null;
  role: string | null;
  platform: string | null;
  severity: string;
  ruleIds: string[];
  sensitiveTypes: string[];
  counts: Record<string, number>;
  actionTaken: string | null;
  triggerText?: string | null;
  createdAt: Date;
}

function templateVars(ctx: DlpNotifyContext, reason: string): Record<string, string> {
  const counts =
    Object.keys(ctx.counts).length > 0
      ? Object.entries(ctx.counts)
          .map(([k, v]) => `${k}:${v}`)
          .join(" ")
      : "—";
  return {
    username: ctx.username ?? "—",
    role: ctx.role ?? "—",
    platform: ctx.platform ?? "—",
    time: ctx.createdAt.toLocaleString("zh-CN", { hour12: false }),
    reason,
    severity: ctx.severity,
    action: ctx.actionTaken ?? "—",
    sensitive_types: ctx.sensitiveTypes.length ? ctx.sensitiveTypes.join("、") : "—",
    counts,
    alert_id: ctx.eventId,
    kind: ctx.kind === "lock" ? "会话锁定" : "DLP 报警",
    trigger_text: ctx.triggerText?.trim() ? ctx.triggerText.trim().slice(0, 4096) : "—"
  };
}

function applyTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? "");
}

/** @internal exported for unit tests */
export function buildDlpNotifyTemplateVars(ctx: DlpNotifyContext, reason: string): Record<string, string> {
  return templateVars(ctx, reason);
}

function applyTemplateDeep(value: unknown, vars: Record<string, string>): unknown {
  if (typeof value === "string") return applyTemplate(value, vars);
  if (Array.isArray(value)) return value.map((v) => applyTemplateDeep(v, vars));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, applyTemplateDeep(v, vars)])
    );
  }
  return value;
}

/** @internal exported for unit tests */
export function formatRuleHitSummary(
  ruleIds: string[],
  policies: Array<{ id: string; name: string; ruleType: string }>
): string {
  if (!ruleIds.length) return "—";
  const byId = new Map(policies.map((p) => [p.id, p]));
  const groups = new Map<string, string[]>();
  const unknown: string[] = [];
  for (const id of ruleIds) {
    const p = byId.get(id);
    if (!p) {
      unknown.push(id);
      continue;
    }
    const typeLabel = RULE_TYPE_LABEL[p.ruleType] ?? p.ruleType;
    const names = groups.get(typeLabel) ?? [];
    names.push(p.name);
    groups.set(typeLabel, names);
  }
  const parts = Array.from(groups.entries()).map(([typeLabel, names]) => `${typeLabel} · ${names.join("、")}`);
  if (unknown.length) parts.push(...unknown);
  return parts.length ? parts.join("；") : "—";
}

export async function buildRuleSummary(
  prisma: PrismaClient,
  tenantId: string,
  ruleIds: string[]
): Promise<string> {
  if (!ruleIds.length) return "—";
  if (ruleIds.includes("seed_l3_delete_has_digit")) return "违规删除";
  if (ruleIds.includes("seed_l3_delete_chat")) return "违规删除聊天";
  if (ruleIds.includes("seed_l3_clear_chat")) return "违规清空聊天";
  if (ruleIds.includes("seed_l3_leave_group")) return "进行退群操作";
  const policies = await prisma.dlpPolicy.findMany({
    where: { tenantId, id: { in: ruleIds }, deletedAt: null },
    select: { id: true, name: true, ruleType: true }
  });
  return formatRuleHitSummary(ruleIds, policies);
}

async function countPendingAlerts(prisma: PrismaClient, tenantId: string): Promise<number> {
  return prisma.dlpAlert.count({ where: { tenantId, status: "open" } });
}

export type TelegramNotifyStatus = "sent" | "failed" | "disabled" | "not_configured";

async function persistAlertTelegramNotifyStatus(
  prisma: PrismaClient,
  tenantId: string,
  alertId: string,
  status: TelegramNotifyStatus,
  error?: string
): Promise<void> {
  if (!alertId || alertId === "test") return;
  const row = await prisma.dlpAlert.findFirst({ where: { id: alertId, tenantId } });
  if (!row) return;
  const meta = decryptJson<Record<string, unknown>>(row.metadataEncrypted);
  const next: Record<string, unknown> = {
    ...meta,
    telegram_notify_status: status,
    telegram_notify_at: new Date().toISOString()
  };
  if (error) next.telegram_notify_error = error.slice(0, 160);
  await prisma.dlpAlert.update({
    where: { id: alertId },
    data: { metadataEncrypted: encryptJson(next) }
  });
}

async function sendTelegramNotify(
  settings: Awaited<ReturnType<typeof readDlpNotifySettings>>,
  ctx: DlpNotifyContext,
  reason: string
): Promise<void> {
  const endpoint = resolveNotifyEndpoint(settings);
  if (!endpoint) return;
  const vars = templateVars(ctx, reason);
  const body = applyTemplateDeep(settings.request_body, vars);
  let res: Response;
  try {
    res = await outboundFetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000)
    });
  } catch (e) {
    const cause = e instanceof Error && "cause" in e ? String((e as Error & { cause?: unknown }).cause) : "";
    const hint = cause.includes("ECONNREFUSED") || cause.includes("ENOTFOUND") || cause.includes("ETIMEDOUT")
      ? "（后端无法连接 Telegram，请配置 TRANSLATION_HTTPS_PROXY 出站代理）"
      : "";
    throw new Error(`telegram_network_error:${e instanceof Error ? e.message : String(e)}${hint}`);
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`telegram_notify_failed:${res.status}:${errText.slice(0, 120)}`);
  }
}

/** WS 实况推送 + 可选 Telegram 频道通知（fire-and-forget）。 */
export async function dispatchDlpAlertNotification(
  prisma: PrismaClient,
  ctx: DlpNotifyContext
): Promise<void> {
  const [reason, pendingCount] = await Promise.all([
    buildRuleSummary(prisma, ctx.tenantId, ctx.ruleIds),
    countPendingAlerts(prisma, ctx.tenantId)
  ]);

  hub.sendToTenant(ctx.tenantId, "dlp.alert.created", {
    id: ctx.eventId,
    kind: ctx.kind,
    username: ctx.username,
    role: ctx.role,
    platform: ctx.platform,
    reason,
    severity: ctx.severity,
    created_at: ctx.createdAt.toISOString(),
    pending_count: pendingCount
  });

  const settings = await readDlpNotifySettings(prisma, ctx.tenantId);
  if (!settings.enabled) {
    await persistAlertTelegramNotifyStatus(prisma, ctx.tenantId, ctx.eventId, "disabled");
    return;
  }
  const endpoint = resolveNotifyEndpoint(settings);
  if (!endpoint) {
    await persistAlertTelegramNotifyStatus(prisma, ctx.tenantId, ctx.eventId, "not_configured");
    return;
  }
  try {
    await sendTelegramNotify(settings, ctx, reason);
    await persistAlertTelegramNotifyStatus(prisma, ctx.tenantId, ctx.eventId, "sent");
  } catch (e) {
    await persistAlertTelegramNotifyStatus(
      prisma,
      ctx.tenantId,
      ctx.eventId,
      "failed",
      e instanceof Error ? e.message : String(e)
    );
  }
}

/** 管理员测试推送（同步，返回 HTTP 状态）。 */
export async function testDlpTelegramNotify(
  prisma: PrismaClient,
  tenantId: string,
  sample?: Partial<DlpNotifyContext>
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const settings = await readDlpNotifySettings(prisma, tenantId);
  const endpoint = resolveNotifyEndpoint(settings);
  if (!endpoint) return { ok: false, error: "endpoint_not_configured" };
  const ctx: DlpNotifyContext = {
    tenantId,
    eventId: "test",
    kind: "alert",
    username: sample?.username ?? "test_user",
    role: sample?.role ?? "Agent",
    platform: sample?.platform ?? "whatsapp",
    severity: sample?.severity ?? "high",
    ruleIds: sample?.ruleIds ?? [],
    sensitiveTypes: sample?.sensitiveTypes ?? ["BANK_CARD"],
    counts: sample?.counts ?? { BANK_CARD: 1 },
    actionTaken: sample?.actionTaken ?? "alert_only",
    triggerText: sample?.triggerText ?? "示例触发内容（测试推送）",
    createdAt: new Date()
  };
  const reason =
    sample?.ruleIds?.length
      ? await buildRuleSummary(prisma, tenantId, sample.ruleIds)
      : "敏感类型 · 测试规则";
  try {
    await sendTelegramNotify(settings, ctx, reason);
    return { ok: true, status: 200 };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}
