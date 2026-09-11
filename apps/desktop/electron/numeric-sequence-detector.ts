import { hashStr } from "./wa-visible-redaction.js";

/*
 * M3.10.1 — 数字序列 DLP 检测（纯函数，可注入 WhatsApp 页面 / 同源 jsdom 单测）。
 * 红线：只返回类型/数量/severity/不可逆 hash/reason_code，**绝不返回原文、原始数字、脱敏文、DOM HTML**。
 * 阈值：>= 9 个「数字单位」（每个阿拉伯数字 1 单位，每个英文数字词 1 单位）。安全默认，宁可多拦。
 */

export const ENGLISH_NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "oh"];
export const RECENT_DLP_THRESHOLD = 9;
export const RECENT_WINDOW_SIZE = 10;

/** 去掉通话记录/系统消息/语音气泡里的时钟、时长与播放倍速，避免误计入数字单元。
 * 注意：不要清掉「N minutes / N 分钟」里可拆号的长数字；
 * 仅清短时长噪声（时钟 HH:MM、播放倍速、独立的短秒/短中文分钟）。 */
export function stripRecentDlpTimeNoise(text: string): string {
  if (!text) return "";
  let s = String(text);
  s = s.replace(/(?:上午|中午|下午|晚上|凌晨)\s*\d{1,2}\s*:\s*\d{2}(?::\d{2})?/g, " ");
  // 不用 \b：WA 语音气泡会把时长拼在图标名后（filled0:05 / 0:051×）
  s = s.replace(/\d{1,2}\s*:\s*\d{2}(?::\d{2})?/g, " ");
  s = s.replace(/\d+(?:\.\d+)?\s*[×xX]/g, " ");
  // (?<!\d) 避免把「5298分钟」吃成只剩「52」
  s = s.replace(/(?<!\d)\d{1,3}\s*秒/g, " ");
  s = s.replace(/(?<!\d)\d{1,2}\s*分(?:钟)?(?:\s*(?<!\d)\d{1,2}\s*秒)?/g, " ");
  s = s.replace(/\b\d{1,3}\s*(?:sec|secs|second|seconds)\b/gi, " ");
  return s.replace(/\s+/g, " ").trim();
}

export interface NumericRisk {
  risk_detected: boolean;
  risk_types: string[];
  digit_unit_count: number;
  arabic_digit_count: number;
  english_digit_word_count: number;
  mixed_digit_count: number;
  max_cluster_digits: number;
  severity: "none" | "low" | "high" | "critical";
  hash: string;
  reason_code: string;
}

export interface AggregateRisk {
  risk_detected: boolean;
  risk_types: string[];
  digit_unit_count: number;
  arabic_digit_count: number;
  english_digit_word_count: number;
  mixed_digit_count: number;
  max_cluster_digits: number;
  message_count_involved: number;
  message_fingerprint_hashes: string[];
  recent_window_size: number;
  severity: "none" | "low" | "high" | "critical";
  risk_hash: string;
  reason_code: string;
}

/** 单条消息数字风险（绝不含原文）。threshold 可来自后台 RECENT_10_WINDOW 策略。 */
export function detectNumericRisk(text: string, threshold = RECENT_DLP_THRESHOLD): NumericRisk {
  const empty: NumericRisk = {
    risk_detected: false,
    risk_types: [],
    digit_unit_count: 0,
    arabic_digit_count: 0,
    english_digit_word_count: 0,
    mixed_digit_count: 0,
    max_cluster_digits: 0,
    severity: "none",
    hash: hashStr(""),
    reason_code: "below_threshold"
  };
  const cleaned = stripRecentDlpTimeNoise(text);
  if (!cleaned) return empty;

  const arabicMatches = cleaned.match(/[0-9]/g);
  const arabic_digit_count = arabicMatches ? arabicMatches.length : 0;

  // 数字簇（数字 + 分隔符 空格/横线/括号/加号/点），取最大簇位数
  let max_cluster_digits = 0;
  const clusterRe = /[0-9][0-9 ()+.-]*[0-9]|[0-9]/g;
  let cm: RegExpExecArray | null;
  while ((cm = clusterRe.exec(cleaned)) !== null) {
    const dm = cm[0].match(/[0-9]/g);
    const d = dm ? dm.length : 0;
    if (d > max_cluster_digits) max_cluster_digits = d;
  }

  const wordRe = new RegExp("\\b(" + ENGLISH_NUMBER_WORDS.join("|") + ")\\b", "g");
  const wordMatches = cleaned.toLowerCase().match(wordRe);
  const english_digit_word_count = wordMatches ? wordMatches.length : 0;

  const digit_unit_count = arabic_digit_count + english_digit_word_count;
  const mixed = arabic_digit_count > 0 && english_digit_word_count > 0;
  const mixed_digit_count = mixed ? digit_unit_count : 0;

  const risk_types: string[] = [];
  if (arabic_digit_count >= threshold) risk_types.push("PHONE_LIKE_SEQUENCE");
  if (english_digit_word_count >= threshold) risk_types.push("DIGIT_WORD_SEQUENCE");
  if (mixed && digit_unit_count >= threshold) risk_types.push("MIXED_DIGIT_SEQUENCE");
  const risk_detected = digit_unit_count >= threshold;
  if (risk_detected && risk_types.length === 0) risk_types.push("NUMERIC_SEQUENCE");

  const severity: NumericRisk["severity"] = !risk_detected ? "none" : digit_unit_count >= 18 ? "critical" : "high";
  const hash = hashStr(
    "ndr|" + risk_types.join(",") + "|u" + digit_unit_count + "|a" + arabic_digit_count + "|w" + english_digit_word_count
  );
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
export function aggregateRecentRisk(
  messages: string[],
  opts?: { threshold?: number; windowSize?: number }
): AggregateRisk {
  const threshold = typeof opts?.threshold === "number" && opts.threshold > 0 ? opts.threshold : RECENT_DLP_THRESHOLD;
  const windowSize = typeof opts?.windowSize === "number" && opts.windowSize > 0 ? opts.windowSize : RECENT_WINDOW_SIZE;
  const win = (messages || []).slice(-windowSize);
  let perMessageHit = false;
  let arabic = 0;
  let words = 0;
  let involved = 0;
  let maxCluster = 0;
  const fps: string[] = [];
  const types: string[] = [];
  const addType = (t: string): void => {
    if (types.indexOf(t) < 0) types.push(t);
  };

  for (const msg of win) {
    const d = detectNumericRisk(msg, threshold);
    if (d.arabic_digit_count > 0 || d.english_digit_word_count > 0) {
      arabic += d.arabic_digit_count;
      words += d.english_digit_word_count;
      involved++;
      if (d.max_cluster_digits > maxCluster) maxCluster = d.max_cluster_digits;
      // 每条指纹：仅长度 + 单位数（不可逆，无原文）
      fps.push(hashStr("m|" + (msg ? msg.length : 0) + "|" + d.digit_unit_count));
    }
    if (d.risk_detected) {
      perMessageHit = true;
      for (const t of d.risk_types) addType(t);
    }
  }

  const aggUnits = arabic + words;
  const splitHit = !perMessageHit && aggUnits >= threshold;
  if (splitHit) addType("SPLIT_NUMERIC_SEQUENCE_LAST_10");

  const risk_detected = perMessageHit || splitHit;
  const mixed = arabic > 0 && words > 0;
  const severity: AggregateRisk["severity"] = !risk_detected ? "none" : aggUnits >= 18 ? "critical" : "high";
  // dedup 键：风险类型集合 + 桶化单位数（同窗口同风险 → 同 hash → 不重复报警）
  const risk_hash = hashStr("agg|" + types.slice().sort().join(",") + "|bucket:" + Math.min(aggUnits, 40));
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
    recent_window_size: windowSize,
    severity,
    risk_hash,
    reason_code
  };
}
