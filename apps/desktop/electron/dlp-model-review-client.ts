/**
 * Desktop main：DLP Agent 模型判断客户端（走后端 /dlp/model-review，密钥不进 renderer）。
 * 错误/超时按非 high：报警已由后端写好；此处不自动发送 compose。
 */

export type ModelReviewMessage = {
  message_id: string;
  conversation_id: string;
  sender_id: string;
  text: string;
  sent_at: string;
};

export type ModelReviewResponse = {
  skipped?: boolean;
  risk_level?: string;
  message?: string | null;
  reasons?: string[];
  model_status?: string | null;
  degraded?: boolean;
  alert_id?: string | null;
  locked?: boolean;
  error?: string | null;
};

export function isAiReviewActionType(actionType: string): boolean {
  return actionType === "RECENT_MESSAGE_DLP_AI_REVIEW";
}

export function extractAiReviewPayload(ev: Record<string, unknown>): {
  message: ModelReviewMessage | null;
  history: ModelReviewMessage[];
} {
  const msg = ev.ai_review_message;
  const hist = ev.ai_review_history;
  const message =
    msg && typeof msg === "object"
      ? normalizeMsg(msg as Record<string, unknown>)
      : null;
  const history = Array.isArray(hist)
    ? hist
        .map((h) => (h && typeof h === "object" ? normalizeMsg(h as Record<string, unknown>) : null))
        .filter((h): h is ModelReviewMessage => !!h)
        .slice(0, 10)
    : [];
  return { message, history };
}

function normalizeMsg(raw: Record<string, unknown>): ModelReviewMessage | null {
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (!text) return null;
  return {
    message_id: String(raw.message_id || `m-${Date.now()}`).slice(0, 128),
    conversation_id: String(raw.conversation_id || "unknown").slice(0, 128),
    sender_id: String(raw.sender_id || "unknown").slice(0, 128),
    text: text.slice(0, 4000),
    sent_at: String(raw.sent_at || new Date().toISOString()).slice(0, 64)
  };
}

export async function postBackendModelReview(opts: {
  apiBaseUrl: string;
  accessToken: string;
  platform: "whatsapp" | "telegram";
  accountEnvId?: string;
  conversationFingerprintHash?: string;
  ruleIds?: string[];
  digitUnitCount?: number;
  riskHash?: string;
  pendingExclusionMessageIds?: string[];
  /** 桌面端已汇总的触发原文（含最近已发） */
  triggerText?: string;
  message: ModelReviewMessage;
  history: ModelReviewMessage[];
}): Promise<ModelReviewResponse | null> {
  try {
    const res = await fetch(`${opts.apiBaseUrl}/dlp/model-review`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${opts.accessToken}`
      },
      body: JSON.stringify({
        platform: opts.platform,
        account_env_id: opts.accountEnvId,
        conversation_fingerprint_hash: opts.conversationFingerprintHash,
        rule_ids: opts.ruleIds || [],
        digit_unit_count: opts.digitUnitCount,
        risk_hash: opts.riskHash,
        pending_exclusion_message_ids: opts.pendingExclusionMessageIds,
        trigger_text: opts.triggerText,
        message: opts.message,
        history: opts.history
      })
    });
    if (!res.ok) return { risk_level: "low", error: `http_${res.status}`, locked: false };
    const json = (await res.json()) as { data?: ModelReviewResponse };
    return json.data || { risk_level: "low", error: "empty_response", locked: false };
  } catch {
    return { risk_level: "low", error: "network_error", locked: false };
  }
}

export async function fetchModelReviewRuntimeEnabled(opts: {
  apiBaseUrl: string;
  accessToken: string;
}): Promise<boolean | null> {
  try {
    const res = await fetch(`${opts.apiBaseUrl}/dlp/model-review/runtime`, {
      headers: { authorization: `Bearer ${opts.accessToken}` }
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { enabled?: boolean } };
    return json.data?.enabled === true;
  } catch {
    return null;
  }
}
