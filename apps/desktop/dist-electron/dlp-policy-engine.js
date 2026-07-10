"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_DLP_POLICIES = exports.DEFAULT_PLACEHOLDER = void 0;
exports.evaluateDlpPolicies = evaluateDlpPolicies;
const redaction_js_1 = require("./redaction.js");
const wa_visible_redaction_js_1 = require("./wa-visible-redaction.js");
const numeric_sequence_detector_js_1 = require("./numeric-sequence-detector.js");
const LEVEL_RANK = {
    LEVEL_1_LOCK_CHAT: 3,
    LEVEL_2_REPLACE_AND_ALERT: 2,
    LEVEL_3_ALERT_ONLY: 1
};
const LEVEL_ACTION = {
    LEVEL_1_LOCK_CHAT: "lock_chat",
    LEVEL_2_REPLACE_AND_ALERT: "replace_with_placeholder",
    LEVEL_3_ALERT_ONLY: "alert_only"
};
const SENSITIVE_COUNT_KEY = {
    PHONE: "phone",
    EMAIL: "email",
    ADDRESS: "address",
    BANK_CARD: "bankCard",
    CRYPTO_ADDRESS: "crypto",
    MNEMONIC: "mnemonic"
};
exports.DEFAULT_PLACEHOLDER = "🔒";
function scopeMatches(policy, input) {
    const roles = policy.applies_to_roles;
    if (roles && roles.length && roles.indexOf(input.role) < 0)
        return false;
    const platforms = policy.applies_to_platforms;
    if (platforms && platforms.length && platforms.indexOf(input.platform) < 0)
        return false;
    const dir = policy.scan_direction || "all";
    if (dir !== "all" && dir !== "both" && dir !== input.direction) {
        // recent_window 规则只在 recent_window 评估时生效；outgoing/incoming 同理
        if (!(dir === "recent_window" && input.direction === "recent_window"))
            return false;
    }
    return true;
}
/** 评估单条策略：返回命中的敏感类型 + 计数（无原文）。 */
function evalPolicy(policy, input) {
    const types = [];
    const counts = {};
    const text = input.text || "";
    const c = policy.conditions || {};
    const addSensitive = () => {
        if (!text)
            return;
        let red;
        try {
            red = (0, redaction_js_1.redactText)(text);
        }
        catch {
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
                }
                catch {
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
            const d = (0, numeric_sequence_detector_js_1.detectNumericRisk)(text);
            if (d.risk_types.indexOf(policy.rule_type === "NUMERIC_SEQUENCE" ? "PHONE_LIKE_SEQUENCE" : policy.rule_type) >= 0) {
                types.push(policy.rule_type);
                counts[policy.rule_type] = d.digit_unit_count;
            }
            break;
        }
        case "RECENT_10_WINDOW": {
            const agg = (0, numeric_sequence_detector_js_1.aggregateRecentRisk)(input.recentMessages || []);
            const threshold = c.digit_unit_threshold || 9;
            if (agg.digit_unit_count >= threshold) {
                types.push("RECENT_10_WINDOW");
                counts.RECENT_10_WINDOW = agg.digit_unit_count;
                for (const t of agg.risk_types)
                    if (types.indexOf(t) < 0)
                        types.push(t);
            }
            break;
        }
        case "CUSTOM": {
            const lower = text.toLowerCase();
            for (const kw of c.keywords || [])
                if (kw && lower.indexOf(kw.toLowerCase()) >= 0) {
                    types.push("KEYWORD");
                    counts.KEYWORD = (counts.KEYWORD || 0) + 1;
                }
            addSensitive();
            const d = (0, numeric_sequence_detector_js_1.detectNumericRisk)(text);
            if (d.risk_detected) {
                for (const t of d.risk_types)
                    if (types.indexOf(t) < 0)
                        types.push(t);
            }
            break;
        }
        default:
            break;
    }
    return { hit: types.length > 0, types, counts };
}
/** 三级策略评估：多规则命中取最高等级；输出 metadata-only（无原文）。 */
function evaluateDlpPolicies(input, policies) {
    const matchedIds = [];
    const matchedNames = [];
    const levels = [];
    const allTypes = [];
    const counts = {};
    let bestLevel = "none";
    let bestRank = 0;
    let placeholder = exports.DEFAULT_PLACEHOLDER;
    const sorted = (policies || []).slice().sort((a, b) => (b.priority || 0) - (a.priority || 0));
    for (const policy of sorted) {
        if (!policy.enabled)
            continue;
        if (!scopeMatches(policy, input))
            continue;
        const r = evalPolicy(policy, input);
        if (!r.hit)
            continue;
        matchedIds.push(policy.id);
        matchedNames.push(policy.name);
        levels.push(policy.level);
        for (const t of r.types)
            if (allTypes.indexOf(t) < 0)
                allTypes.push(t);
        for (const k of Object.keys(r.counts))
            counts[k] = (counts[k] || 0) + r.counts[k];
        const rank = LEVEL_RANK[policy.level];
        if (rank > bestRank) {
            bestRank = rank;
            bestLevel = policy.level;
            placeholder = policy.placeholder || exports.DEFAULT_PLACEHOLDER;
        }
    }
    const matched = matchedIds.length > 0;
    const action = matched && bestLevel !== "none" ? LEVEL_ACTION[bestLevel] : "none";
    const totalUnits = Object.keys(counts).reduce((a, k) => a + (counts[k] || 0), 0);
    const risk_hash = (0, wa_visible_redaction_js_1.hashStr)("dlp|" + matchedIds.slice().sort().join(",") + "|" + allTypes.slice().sort().join(",") + "|bucket:" + Math.min(totalUnits, 60));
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
exports.DEFAULT_DLP_POLICIES = [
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
    }
];
