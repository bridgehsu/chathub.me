/*
 * MVP 3 / M3.3 — 本地脱敏引擎（纯函数，无网络、无 DOM、无真实正文依赖）。
 * 红线：原文不进日志；结果仅含脱敏文本 + 各类型计数（不回传原文）。
 * 自包含：可经 Function.toString() 注入 WhatsApp（M3.4）。幂等：再次脱敏不改变结果。
 * 助记词：BIP-39 English 2048 词表；连续命中词数 >= 10 才脱敏（见 bip39-english.ts）。
 * 注入时必须先注入 BIP39_ENGLISH_WORDS（用 buildRedactTextInjectionSource）。
 */

import { BIP39_ENGLISH_WORDS } from "./bip39-english.js";

export interface RedactionCounts {
  phone: number;
  email: number;
  address: number;
  bankCard: number;
  crypto: number;
  mnemonic: number;
}

export interface RedactionResult {
  redacted: string;
  counts: RedactionCounts;
  totalRedactions: number;
}

/** Rewrite compiled CJS free-vars so WA/TG page IIFE can resolve BIP39 list. */
function serializeRedactTextFn(fn: { toString(): string }): string {
  return fn
    .toString()
    .replace(/bip39_english_js_1\.BIP39_ENGLISH_WORDS/g, "BIP39_ENGLISH_WORDS")
    .replace(/\(0,\s*bip39_english_js_1\.BIP39_ENGLISH_WORDS\)/g, "BIP39_ENGLISH_WORDS");
}

/** Prelude + redactText for executeJavaScript injection (wordlist + function). */
export function buildRedactTextInjectionSource(): string {
  return (
    "var BIP39_ENGLISH_WORDS=" +
    JSON.stringify(BIP39_ENGLISH_WORDS) +
    ";var redactText=" +
    serializeRedactTextFn(redactText) +
    ";"
  );
}

export function redactText(input: string): RedactionResult {
  const counts: RedactionCounts = { phone: 0, email: 0, address: 0, bankCard: 0, crypto: 0, mnemonic: 0 };
  if (!input) return { redacted: input ?? "", counts, totalRedactions: 0 };

  const onlyDigits = (s: string): string => s.replace(/\D/g, "");
  const luhn = (num: string): boolean => {
    let sum = 0;
    let alt = false;
    for (let i = num.length - 1; i >= 0; i--) {
      let d = num.charCodeAt(i) - 48;
      if (d < 0 || d > 9) return false;
      if (alt) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
      alt = !alt;
    }
    return num.length > 0 && sum % 10 === 0;
  };

  let t = input;

  // 1) 助记词：BIP-39 English 2048；连续空白分隔 token 均在词表且数量 >= 10 → 整段替换。
  {
    const set = new Set(BIP39_ENGLISH_WORDS);
    const threshold = 10;
    const runs: Array<{ start: number; end: number }> = [];
    const re = /\S+/g;
    let match: RegExpExecArray | null;
    let runStart = -1;
    let runEnd = -1;
    let runCount = 0;
    const flush = () => {
      if (runCount >= threshold && runStart >= 0) runs.push({ start: runStart, end: runEnd });
      runStart = -1;
      runEnd = -1;
      runCount = 0;
    };
    while ((match = re.exec(t)) !== null) {
      const raw = match[0];
      const norm = raw.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, "");
      if (norm && set.has(norm)) {
        if (runCount === 0) runStart = match.index;
        runEnd = match.index + raw.length;
        runCount += 1;
      } else {
        flush();
      }
    }
    flush();
    for (let i = runs.length - 1; i >= 0; i--) {
      const r = runs[i]!;
      counts.mnemonic++;
      t = t.slice(0, r.start) + "[REDACTED_MNEMONIC]" + t.slice(r.end);
    }
  }

  // 2) 加密货币地址：保留前 6 + 后 4
  const maskCrypto = (m: string): string => { counts.crypto++; return m.slice(0, 6) + "…" + m.slice(-4); };
  t = t.replace(/\b0x[a-fA-F0-9]{40}\b/g, maskCrypto);                 // ETH / EVM / ERC20 USDT
  t = t.replace(/\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g, maskCrypto);          // TRON / TRC20 USDT
  t = t.replace(/\bbc1[ac-hj-np-z02-9]{11,71}\b/g, maskCrypto);          // BTC bech32
  t = t.replace(/\b[13][a-km-zA-HJ-NP-Z1-9]{25,34}\b/g, maskCrypto);     // BTC legacy

  // 3) 邮箱：保留首字母 + 域名
  t = t.replace(/\b([A-Za-z0-9])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, (_m, a, dom) => {
    counts.email++;
    return a + "***@" + dom;
  });

  // 4) 银行卡：13-19 位（可含空格/横线），Luhn 通过才脱敏（避免误伤普通长数字）→ 保留后 4
  t = t.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => {
    const digits = onlyDigits(m);
    if (digits.length < 13 || digits.length > 19 || !luhn(digits)) return m;
    counts.bankCard++;
    let idx = 0;
    return m.replace(/\d/g, () => {
      idx++;
      return idx > digits.length - 4 ? digits[idx - 1] : "*";
    });
  });

  // 5) 手机号（保守，安全优先）：+ 国际 / 含分隔符 / 裸 7-15 位数字 → 保留国家码 + 后 4。
  //    银行卡(13-19 Luhn)已先处理；日期(YYYY-MM-DD)排除；宁可对长数字过度脱敏也不漏手机号。
  t = t.replace(/\+?\d[\d\s().-]{5,17}\d/g, (m) => {
    const trimmed = m.trim();
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed)) return m; // 日期不脱敏
    const digits = onlyDigits(m);
    if (digits.length < 7 || digits.length > 15) return m;
    counts.phone++;
    const cc = (m.match(/^\+\d{1,3}/) || [""])[0];
    return (cc ? cc + " " : "") + "***" + digits.slice(-4);
  });

  // 6) 地址（基础）：街道关键词 + 门牌号，掩门牌与邮编
  t = t.replace(/\b(\d{1,4})\s+([A-Za-z]+\s+)?(Jalan|Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Lane|Ln\.?)\b/gi, (_m, _no, mid, kw) => {
    counts.address++;
    return "** " + (mid || "") + kw;
  });
  t = t.replace(/\b\d{5,6}\b(?=[\s,]*[A-Za-z]{2,})/g, (m) => { if (counts.address > 0) { return "*".repeat(m.length); } return m; });

  const totalRedactions = counts.phone + counts.email + counts.address + counts.bankCard + counts.crypto + counts.mnemonic;
  return { redacted: t, counts, totalRedactions };
}
