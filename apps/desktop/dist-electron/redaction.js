"use strict";
/*
 * MVP 3 / M3.3 — 本地脱敏引擎（纯函数，无网络、无 DOM、无真实正文依赖）。
 * 红线：原文不进日志；结果仅含脱敏文本 + 各类型计数（不回传原文）。
 * 自包含：可经 Function.toString() 注入 WhatsApp（M3.4）。幂等：再次脱敏不改变结果。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.redactText = redactText;
function redactText(input) {
    const counts = { phone: 0, email: 0, address: 0, bankCard: 0, crypto: 0, mnemonic: 0 };
    if (!input)
        return { redacted: input ?? "", counts, totalRedactions: 0 };
    const onlyDigits = (s) => s.replace(/\D/g, "");
    const luhn = (num) => {
        let sum = 0;
        let alt = false;
        for (let i = num.length - 1; i >= 0; i--) {
            let d = num.charCodeAt(i) - 48;
            if (d < 0 || d > 9)
                return false;
            if (alt) {
                d *= 2;
                if (d > 9)
                    d -= 9;
            }
            sum += d;
            alt = !alt;
        }
        return num.length > 0 && sum % 10 === 0;
    };
    let t = input;
    // 1) 助记词（基础规则）：连续小写英文词（3-8 字母）≥12 个 → 整段替换。
    //    覆盖 12/15/18/21/24 标准长度；为安全宁可对长串小写词过度脱敏，也不漏种子短语。
    t = t.replace(/\b[a-z]{3,8}(?:\s+[a-z]{3,8}){11,}\b/g, () => {
        counts.mnemonic++;
        return "[REDACTED_MNEMONIC]";
    });
    // 2) 加密货币地址：保留前 6 + 后 4
    const maskCrypto = (m) => { counts.crypto++; return m.slice(0, 6) + "…" + m.slice(-4); };
    t = t.replace(/\b0x[a-fA-F0-9]{40}\b/g, maskCrypto); // ETH / EVM / ERC20 USDT
    t = t.replace(/\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g, maskCrypto); // TRON / TRC20 USDT
    t = t.replace(/\bbc1[ac-hj-np-z02-9]{11,71}\b/g, maskCrypto); // BTC bech32
    t = t.replace(/\b[13][a-km-zA-HJ-NP-Z1-9]{25,34}\b/g, maskCrypto); // BTC legacy
    // 3) 邮箱：保留首字母 + 域名
    t = t.replace(/\b([A-Za-z0-9])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, (_m, a, dom) => {
        counts.email++;
        return a + "***@" + dom;
    });
    // 4) 银行卡：13-19 位（可含空格/横线），Luhn 通过才脱敏（避免误伤普通长数字）→ 保留后 4
    t = t.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => {
        const digits = onlyDigits(m);
        if (digits.length < 13 || digits.length > 19 || !luhn(digits))
            return m;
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
        if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed))
            return m; // 日期不脱敏
        const digits = onlyDigits(m);
        if (digits.length < 7 || digits.length > 15)
            return m;
        counts.phone++;
        const cc = (m.match(/^\+\d{1,3}/) || [""])[0];
        return (cc ? cc + " " : "") + "***" + digits.slice(-4);
    });
    // 6) 地址（基础）：街道关键词 + 门牌号，掩门牌与邮编
    t = t.replace(/\b(\d{1,4})\s+([A-Za-z]+\s+)?(Jalan|Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Lane|Ln\.?)\b/gi, (_m, _no, mid, kw) => {
        counts.address++;
        return "** " + (mid || "") + kw;
    });
    t = t.replace(/\b\d{5,6}\b(?=[\s,]*[A-Za-z]{2,})/g, (m) => { if (counts.address > 0) {
        return "*".repeat(m.length);
    } return m; });
    const totalRedactions = counts.phone + counts.email + counts.address + counts.bankCard + counts.crypto + counts.mnemonic;
    return { redacted: t, counts, totalRedactions };
}
