import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, afterAll } from "vitest";
import { redactText } from "../redaction";

const cases: Record<string, boolean> = {};
const redactedSamples: Record<string, string> = {};
const mark = (n: string, ok: boolean) => { cases[n] = ok; };

describe("Redaction engine (synthetic mock text only)", () => {
  it("1. phone redaction (keep country code + last 4)", () => {
    const r = redactText("Call me at +60 123456789 today");
    redactedSamples.phone = r.redacted;
    expect(r.counts.phone).toBe(1);
    expect(r.redacted).toContain("+60 ***6789");
    expect(r.redacted).not.toContain("123456789");
    mark("phone_redaction_pass", r.counts.phone === 1 && !r.redacted.includes("123456789"));
  });

  it("1b. bare/local phone redaction (conservative)", () => {
    const r = redactText("联系 0123456789 谢谢");
    expect(r.counts.phone).toBe(1);
    expect(r.redacted).not.toContain("0123456789");
    mark("bare_phone_redaction_pass", r.counts.phone === 1);
  });

  it("2. email redaction (keep first char + domain)", () => {
    const r = redactText("email test@example.com please");
    redactedSamples.email = r.redacted;
    expect(r.counts.email).toBe(1);
    expect(r.redacted).toContain("t***@example.com");
    mark("email_redaction_pass", r.counts.email === 1 && r.redacted.includes("t***@example.com"));
  });

  it("3. address basic redaction", () => {
    const r = redactText("Address: 12 Jalan ABC, 50000 KL");
    redactedSamples.address = r.redacted;
    expect(r.counts.address).toBeGreaterThanOrEqual(1);
    expect(r.redacted).not.toContain("12 Jalan");
    expect(r.redacted).not.toContain("50000");
    mark("address_redaction_pass", r.counts.address >= 1 && !r.redacted.includes("50000"));
  });

  it("4. bank card redaction only when Luhn passes", () => {
    const r = redactText("card 4111 1111 1111 1111 end");
    redactedSamples.bankCard = r.redacted;
    expect(r.counts.bankCard).toBe(1);
    expect(r.redacted).toContain("1111");
    expect(r.redacted).not.toContain("4111 1111 1111 1111");
    mark("bank_card_redaction_pass", r.counts.bankCard === 1);
  });

  it("5. normal long number NOT misjudged as bank card (Luhn fails)", () => {
    const r = redactText("order 9999 9999 9999 9999 ref");
    expect(r.counts.bankCard).toBe(0);
    expect(r.redacted).toContain("9999 9999 9999 9999");
    mark("false_positive_card_pass", r.counts.bankCard === 0);
  });

  it("6. BTC address redaction", () => {
    const r = redactText("btc 1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2 here");
    redactedSamples.btc = r.redacted;
    expect(r.counts.crypto).toBe(1);
    expect(r.redacted).not.toContain("1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2");
    mark("btc_redaction_pass", r.counts.crypto === 1);
  });

  it("7. ETH address redaction", () => {
    const r = redactText("eth 0x52908400098527886E0F7030069857D2E4169EE7 ok");
    redactedSamples.eth = r.redacted;
    expect(r.counts.crypto).toBe(1);
    expect(r.redacted).toContain("0x5290");
    expect(r.redacted).not.toContain("0x52908400098527886E0F7030069857D2E4169EE7");
    mark("eth_redaction_pass", r.counts.crypto === 1);
  });

  it("8. TRON address redaction", () => {
    const r = redactText("tron TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE done");
    redactedSamples.tron = r.redacted;
    expect(r.counts.crypto).toBe(1);
    expect(r.redacted).not.toContain("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE");
    mark("tron_redaction_pass", r.counts.crypto === 1);
  });

  it("9. mnemonic (12 BIP39 words) redaction", () => {
    const r = redactText("seed abandon ability able about above absent absorb abstract absurd abuse access accident end");
    redactedSamples.mnemonic = r.redacted;
    expect(r.counts.mnemonic).toBe(1);
    expect(r.redacted).toContain("[REDACTED_MNEMONIC]");
    expect(r.redacted).not.toContain("abandon ability able");
    mark("mnemonic_redaction_pass", r.counts.mnemonic === 1);
  });

  it("9b. BIP39: exactly 9 consecutive words do not trigger; 10 do", () => {
    const nine = "abandon ability able about above absent absorb abstract absurd";
    const ten = nine + " abuse";
    expect(redactText(nine).counts.mnemonic).toBe(0);
    expect(redactText(ten).counts.mnemonic).toBe(1);
    expect(redactText(ten).redacted).toBe("[REDACTED_MNEMONIC]");
  });

  it("9c. normal English alone does not false-positive; trailing 10 BIP39 words do trigger", () => {
    const prose = "That's really kind of you to say  I just believe that staying curious and always growing can take you pretty far.";
    expect(redactText(prose).counts.mnemonic).toBe(0);
    const withTen =
      prose + " guitar kingdom still pink flavor vault harbor reward slab reunion";
    const r = redactText(withTen);
    expect(r.counts.mnemonic).toBe(1);
    expect(r.redacted).toContain("[REDACTED_MNEMONIC]");
    expect(r.redacted).not.toContain("guitar kingdom");
  });

  it("10. multiple sensitive items in one sentence", () => {
    const r = redactText("Call +60 123456789 or email t@example.com, card 4111 1111 1111 1111");
    redactedSamples.multi = r.redacted;
    expect(r.counts.phone).toBe(1);
    expect(r.counts.email).toBe(1);
    expect(r.counts.bankCard).toBe(1);
    mark("multi_in_sentence_pass", r.counts.phone === 1 && r.counts.email === 1 && r.counts.bankCard === 1);
  });

  it("11. idempotent (redact twice == redact once)", () => {
    const once = redactText("Call +60 123456789, t@example.com, card 4111 1111 1111 1111, 0x52908400098527886E0F7030069857D2E4169EE7").redacted;
    const twice = redactText(once).redacted;
    expect(twice).toBe(once);
    mark("idempotent_redaction_pass", twice === once);
  });

  it("12. false-positive guard: empty / emoji / URL / order number", () => {
    expect(redactText("").totalRedactions).toBe(0);
    expect(redactText("🎉 hello world").totalRedactions).toBe(0);
    expect(redactText("see https://example.com/path?id=123").totalRedactions).toBe(0);
    expect(redactText("Order #12345").totalRedactions).toBe(0); // 短编号不脱敏
    expect(redactText("meet on 2026-06-29 ok").totalRedactions).toBe(0); // 日期不脱敏
    const ok = redactText("🎉 hello world").totalRedactions === 0 && redactText("Order #12345").totalRedactions === 0;
    mark("false_positive_guard_pass", ok);
  });

  it("13. mixed Chinese-English text", () => {
    const r = redactText("我的电话是 +86 13800138000，邮箱 abc@test.com 谢谢");
    redactedSamples.mixed = r.redacted;
    expect(r.counts.phone).toBe(1);
    expect(r.counts.email).toBe(1);
    expect(r.redacted).toContain("我的电话是");
    expect(r.redacted).toContain("谢谢");
    mark("mixed_lang_pass", r.counts.phone === 1 && r.counts.email === 1 && r.redacted.includes("谢谢"));
  });

  it("14. report contains no raw original sensitive text", () => {
    // build the report object that will be written, then assert no raw secrets present
    const reportStr = JSON.stringify({ cases, redactedSamples });
    expect(reportStr).not.toContain("123456789");
    expect(reportStr).not.toContain("4111 1111 1111 1111");
    expect(reportStr).not.toContain("abandon ability able");
    expect(reportStr).not.toContain("13800138000");
    mark("no_original_in_report_pass", !reportStr.includes("123456789") && !reportStr.includes("13800138000"));
  });
});

afterAll(() => {
  const pass = Object.values(cases).every(Boolean);
  const report = {
    suite: "redaction",
    note: "synthetic mock inputs only; redactedSamples are post-redaction (no raw originals)",
    cases,
    redacted_samples: redactedSamples,
    pass,
    ts: "fixture-run"
  };
  try {
    mkdirSync(resolve(__dirname, "../../../../docs/evidence"), { recursive: true });
    writeFileSync(resolve(__dirname, "../../../../docs/evidence/mvp3-redaction-test-report.json"), JSON.stringify(report, null, 2));
  } catch { /* optional */ }
});
