import { redactText } from "./redaction.js";
import { hashStr } from "./wa-visible-redaction.js";
import { detectNumericRisk, aggregateRecentRisk } from "./numeric-sequence-detector.js";

/*
 * M3.11 — 三级可配置 DLP 策略引擎（纯函数）。后台可配置规则，客户端本地评估。
 * 红线：output / metadata 绝不含原文（text 仅内存评估）；只回 类型/数量/不可逆 hash/policy_id/level/action。
 * 复用：redactText（敏感类型）、detectNumericRisk/aggregateRecentRisk（数字）、hashStr（不可逆 hash）。
 */

export type DlpLevel = "LEVEL_1_LOCK_CHAT" | "LEVEL_2_REPLACE_AND_ALERT" | "LEVEL_3_ALERT_ONLY";
export type DlpRuleType =
  | "KEYWORD"
  | "REGEX"
  | "SENSITIVE_TYPE"
  | "NUMERIC_SEQUENCE"
  | "DIGIT_WORD_SEQUENCE"
  | "MIXED_DIGIT_SEQUENCE"
  | "RECENT_10_WINDOW"
  | "CUSTOM";
export type DlpDirection = "incoming" | "outgoing" | "recent_window" | "both" | "all";

export interface DlpConditions {
  keywords?: string[];
  regex?: string;
  sensitive_types?: string[]; // PHONE / EMAIL / ADDRESS / BANK_CARD / CRYPTO_ADDRESS / MNEMONIC
  digit_unit_threshold?: number;
  recent_window_size?: number;
}

export interface DlpPolicy {
  id: string;
  name: string;
  description?: string;
  level: DlpLevel;
  rule_type: DlpRuleType;
  enabled: boolean;
  priority: number;
  conditions: DlpConditions;
  actions: string[]; // lock_chat / replace_with_placeholder / alert_only / block_send / warn_user / require_admin_unlock / backend_alert
  placeholder?: string;
  applies_to_roles?: string[]; // 空 = 所有角色
  applies_to_platforms?: string[]; // 空 = 所有平台
  scan_direction?: DlpDirection;
}

export interface DlpEvalInput {
  direction: DlpDirection;
  platform: string;
  role: string;
  text?: string; // 单条消息（仅内存）
  recentMessages?: string[]; // 最近 N 条（仅内存）
  message_fingerprint_hash?: string;
  conversation_fingerprint_hash?: string;
}

export interface DlpEvalOutput {
  matched: boolean;
  highest_level: DlpLevel | "none";
  action: "lock_chat" | "replace_with_placeholder" | "alert_only" | "none";
  matched_policy_ids: string[];
  matched_policy_names: string[];
  levels: DlpLevel[];
  sensitive_types: string[];
  counts: Record<string, number>;
  risk_hash: string;
  reason_code: string;
  placeholder: string;
  no_chat_text_logged: true;
  no_sensitive_value_logged: true;
}

const LEVEL_RANK: Record<DlpLevel, number> = {
  LEVEL_1_LOCK_CHAT: 3,
  LEVEL_2_REPLACE_AND_ALERT: 2,
  LEVEL_3_ALERT_ONLY: 1
};
const LEVEL_ACTION: Record<DlpLevel, DlpEvalOutput["action"]> = {
  LEVEL_1_LOCK_CHAT: "lock_chat",
  LEVEL_2_REPLACE_AND_ALERT: "replace_with_placeholder",
  LEVEL_3_ALERT_ONLY: "alert_only"
};
const SENSITIVE_COUNT_KEY: Record<string, "phone" | "email" | "address" | "bankCard" | "crypto" | "mnemonic"> = {
  PHONE: "phone",
  EMAIL: "email",
  ADDRESS: "address",
  BANK_CARD: "bankCard",
  CRYPTO_ADDRESS: "crypto",
  MNEMONIC: "mnemonic"
};

export const DEFAULT_PLACEHOLDER = "🔒";

function scopeMatches(policy: DlpPolicy, input: DlpEvalInput): boolean {
  const roles = policy.applies_to_roles;
  if (roles && roles.length && roles.indexOf(input.role) < 0) return false;
  const platforms = policy.applies_to_platforms;
  if (platforms && platforms.length && platforms.indexOf(input.platform) < 0) return false;
  const dir = policy.scan_direction || "all";
  if (dir !== "all" && dir !== "both" && dir !== input.direction) {
    // recent_window 规则只在 recent_window 评估时生效；outgoing/incoming 同理
    if (!(dir === "recent_window" && input.direction === "recent_window")) return false;
  }
  return true;
}

/** 评估单条策略：返回命中的敏感类型 + 计数（无原文）。 */
function evalPolicy(policy: DlpPolicy, input: DlpEvalInput): { hit: boolean; types: string[]; counts: Record<string, number> } {
  const types: string[] = [];
  const counts: Record<string, number> = {};
  const text = input.text || "";
  const c = policy.conditions || {};

  const addSensitive = (): void => {
    if (!text) return;
    let red;
    try {
      red = redactText(text);
    } catch {
      return;
    }
    const wanted = c.sensitive_types && c.sensitive_types.length ? c.sensitive_types : Object.keys(SENSITIVE_COUNT_KEY);
    for (const st of wanted) {
      const key = SENSITIVE_COUNT_KEY[st];
      if (key && red.counts[key] > 0) {
        types.push(st);
        counts[st] = (counts[st] || 0) + red.counts[key];
      }
    }
  };

  switch (policy.rule_type) {
    case "KEYWORD": {
      const lower = text.toLowerCase();
      for (const kw of c.keywords || []) {
        if (kw && lower.indexOf(kw.toLowerCase()) >= 0) {
          types.push("KEYWORD");
          counts.KEYWORD = (counts.KEYWORD || 0) + 1;
        }
      }
      break;
    }
    case "REGEX": {
      if (c.regex && text) {
        try {
          if (new RegExp(c.regex).test(text)) {
            types.push("REGEX");
            counts.REGEX = 1;
          }
        } catch {
          /* 无效正则忽略 */
        }
      }
      break;
    }
    case "SENSITIVE_TYPE":
      addSensitive();
      break;
    case "NUMERIC_SEQUENCE":
    case "DIGIT_WORD_SEQUENCE":
    case "MIXED_DIGIT_SEQUENCE": {
      const d = detectNumericRisk(text);
      if (d.risk_types.indexOf(policy.rule_type === "NUMERIC_SEQUENCE" ? "PHONE_LIKE_SEQUENCE" : policy.rule_type) >= 0) {
        types.push(policy.rule_type);
        counts[policy.rule_type] = d.digit_unit_count;
      }
      break;
    }
    case "RECENT_10_WINDOW": {
      const threshold = c.digit_unit_threshold || 9;
      const agg = aggregateRecentRisk(input.recentMessages || [], {
        threshold,
        windowSize: c.recent_window_size
      });
      if (agg.digit_unit_count >= threshold) {
        types.push("RECENT_10_WINDOW");
        counts.RECENT_10_WINDOW = agg.digit_unit_count;
        for (const t of agg.risk_types) if (types.indexOf(t) < 0) types.push(t);
      }
      break;
    }
    case "CUSTOM": {
      const lower = text.toLowerCase();
      for (const kw of c.keywords || []) if (kw && lower.indexOf(kw.toLowerCase()) >= 0) { types.push("KEYWORD"); counts.KEYWORD = (counts.KEYWORD || 0) + 1; }
      addSensitive();
      const d = detectNumericRisk(text);
      if (d.risk_detected) { for (const t of d.risk_types) if (types.indexOf(t) < 0) types.push(t); }
      break;
    }
    default:
      break;
  }
  return { hit: types.length > 0, types, counts };
}

/** 三级策略评估：多规则命中取最高等级；输出 metadata-only（无原文）。 */
export function evaluateDlpPolicies(input: DlpEvalInput, policies: DlpPolicy[]): DlpEvalOutput {
  const matchedIds: string[] = [];
  const matchedNames: string[] = [];
  const levels: DlpLevel[] = [];
  const allTypes: string[] = [];
  const counts: Record<string, number> = {};
  let bestLevel: DlpLevel | "none" = "none";
  let bestRank = 0;
  let placeholder = DEFAULT_PLACEHOLDER;

  const sorted = (policies || []).slice().sort((a, b) => (b.priority || 0) - (a.priority || 0));
  for (const policy of sorted) {
    if (!policy.enabled) continue;
    if (!scopeMatches(policy, input)) continue;
    const r = evalPolicy(policy, input);
    if (!r.hit) continue;
    matchedIds.push(policy.id);
    matchedNames.push(policy.name);
    levels.push(policy.level);
    for (const t of r.types) if (allTypes.indexOf(t) < 0) allTypes.push(t);
    for (const k of Object.keys(r.counts)) counts[k] = (counts[k] || 0) + r.counts[k];
    const rank = LEVEL_RANK[policy.level];
    if (rank > bestRank) {
      bestRank = rank;
      bestLevel = policy.level;
      placeholder = policy.placeholder || DEFAULT_PLACEHOLDER;
    }
  }

  const matched = matchedIds.length > 0;
  const action = matched && bestLevel !== "none" ? LEVEL_ACTION[bestLevel] : "none";
  const totalUnits = Object.keys(counts).reduce((a, k) => a + (counts[k] || 0), 0);
  const risk_hash = hashStr("dlp|" + matchedIds.slice().sort().join(",") + "|" + allTypes.slice().sort().join(",") + "|bucket:" + Math.min(totalUnits, 60));
  const reason_code = !matched ? "no_match" : bestLevel === "LEVEL_1_LOCK_CHAT" ? "level1_lock" : bestLevel === "LEVEL_2_REPLACE_AND_ALERT" ? "level2_replace" : "level3_alert";

  return {
    matched,
    highest_level: bestLevel,
    action,
    matched_policy_ids: matchedIds,
    matched_policy_names: matchedNames,
    levels,
    sensitive_types: allTypes,
    counts,
    risk_hash,
    reason_code,
    placeholder,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  };
}

/** MVP 默认 seed 规则（7 条）。后台不可用时作 fallback 缓存；后台 seed 同源。 */
export const DEFAULT_DLP_POLICIES: DlpPolicy[] = [
  {
    id: "seed_l1_recent10_numeric",
    name: "最近10条长数字锁定",
    level: "LEVEL_1_LOCK_CHAT",
    rule_type: "RECENT_10_WINDOW",
    enabled: true,
    priority: 100,
    conditions: { digit_unit_threshold: 9, recent_window_size: 10 },
    actions: ["lock_chat", "require_admin_unlock", "backend_alert"],
    scan_direction: "recent_window"
  },
  {
    id: "seed_l1_crypto",
    name: "加密货币地址外泄锁定",
    level: "LEVEL_1_LOCK_CHAT",
    rule_type: "SENSITIVE_TYPE",
    enabled: true,
    priority: 95,
    conditions: { sensitive_types: ["CRYPTO_ADDRESS"] },
    actions: ["lock_chat", "require_admin_unlock", "backend_alert"],
    scan_direction: "all"
  },
  {
    id: "seed_l1_bankcard",
    name: "银行卡号外泄锁定",
    level: "LEVEL_1_LOCK_CHAT",
    rule_type: "SENSITIVE_TYPE",
    enabled: true,
    priority: 95,
    conditions: { sensitive_types: ["BANK_CARD"] },
    actions: ["lock_chat", "require_admin_unlock", "backend_alert"],
    scan_direction: "all"
  },
  {
    id: "seed_l1_mnemonic",
    name: "助记词外泄锁定",
    level: "LEVEL_1_LOCK_CHAT",
    rule_type: "SENSITIVE_TYPE",
    enabled: true,
    priority: 95,
    conditions: { sensitive_types: ["MNEMONIC"] },
    actions: ["lock_chat", "require_admin_unlock", "backend_alert"],
    scan_direction: "all"
  },
  {
    id: "seed_l2_phone",
    name: "手机号替换发送",
    level: "LEVEL_2_REPLACE_AND_ALERT",
    rule_type: "SENSITIVE_TYPE",
    enabled: true,
    priority: 60,
    conditions: { sensitive_types: ["PHONE"] },
    actions: ["replace_with_placeholder", "block_send", "backend_alert"],
    placeholder: "🔒",
    scan_direction: "outgoing"
  },
  {
    id: "seed_l2_email",
    name: "邮箱替换发送",
    level: "LEVEL_2_REPLACE_AND_ALERT",
    rule_type: "SENSITIVE_TYPE",
    enabled: true,
    priority: 60,
    conditions: { sensitive_types: ["EMAIL"] },
    actions: ["replace_with_placeholder", "block_send", "backend_alert"],
    placeholder: "🔒",
    scan_direction: "outgoing"
  },
  {
    id: "seed_l3_keywords",
    name: "观察关键词报警",
    level: "LEVEL_3_ALERT_ONLY",
    rule_type: "KEYWORD",
    enabled: true,
    priority: 20,
    conditions: { keywords: ["充值", "钱包", "私下联系"] },
    actions: ["alert_only", "backend_alert"],
    scan_direction: "all"
  },
  {
    id: "seed_l3_delete_has_digit",
    name: "违规删除",
    level: "LEVEL_3_ALERT_ONLY",
    rule_type: "CUSTOM",
    enabled: true,
    priority: 25,
    conditions: {},
    actions: ["block_delete", "backend_alert"],
    scan_direction: "all"
  }
];
