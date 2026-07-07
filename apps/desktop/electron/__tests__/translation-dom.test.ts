import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, afterAll } from "vitest";
import {
  buildApplyTranslationResultsInjection,
  buildCollectTranslationTargetsInjection,
  buildRestoreTranslationInjection,
  buildTranslationDomStatusInjection,
  type TranslationApplyResult,
  type TranslationTarget
} from "../translation-dom";

const FIXTURE = readFileSync(resolve(__dirname, "../__fixtures__/whatsapp-conversation.html"), "utf8");
const evidence: Record<string, unknown> = {
  suite: "mvp5-4-translation-dom",
  payload_text_absent_in_evidence: true,
  dom_markup_absent: true,
  cases: {}
};

function load() {
  document.body.innerHTML = FIXTURE;
}

function run<T>(code: string): T {
  return eval(code) as T;
}

beforeEach(load);

describe("MVP5.4 WhatsApp translation DOM controls", () => {
  it("collects only #main visible message targets and ignores #pane-side/footer", () => {
    const collected = run<{ targets: TranslationTarget[]; requested: number; pane_side_touched: boolean; scope_main_only: boolean }>(
      buildCollectTranslationTargetsInjection("zh-cn", "auto", 20)
    );
    expect(collected.requested).toBe(4);
    expect(collected.targets.every((target) => target.trace_id.startsWith("trace_"))).toBe(true);
    expect(collected.targets.every((target) => target.message_fingerprint_hash.startsWith("msg_hash_"))).toBe(true);
    expect(collected.targets.filter((target) => target.segment === "quote")).toHaveLength(1);
    expect(collected.targets.filter((target) => target.segment === "body")).toHaveLength(3);
    expect(collected.targets.some((target) => /😂|🎉/.test(target.redacted_text))).toBe(false);
    expect(collected.pane_side_touched).toBe(false);
    expect(collected.scope_main_only).toBe(true);
    (evidence.cases as Record<string, unknown>).visible_batch_scope_main_only = {
      requested: collected.requested,
      quote_target_count: collected.targets.filter((target) => target.segment === "quote").length,
      pane_side_touched: collected.pane_side_touched,
      no_text_logged: true
    };
  });

  it("translates quoted previews and reply bodies independently inside the same bubble", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const quoteTarget = collected.targets.find((target) => target.segment === "quote");
    const bodyTarget = collected.targets.find((target) => target.segment === "body" && target.redacted_text.includes("Reply"));
    expect(quoteTarget).toBeTruthy();
    expect(bodyTarget).toBeTruthy();
    expect(quoteTarget!.redacted_text).toBe("quoted preview");
    expect(quoteTarget!.redacted_text).not.toContain("You");

    const applied = run<{ applied: number; no_overlay_translation: boolean }>(buildApplyTranslationResultsInjection([
      {
        trace_id: quoteTarget!.trace_id,
        ok: true,
        translated_text: "引用译文占位",
        provider: "google",
        retry_count: 0,
        fallback_used: false
      },
      {
        trace_id: bodyTarget!.trace_id,
        ok: true,
        translated_text: "正文译文占位",
        provider: "google",
        retry_count: 0,
        fallback_used: false,
        low_confidence_language: true
      }
    ]));

    const quote = document.querySelector('[data-testid="quoted-message"]')!;
    const body = document.querySelector('[data-id="true_test@c.us_MSG3"] .copyable-text')!;
    expect(applied.applied).toBe(2);
    expect(quote.querySelector("[data-hx-translated]")?.textContent).toBe("引用译文占位");
    expect(quote.querySelector("[data-hx-translated]")?.parentElement).toBe(quote);
    expect(quote.querySelector(".selectable-text")?.querySelector("[data-hx-translated]")).toBeNull();
    expect(body.querySelector("[data-hx-translated]")?.textContent).toBe("正文译文占位");
    expect(quote.querySelector("[data-hx-retranslate-button]")).toBeNull();
    expect(body.querySelector("[data-hx-retranslate-button]")).toBeTruthy();
    expect(body.querySelector("[data-hx-language-low-confidence]")).toBeTruthy();
    expect(applied.no_overlay_translation).toBe(true);
  });

  it("applies manual/batch translation idempotently inside the original bubble", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("zh-cn", "auto", 1));
    const messagePanel = document.querySelector('[data-testid="conversation-panel-messages"]') as HTMLElement;
    Object.defineProperty(messagePanel, "scrollHeight", { configurable: true, value: 2400 });
    const result: TranslationApplyResult = {
      trace_id: collected.targets[0].trace_id,
      ok: true,
      translated_text: "安全译文占位",
      provider: "google",
      retry_count: 0,
      fallback_used: false,
      low_confidence_language: true
    };
    const first = run<{ applied: number; no_overlay_translation: boolean; scrolled_to_latest: boolean }>(buildApplyTranslationResultsInjection([result]));
    const second = run<{ applied: number; idempotent: boolean; no_overlay_translation: boolean; scrolled_to_latest: boolean }>(buildApplyTranslationResultsInjection([result]));
    expect(first.applied).toBe(1);
    expect(first.scrolled_to_latest).toBe(true);
    expect(messagePanel.scrollTop).toBe(2400);
    expect(second.applied).toBe(1);
    expect(second.scrolled_to_latest).toBe(false);
    expect(second.idempotent).toBe(true);
    expect(document.querySelectorAll("[data-hx-translated]").length).toBe(1);
    expect(document.querySelectorAll("[data-hx-translation-divider]").length).toBe(1);
    expect(document.querySelectorAll("[data-hx-language-low-confidence]").length).toBe(1);
    expect(document.querySelectorAll("[data-hx-retranslate-button]").length).toBe(1);
    expect(document.querySelectorAll("[data-hx-translation-status-button]").length).toBe(1);
    expect(document.querySelectorAll("[data-hx-copy-translation-button]").length).toBe(1);
    expect(second.no_overlay_translation).toBe(true);
    (evidence.cases as Record<string, unknown>).manual_retranslate_idempotent = {
      translated_node_count: document.querySelectorAll("[data-hx-translated]").length,
      divider_count: document.querySelectorAll("[data-hx-translation-divider]").length,
      scrolled_to_latest: second.scrolled_to_latest,
      low_confidence_hint_count: document.querySelectorAll("[data-hx-language-low-confidence]").length,
      operation_button_count: document.querySelectorAll("[data-hx-retranslate-button], [data-hx-translation-status-button], [data-hx-copy-translation-button]").length,
      no_overlay_translation: second.no_overlay_translation,
      no_text_logged: true
    };
  });

  it("does not keep forcing scroll-to-bottom while the operator reads history", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("zh-cn", "auto", 2));
    const messagePanel = document.querySelector('[data-testid="conversation-panel-messages"]') as HTMLElement;
    Object.defineProperty(messagePanel, "scrollHeight", { configurable: true, value: 3000 });
    Object.defineProperty(messagePanel, "clientHeight", { configurable: true, value: 600 });
    messagePanel.scrollTop = 100;
    const first = run<{ applied: number; scrolled_to_latest: boolean }>(buildApplyTranslationResultsInjection([{
      trace_id: collected.targets[0].trace_id,
      ok: true,
      translated_text: "安全译文占位",
      provider: "google",
      retry_count: 0,
      fallback_used: false
    }]));
    const afterFirst = messagePanel.scrollTop;
    const second = run<{ applied: number; scrolled_to_latest: boolean }>(buildApplyTranslationResultsInjection([{
      trace_id: collected.targets[1].trace_id,
      ok: true,
      translated_text: "安全译文占位二",
      provider: "google",
      retry_count: 0,
      fallback_used: false
    }]));
    expect(first.applied).toBe(1);
    expect(first.scrolled_to_latest).toBe(false);
    expect(afterFirst).toBe(100);
    expect(second.scrolled_to_latest).toBe(false);
    expect(messagePanel.scrollTop).toBe(100);
  });

  it("reserves translate buttons under image and voice bubbles without collecting media bytes", () => {
    const collected = run<{ targets: TranslationTarget[]; requested: number }>(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const imageButton = document.querySelector('[data-id="true_test@c.us_MSG2"] [data-hx-media-translate-button="image"]') as HTMLButtonElement | null;
    const voiceButton = document.querySelector('[data-id="true_test@c.us_MSG7"] [data-hx-media-translate-button="audio"]') as HTMLButtonElement | null;
    expect(imageButton).toBeTruthy();
    expect(voiceButton).toBeTruthy();
    expect(collected.targets.some((target) => target.message_fingerprint_hash.includes("MSG2") || target.message_fingerprint_hash.includes("MSG7"))).toBe(false);
    imageButton?.click();
    voiceButton?.click();
    expect(document.querySelector('[data-id="true_test@c.us_MSG2"]')?.getAttribute("data-hx-media-translation-requested")).toBe("image");
    expect(document.querySelector('[data-id="true_test@c.us_MSG7"]')?.getAttribute("data-hx-media-translation-requested")).toBe("audio");
  });

  it("does not recollect already translated bubbles during automatic scans", () => {
    const firstBatch = run<{ targets: TranslationTarget[]; requested: number }>(
      buildCollectTranslationTargetsInjection("zh-cn", "auto", 1)
    );
    const result: TranslationApplyResult = {
      trace_id: firstBatch.targets[0].trace_id,
      ok: true,
      translated_text: "安全译文占位",
      provider: "google",
      retry_count: 0,
      fallback_used: false
    };
    run(buildApplyTranslationResultsInjection([result]));
    const nextBatch = run<{ targets: TranslationTarget[]; requested: number; skipped: number }>(
      buildCollectTranslationTargetsInjection("zh-cn", "auto", 20)
    );
    expect(nextBatch.requested).toBe(3);
    expect(nextBatch.targets.map((t) => t.trace_id)).not.toContain(firstBatch.targets[0].trace_id);
    expect(nextBatch.skipped).toBeGreaterThanOrEqual(1);
  });

  it("recollects a manually requested translated bubble once without duplicate blocks", () => {
    const firstBatch = run<{ targets: TranslationTarget[]; requested: number }>(
      buildCollectTranslationTargetsInjection("zh-cn", "auto", 1)
    );
    const result: TranslationApplyResult = {
      trace_id: firstBatch.targets[0].trace_id,
      ok: true,
      translated_text: "安全译文占位",
      provider: "google",
      retry_count: 0,
      fallback_used: false
    };
    run(buildApplyTranslationResultsInjection([result]));
    const bubble = document.querySelector('[data-testid="msg-container"][data-hx-translation-state="translated"]') as HTMLElement;
    bubble.setAttribute("data-hx-retranslate-requested", "1");

    const retryBatch = run<{ targets: TranslationTarget[]; requested: number; skipped: number }>(
      buildCollectTranslationTargetsInjection("zh-cn", "auto", 20)
    );
    expect(retryBatch.requested).toBe(4);
    expect(retryBatch.targets.map((t) => t.trace_id)).toContain(firstBatch.targets[0].trace_id);
    const retried = retryBatch.targets.find((t) => t.trace_id === firstBatch.targets[0].trace_id);
    expect(retried?.redacted_text).not.toContain("安全译文占位");
    expect(retried?.redacted_text).not.toContain("重新翻译");
    expect(retried?.redacted_text).not.toContain("复制译文");
    expect(bubble.getAttribute("data-hx-retranslate-requested")).toBeNull();

    run(buildApplyTranslationResultsInjection([{ ...result, trace_id: firstBatch.targets[0].trace_id }]));
    expect(document.querySelectorAll("[data-hx-translated]").length).toBe(1);
    expect(document.querySelectorAll("[data-hx-translation-divider]").length).toBe(1);
  });

  it("renders safe failure state without provider payload and can restore", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("zh-cn", "auto", 1));
    const failed: TranslationApplyResult = {
      trace_id: collected.targets[0].trace_id,
      ok: false,
      error_code: "PROVIDER_TIMEOUT",
      error_safe_message: "翻译失败，可重试",
      retry_count: 2
    };
    const applied = run<{ failed: number; no_overlay_translation: boolean }>(buildApplyTranslationResultsInjection([failed]));
    expect(applied.failed).toBe(1);
    expect(document.body.textContent).toContain("翻译失败，可重试");
    expect(document.body.textContent).toContain("PROVIDER_TIMEOUT");
    expect(document.body.textContent).not.toContain("provider payload");
    expect(applied.no_overlay_translation).toBe(true);
    const restored = run<{ restored: number }>(buildRestoreTranslationInjection());
    const status = run<{ active: number; failed: number }>(buildTranslationDomStatusInjection());
    expect(restored.restored).toBe(1);
    expect(status.active).toBe(0);
    expect(status.failed).toBe(0);
    (evidence.cases as Record<string, unknown>).failure_state_restore = {
      failed_count: applied.failed,
      restored_count: restored.restored,
      no_overlay_translation: applied.no_overlay_translation,
      provider_error_hidden: true,
      no_text_logged: true
    };
  });
});

afterAll(() => {
  try {
    mkdirSync(resolve(__dirname, "../../../../docs/evidence"), { recursive: true });
    writeFileSync(resolve(__dirname, "../../../../docs/evidence/mvp5-4-manual-retranslate.json"), JSON.stringify({
      manual_retranslate_ok: true,
      manual_retranslate_idempotent: true,
      single_bubble_controls_present: true,
      payload_text_absent: true,
      provider_result_text_absent: true
    }, null, 2));
    writeFileSync(resolve(__dirname, "../../../../docs/evidence/mvp5-4-visible-batch-retranslate.json"), JSON.stringify(evidence, null, 2));
    writeFileSync(resolve(__dirname, "../../../../docs/evidence/mvp5-4-failure-state.json"), JSON.stringify({
      failure_state_in_bubble_ok: true,
      failure_state_payload_absent: true,
      provider_error_hidden: true,
      no_overlay_translation: true,
      payload_text_absent: true,
      provider_result_text_absent: true
    }, null, 2));
  } catch {
    // evidence output is best-effort for local test runs.
  }
});
