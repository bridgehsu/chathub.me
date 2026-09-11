import type { PrismaClient } from "@prisma/client";
import { encryptJson, hashForLookup } from "../common/utils/encryption.js";
import { dispatchDlpAlertNotification } from "./alert-notify.js";
import {
  readDlpModelReviewSettings,
  resolveModelReviewEndpoint,
  type DlpModelReviewSettings
} from "./model-review-settings.js";
import { sessionLockDedupKey, upsertSessionLock } from "./session-locks.js";
import { upsertRecentExclusionMessageIds } from "./recent-exclusions.js";

export const MODEL_REVIEW_TIMEOUT_MS = 75_000;
export const MODEL_REVIEW_CONNECT_HINT_MS = 5_000;

export interface ModelReviewMessage {
  message_id: string;
  conversation_id: string;
  sender_id: string;
  text: string;
  sent_at: string;
}

export interface ModelReviewAgentResponse {
  risk_level: "high" | "low" | string;
  message?: string;
  reasons?: string[];
  model_status?: string;
  degraded?: boolean;
  [key: string]: unknown;
}

export interface ModelReviewResult {
  skipped: boolean;
  risk_level: "high" | "low" | string;
  message?: string;
  reasons: string[];
  model_status?: string;
  degraded?: boolean;
  alert_id?: string;
  locked?: boolean;
  agent?: ModelReviewAgentResponse | null;
  error?: string;
}

function normalizeBaseMessage(raw: ModelReviewMessage, fallbackId: string): ModelReviewMessage {
  return {
    message_id: String(raw.message_id || fallbackId).slice(0, 128),
    conversation_id: String(raw.conversation_id || "unknown").slice(0, 128),
    sender_id: String(raw.sender_id || "unknown").slice(0, 128),
    text: String(raw.text || "").slice(0, 4000),
    sent_at: String(raw.sent_at || new Date().toISOString())
  };
}

export function buildAgentReviewBody(
  settings: DlpModelReviewSettings,
  message: ModelReviewMessage,
  history: ModelReviewMessage[]
): { message: ModelReviewMessage; history: ModelReviewMessage[]; default_region: string } {
  const hist = (history || [])
    .slice(0, 10)
    .map((h, i) => normalizeBaseMessage(h, `hist-${i + 1}`))
    .filter((h) => h.text.trim().length > 0);
  return {
    message: normalizeBaseMessage(message, "current"),
    history: hist,
    default_region: settings.default_region || "CN"
  };
}

/**
 * 与桌面端 recent-10 报警一致：history 已发消息 + 当前草稿，全部记入 trigger_text。
 * 低风险 / 高风险同一格式，避免详情页只剩一条触发草稿。
 */
export function buildModelReviewTriggerText(
  message: ModelReviewMessage,
  history: ModelReviewMessage[],
  opts?: { draftLabel?: string }
): string {
  const parts: string[] = [];
  const hist = (history || []).slice(0, 10);
  for (let i = 0; i < hist.length; i++) {
    const t = String(hist[i]?.text || "").trim();
    if (!t) continue;
    parts.push(`[已发送${i + 1}] ${t}`);
  }
  const draft = String(message?.text || "").trim();
  if (draft) {
    parts.push(`[${opts?.draftLabel || "阻止发送"}] ${draft}`);
  }
  return parts.join("\n").slice(0, 4096);
}

export async function proxyAgentModelReview(
  settings: DlpModelReviewSettings,
  message: ModelReviewMessage,
  history: ModelReviewMessage[]
): Promise<{ ok: true; data: ModelReviewAgentResponse } | { ok: false; error: string; status?: number }> {
  const endpoint = resolveModelReviewEndpoint(settings);
  const apiKey = settings.api_key?.trim();
  if (!endpoint) return { ok: false, error: "endpoint_not_configured" };
  if (!apiKey) return { ok: false, error: "api_key_not_configured" };

  const body = buildAgentReviewBody(settings, message, history);
  if (!body.message.text.trim()) return { ok: false, error: "empty_message_text" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_REVIEW_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    if (!res.ok) {
      return { ok: false, error: `agent_http_${res.status}`, status: res.status };
    }
    const json = (await res.json()) as ModelReviewAgentResponse;
    const risk =
      typeof json.risk_level === "string" && json.risk_level.trim()
        ? json.risk_level.trim().toLowerCase()
        : "low";
    return {
      ok: true,
      data: {
        ...json,
        risk_level: risk,
        reasons: Array.isArray(json.reasons)
          ? json.reasons.filter((r): r is string => typeof r === "string").slice(0, 32)
          : [],
        message: typeof json.message === "string" ? json.message : undefined,
        model_status: typeof json.model_status === "string" ? json.model_status : undefined,
        degraded: json.degraded === true
      }
    };
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    if (name === "AbortError") return { ok: false, error: "agent_timeout" };
    return { ok: false, error: "agent_unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

/** 管理端「测试调用」：用样例 payload 打 Agent，不写报警、不锁会话。 */
export async function testDlpModelReview(
  prisma: PrismaClient,
  tenantId: string
): Promise<
  | {
      ok: true;
      risk_level: string;
      message?: string;
      reasons: string[];
      model_status?: string;
      degraded?: boolean;
    }
  | { ok: false; error: string; status?: number }
> {
  const settings = await readDlpModelReviewSettings(prisma, tenantId);
  if (!settings.endpoint_url.trim() && !resolveModelReviewEndpoint(settings)) {
    return { ok: false, error: "endpoint_not_configured" };
  }
  if (!settings.api_key?.trim()) {
    return { ok: false, error: "api_key_not_configured" };
  }
  const now = new Date();
  const sentAt = new Date(now.getTime() - 20_000).toISOString();
  const currentAt = now.toISOString();
  const proxied = await proxyAgentModelReview(
    settings,
    {
      message_id: "admin-test-current",
      conversation_id: "admin-test-conversation",
      sender_id: "admin-test-user",
      text: "后四位 0123",
      sent_at: currentAt
    },
    [
      {
        message_id: "admin-test-hist-1",
        conversation_id: "admin-test-conversation",
        sender_id: "admin-test-user",
        text: "WhatsApp +1 202 555",
        sent_at: sentAt
      }
    ]
  );
  if (!proxied.ok) {
    return { ok: false, error: proxied.error, status: proxied.status };
  }
  return {
    ok: true,
    risk_level: String(proxied.data.risk_level || "low"),
    message: proxied.data.message,
    reasons: proxied.data.reasons || [],
    model_status: proxied.data.model_status,
    degraded: proxied.data.degraded === true
  };
}

export interface RunModelReviewInput {
  prisma: PrismaClient;
  tenantId: string;
  userId: string;
  role: string;
  platform: string;
  accountEnvId?: string | null;
  conversationFingerprintHash?: string | null;
  ruleIds?: string[];
  message: ModelReviewMessage;
  history?: ModelReviewMessage[];
  digitUnitCount?: number;
  riskHash?: string | null;
  pendingExclusionMessageIds?: string[] | null;
  /** 桌面端已拼好的触发原文（含 history）；缺省则后端用 history+message 组装 */
  triggerText?: string | null;
  /** 关闭时是否跳过（默认 true） */
  allowSkipWhenDisabled?: boolean;
}

/**
 * 桌面端 recent-10 命中后调用：代理 Agent → 建报警；high 时再会话锁。
 * 失败/超时时按非 high 处理（报警 + 不锁），由调用方决定是否放行发送。
 */
export async function runDlpModelReview(input: RunModelReviewInput): Promise<ModelReviewResult> {
  const settings = await readDlpModelReviewSettings(input.prisma, input.tenantId);
  if (!settings.enabled) {
    if (input.allowSkipWhenDisabled === false) {
      return { skipped: true, risk_level: "low", reasons: [], error: "model_review_disabled" };
    }
    return { skipped: true, risk_level: "low", reasons: [] };
  }

  const history = input.history ?? [];
  const proxied = await proxyAgentModelReview(settings, input.message, history);

  let riskLevel: string = "low";
  let reasons: string[] = [];
  let agentMessage: string | undefined;
  let modelStatus: string | undefined;
  let degraded: boolean | undefined;
  let agent: ModelReviewAgentResponse | null = null;
  let error: string | undefined;

  if (proxied.ok) {
    agent = proxied.data;
    riskLevel = proxied.data.risk_level || "low";
    reasons = proxied.data.reasons || [];
    agentMessage = proxied.data.message;
    modelStatus = proxied.data.model_status;
    degraded = proxied.data.degraded;
  } else {
    error = proxied.error;
    riskLevel = "low";
    reasons = [`模型判断调用失败：${proxied.error}`];
    agentMessage = "模型判断失败";
    modelStatus = "error";
    degraded = true;
  }

  const isHigh = riskLevel === "high";
  const providedTrigger =
    typeof input.triggerText === "string" && input.triggerText.trim()
      ? input.triggerText.trim().slice(0, 4096)
      : "";
  const triggerText =
    providedTrigger ||
    buildModelReviewTriggerText(input.message, history);
  const alertUser = await input.prisma.user.findUnique({
    where: { id: input.userId },
    select: { username: true }
  });
  const resolvedLevel = isHigh ? "LEVEL_1_LOCK_CHAT" : "LEVEL_3_ALERT_ONLY";
  const actionTaken = isHigh ? "lock_chat" : "alert_only";
  const metadata = {
    sensitive_types: ["NUMERIC_SEQUENCE"],
    counts: typeof input.digitUnitCount === "number" ? { digit_unit_count: input.digitUnitCount } : {},
    reason_code: "ai_model_review",
    level: resolvedLevel,
    risk_hash: input.riskHash ?? null,
    username: alertUser?.username ?? null,
    trigger_text: triggerText || null,
    ai_risk_level: riskLevel,
    ai_reasons: reasons,
    ai_message: agentMessage ?? null,
    model_status: modelStatus ?? null,
    degraded: degraded === true,
    no_chat_text_logged: !triggerText,
    no_sensitive_value_logged: true
  };

  const created = await input.prisma.dlpAlert.create({
    data: {
      tenantId: input.tenantId,
      severity: isHigh ? "critical" : "high",
      status: "open",
      source: "ai_model_review",
      userId: input.userId,
      role: input.role,
      platform: input.platform,
      conversationHash: input.conversationFingerprintHash
        ? hashForLookup(input.conversationFingerprintHash)
        : null,
      ruleIds: JSON.stringify(input.ruleIds ?? []),
      actionTaken,
      metadataEncrypted: encryptJson(metadata),
      dedupKey: input.riskHash
        ? `ai_review:${input.userId}:${input.riskHash}`.slice(0, 190)
        : null
    }
  });

  for (const pid of input.ruleIds ?? []) {
    await input.prisma.dlpPolicyHit.create({
      data: {
        tenantId: input.tenantId,
        policyId: pid,
        userId: input.userId,
        role: input.role,
        platform: input.platform,
        conversationHash: input.conversationFingerprintHash
          ? hashForLookup(input.conversationFingerprintHash)
          : null,
        riskHash: input.riskHash ?? null,
        level: resolvedLevel,
        actionTaken,
        sensitiveTypes: JSON.stringify(["NUMERIC_SEQUENCE"]),
        hitCounts: JSON.stringify(metadata.counts),
        metadataEncrypted: encryptJson(metadata),
        dedupKey: created.dedupKey
      }
    });
  }

  let locked = false;
  if (isHigh) {
    await upsertSessionLock({
      prisma: input.prisma,
      tenantId: input.tenantId,
      userId: input.userId,
      username: alertUser?.username ?? null,
      role: input.role,
      platform: input.platform,
      accountEnvId: input.accountEnvId ?? null,
      conversationFingerprintHash: input.conversationFingerprintHash ?? null,
      lockSource: "recent_message_dlp",
      ruleIds: input.ruleIds ?? [],
      lockReason: "ai_model_review_high",
      metadata: {
        sensitive_types: ["NUMERIC_SEQUENCE"],
        counts: metadata.counts,
        risk_hash: input.riskHash ?? null,
        level: resolvedLevel,
        ai_risk_level: riskLevel,
        ai_reasons: reasons,
        reason_code: "ai_model_review"
      },
      dedupKey: sessionLockDedupKey(input.userId),
      alertId: created.id,
      pendingExclusionMessageIds: input.pendingExclusionMessageIds ?? null
    });
    locked = true;
  } else if (
    Array.isArray(input.pendingExclusionMessageIds) &&
    input.pendingExclusionMessageIds.length > 0 &&
    String(input.accountEnvId || "").trim()
  ) {
    // 低风险放行：立刻把窗口内已命中出站气泡写入豁免，避免同一拆分窗口反复打 AI
    await upsertRecentExclusionMessageIds({
      prisma: input.prisma,
      tenantId: input.tenantId,
      userId: input.userId,
      accountEnvId: String(input.accountEnvId).trim(),
      platform: input.platform || "whatsapp",
      conversationHashOrFingerprint:
        String(input.conversationFingerprintHash || "").trim() || "__account_scope__",
      conversationHashAlreadyHashed: false,
      messageIds: input.pendingExclusionMessageIds,
      createdBy: input.userId
    });
  }

  void dispatchDlpAlertNotification(input.prisma, {
    tenantId: input.tenantId,
    eventId: created.id,
    kind: isHigh ? "lock" : "alert",
    username: alertUser?.username ?? null,
    role: input.role,
    platform: input.platform,
    severity: isHigh ? "critical" : "high",
    ruleIds: input.ruleIds ?? [],
    sensitiveTypes: ["NUMERIC_SEQUENCE"],
    counts: metadata.counts as Record<string, number>,
    actionTaken,
    triggerText: triggerText || null,
    createdAt: created.createdAt
  }).catch(() => undefined);

  return {
    skipped: false,
    risk_level: riskLevel,
    message: agentMessage,
    reasons,
    model_status: modelStatus,
    degraded,
    alert_id: created.id,
    locked,
    agent,
    ...(error ? { error } : {})
  };
}
