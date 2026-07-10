"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RECENT_WINDOW_SIZE = exports.RECENT_DLP_THRESHOLD = exports.ENGLISH_NUMBER_WORDS = void 0;
exports.detectNumericRisk = detectNumericRisk;
exports.aggregateRecentRisk = aggregateRecentRisk;
const wa_visible_redaction_js_1 = require("./wa-visible-redaction.js");
/*
 * M3.10.1 — 数字序列 DLP 检测（纯函数，可注入 WhatsApp 页面 / 同源 jsdom 单测）。
 * 红线：只返回类型/数量/severity/不可逆 hash/reason_code，**绝不返回原文、原始数字、脱敏文、DOM HTML**。
 * 阈值：>= 9 个「数字单位」（每个阿拉伯数字 1 单位，每个英文数字词 1 单位）。安全默认，宁可多拦。
 */
exports.ENGLISH_NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "oh"];
exports.RECENT_DLP_THRESHOLD = 9;
exports.RECENT_WINDOW_SIZE = 10;
/** 单条消息数字风险（绝不含原文）。 */
function detectNumericRisk(text) {
    const empty = {
        risk_detected: false,
        risk_types: [],
        digit_unit_count: 0,
        arabic_digit_count: 0,
        english_digit_word_count: 0,
        mixed_digit_count: 0,
        max_cluster_digits: 0,
        severity: "none",
        hash: (0, wa_visible_redaction_js_1.hashStr)(""),
        reason_code: "below_threshold"
    };
    if (!text || !text.trim())
        return empty;
    const arabicMatches = text.match(/[0-9]/g);
    const arabic_digit_count = arabicMatches ? arabicMatches.length : 0;
    // 数字簇（数字 + 分隔符 空格/横线/括号/加号/点），取最大簇位数
    let max_cluster_digits = 0;
    const clusterRe = /[0-9][0-9 ()+.-]*[0-9]|[0-9]/g;
    let cm;
    while ((cm = clusterRe.exec(text)) !== null) {
        const dm = cm[0].match(/[0-9]/g);
        const d = dm ? dm.length : 0;
        if (d > max_cluster_digits)
            max_cluster_digits = d;
    }
    const wordRe = new RegExp("\\b(" + exports.ENGLISH_NUMBER_WORDS.join("|") + ")\\b", "g");
    const wordMatches = text.toLowerCase().match(wordRe);
    const english_digit_word_count = wordMatches ? wordMatches.length : 0;
    const digit_unit_count = arabic_digit_count + english_digit_word_count;
    const mixed = arabic_digit_count > 0 && english_digit_word_count > 0;
    const mixed_digit_count = mixed ? digit_unit_count : 0;
    const risk_types = [];
    if (arabic_digit_count >= exports.RECENT_DLP_THRESHOLD)
        risk_types.push("PHONE_LIKE_SEQUENCE");
    if (english_digit_word_count >= exports.RECENT_DLP_THRESHOLD)
        risk_types.push("DIGIT_WORD_SEQUENCE");
    if (mixed && digit_unit_count >= exports.RECENT_DLP_THRESHOLD)
        risk_types.push("MIXED_DIGIT_SEQUENCE");
    const risk_detected = digit_unit_count >= exports.RECENT_DLP_THRESHOLD;
    if (risk_detected && risk_types.length === 0)
        risk_types.push("NUMERIC_SEQUENCE");
    const severity = !risk_detected ? "none" : digit_unit_count >= 18 ? "critical" : "high";
    const hash = (0, wa_visible_redaction_js_1.hashStr)("ndr|" + risk_types.join(",") + "|u" + digit_unit_count + "|a" + arabic_digit_count + "|w" + english_digit_word_count);
    const reason_code = risk_detected ? risk_types[0].toLowerCase() : "below_threshold";
    return {
        risk_detected,
        risk_types,
        digit_unit_count,
        arabic_digit_count,
        english_digit_word_count,
        mixed_digit_count,
        max_cluster_digits,
        severity,
        hash,
        reason_code
    };
}
/** 最近 N 条聚合：单条命中 或 拆分累计 >= 阈值（疑似拆分号码）。绝不含原文。 */
function aggregateRecentRisk(messages) {
    const win = (messages || []).slice(-exports.RECENT_WINDOW_SIZE);
    let perMessageHit = false;
    let arabic = 0;
    let words = 0;
    let involved = 0;
    let maxCluster = 0;
    const fps = [];
    const types = [];
    const addType = (t) => {
        if (types.indexOf(t) < 0)
            types.push(t);
    };
    for (const msg of win) {
        const d = detectNumericRisk(msg);
        if (d.arabic_digit_count > 0 || d.english_digit_word_count > 0) {
            arabic += d.arabic_digit_count;
            words += d.english_digit_word_count;
            involved++;
            if (d.max_cluster_digits > maxCluster)
                maxCluster = d.max_cluster_digits;
            // 每条指纹：仅长度 + 单位数（不可逆，无原文）
            fps.push((0, wa_visible_redaction_js_1.hashStr)("m|" + (msg ? msg.length : 0) + "|" + d.digit_unit_count));
        }
        if (d.risk_detected) {
            perMessageHit = true;
            for (const t of d.risk_types)
                addType(t);
        }
    }
    const aggUnits = arabic + words;
    const splitHit = !perMessageHit && aggUnits >= exports.RECENT_DLP_THRESHOLD;
    if (splitHit)
        addType("SPLIT_NUMERIC_SEQUENCE_LAST_10");
    const risk_detected = perMessageHit || splitHit;
    const mixed = arabic > 0 && words > 0;
    const severity = !risk_detected ? "none" : aggUnits >= 18 ? "critical" : "high";
    // dedup 键：风险类型集合 + 桶化单位数（同窗口同风险 → 同 hash → 不重复报警）
    const risk_hash = (0, wa_visible_redaction_js_1.hashStr)("agg|" + types.slice().sort().join(",") + "|bucket:" + Math.min(aggUnits, 40));
    const reason_code = !risk_detected ? "below_threshold" : perMessageHit ? "single_message_numeric" : "split_across_recent_10";
    return {
        risk_detected,
        risk_types: types,
        digit_unit_count: aggUnits,
        arabic_digit_count: arabic,
        english_digit_word_count: words,
        mixed_digit_count: mixed ? aggUnits : 0,
        max_cluster_digits: maxCluster,
        message_count_involved: involved,
        message_fingerprint_hashes: fps,
        recent_window_size: exports.RECENT_WINDOW_SIZE,
        severity,
        risk_hash,
        reason_code
    };
}
