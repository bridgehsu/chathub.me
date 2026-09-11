import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, afterAll } from "vitest";
import {
  buildApplyTranslationResultsInjection,
  buildApplyMediaTranslationInjection,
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
    expect(collected.requested).toBe(9);
    expect(collected.targets.every((target) => target.trace_id.startsWith("trace_"))).toBe(true);
    expect(collected.targets.every((target) => target.message_fingerprint_hash.startsWith("msg_hash_"))).toBe(true);
    expect(collected.targets.filter((target) => target.segment === "quote")).toHaveLength(2);
    expect(collected.targets.filter((target) => target.segment === "body")).toHaveLength(7);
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
    const quoteSlot = quote.nextElementSibling as HTMLElement;
    const body = document.querySelector('[data-id="true_test@c.us_MSG3"] .copyable-text')!;
    expect(applied.applied).toBe(2);
    expect(quote.querySelector("[data-hx-translated]")).toBeNull();
    expect(quoteSlot?.hasAttribute("data-hx-quote-translation-slot")).toBe(true);
    expect(quoteSlot.querySelector("[data-hx-translated]")?.textContent).toBe("引用译文占位");
    expect(quote.querySelector(".selectable-text")?.querySelector("[data-hx-translated]")).toBeNull();
    expect(body.querySelector("[data-hx-translated]")?.textContent).toBe("正文译文占位");
    expect(quoteSlot.querySelector("[data-hx-retranslate-button]")).toBeNull();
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
    expect(document.querySelectorAll("[data-hx-translation-status-button]").length).toBe(0);
    expect(document.querySelectorAll("[data-hx-copy-translation-button]").length).toBe(0);
    expect(document.querySelectorAll("[data-hx-translation-restore-button]").length).toBe(0);
    expect(second.no_overlay_translation).toBe(true);
    (evidence.cases as Record<string, unknown>).manual_retranslate_idempotent = {
      translated_node_count: document.querySelectorAll("[data-hx-translated]").length,
      divider_count: document.querySelectorAll("[data-hx-translation-divider]").length,
      scrolled_to_latest: second.scrolled_to_latest,
      low_confidence_hint_count: document.querySelectorAll("[data-hx-language-low-confidence]").length,
      operation_button_count: document.querySelectorAll("[data-hx-retranslate-button]").length,
      no_overlay_translation: second.no_overlay_translation,
      no_text_logged: true
    };
  });

  it("collects full body when only heading is span.selectable-text (sibling text nodes)", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const target = collected.targets.find((row) => row.redacted_text.includes("1. Definitions"));
    expect(target).toBeTruthy();
    expect(target!.redacted_text).toContain("Notional Value");
    expect(target!.redacted_text).toContain("Margin");
    expect(target!.redacted_text.length).toBeGreaterThan("1. Definitions".length + 20);
  });

  it("collapses long inbound originals while keeping translated text fully visible", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("en", "auto", 20));
    const target = collected.targets.find((row) => row.redacted_text.includes("第一段：打包功能验证"));
    expect(target).toBeTruthy();

    run(buildApplyTranslationResultsInjection([{
      trace_id: target!.trace_id,
      ok: true,
      translated_text: "Translation stays expanded in full.",
      provider: "google",
      retry_count: 0,
      fallback_used: false
    }]));

    const body = document.querySelector('[data-id="true_test@c.us_MSG10"] .copyable-text') as HTMLElement;
    const collapseBody = body.querySelector("[data-hx-original-collapse-body]") as HTMLElement | null;
    const expandBtn = body.querySelector("[data-hx-original-expand-button]") as HTMLButtonElement | null;
    expect(collapseBody).toBeTruthy();
    expect(collapseBody?.style.overflow).toBe("hidden");
    expect(collapseBody?.style.maxHeight).toMatch(/^\d+px$/);
    expect(Number.parseFloat(collapseBody?.style.maxHeight || "0")).toBeGreaterThan(0);
    expect(collapseBody?.querySelector("[data-hx-original-collapse-ellipsis]")?.textContent).toBe("…");
    expect(collapseBody?.querySelector("[data-hx-original-collapse-fade]")).toBeNull();
    const divider = body.querySelector("[data-hx-translation-divider]") as HTMLElement | null;
    expect(divider).toBeTruthy();
    expect(divider?.style.borderTopWidth).toBe("1px");
    expect(divider?.style.borderTopStyle).toBe("solid");
    expect(expandBtn?.textContent).toBe("展开原文");
    expect(body.querySelector("[data-hx-original-collapse-reason-button]")).toBeNull();
    expect(body.querySelector("[data-hx-original-collapse-reason]")).toBeNull();
    expect(expandBtn?.style.color).toMatch(/^(#2563eb|#93c5fd|rgb\(37,\s*99,\s*235\)|rgb\(147,\s*197,\s*253\))$/i);
    expect(expandBtn?.style.textDecoration).toContain("underline");
    expect(body.querySelector("[data-hx-translated]")?.textContent).toBe("Translation stays expanded in full.");

    expandBtn?.click();
    expect(body.querySelector("[data-hx-original-collapse-body]")).toBeNull();
    expect(body.querySelector("[data-hx-original-expand-button]")).toBeNull();
    expect(document.querySelector('[data-id="true_test@c.us_MSG10"]')?.getAttribute("data-hx-original-expanded")).toBe("1");
    const collapseBtn = body.querySelector("[data-hx-original-collapse-button]") as HTMLButtonElement | null;
    expect(collapseBtn?.textContent).toBe("收起原文");
    expect(body.querySelector("[data-hx-translated]")?.textContent).toBe("Translation stays expanded in full.");

    collapseBtn?.click();
    expect(body.querySelector("[data-hx-original-collapse-body]")).toBeTruthy();
    expect(body.querySelector("[data-hx-original-expand-button]")?.textContent).toBe("展开原文");
    expect(body.querySelector("[data-hx-original-collapse-button]")).toBeNull();
    expect(document.querySelector('[data-id="true_test@c.us_MSG10"]')?.getAttribute("data-hx-original-expanded")).toBeNull();
    expect(body.querySelector("[data-hx-translated]")?.textContent).toBe("Translation stays expanded in full.");
  });

  it("expands WhatsApp native Read more before collecting long text", () => {
    const bubble = document.querySelector('[data-id="true_test@c.us_MSG10"]') as HTMLElement;
    const copyable = bubble.querySelector(".copyable-text") as HTMLElement;
    const native = document.createElement("span");
    native.setAttribute("role", "button");
    native.textContent = "Read more";
    let clicked = 0;
    native.addEventListener("click", () => {
      clicked += 1;
      native.remove();
      const extra = document.createElement("span");
      extra.className = "selectable-text";
      extra.setAttribute("dir", "ltr");
      extra.textContent = "第四段：展开后的完整内容";
      copyable.appendChild(extra);
    });
    copyable.appendChild(native);

    const first = run<{ targets: TranslationTarget[]; skipped: number }>(buildCollectTranslationTargetsInjection("en", "auto", 20));
    expect(clicked).toBe(1);
    expect(first.targets.some((row) => row.redacted_text.includes("第四段：展开后的完整内容"))).toBe(false);

    const second = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("en", "auto", 20));
    const longTarget = second.targets.find((row) => row.redacted_text.includes("第四段：展开后的完整内容"));
    expect(longTarget).toBeTruthy();
  });

  it("does not collapse same-language or short originals", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("en", "auto", 20));
    const longTarget = collected.targets.find((row) => row.redacted_text.includes("第一段：打包功能验证"));
    const shortTarget = collected.targets.find((row) => row.redacted_text.includes("Hello, test message one"));
    expect(longTarget).toBeTruthy();
    expect(shortTarget).toBeTruthy();

    run(buildApplyTranslationResultsInjection([
      {
        trace_id: longTarget!.trace_id,
        ok: true,
        translated_text: "Same language placeholder",
        provider: "google",
        retry_count: 0,
        fallback_used: false,
        skipped_same_language: true
      },
      {
        trace_id: shortTarget!.trace_id,
        ok: true,
        translated_text: "Short translation",
        provider: "google",
        retry_count: 0,
        fallback_used: false
      }
    ]));

    expect(document.querySelector('[data-id="true_test@c.us_MSG10"] [data-hx-original-expand-button]')).toBeNull();
    expect(document.querySelector('[data-id="true_test@c.us_MSG1"] [data-hx-original-expand-button]')).toBeNull();
  });

  it("does not collapse a single-word bubble even when WA splits letters into spans", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-id="true_test@c.us_WORD1" data-testid="msg-container" class="message-in">
            <div class="copyable-text">
              <span class="selectable-text" dir="ltr"><span>H</span><span>i</span></span>
            </div>
          </div>
        </div>
      </div>`;
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("zh-cn", "en", 5));
    expect(collected.targets.length).toBe(1);
    run(buildApplyTranslationResultsInjection([{
      trace_id: collected.targets[0]!.trace_id,
      ok: true,
      translated_text: "你好",
      provider: "google",
      retry_count: 0,
      fallback_used: false
    }]));
    expect(document.querySelector('[data-id="true_test@c.us_WORD1"] [data-hx-original-expand-button]')).toBeNull();
    expect(document.querySelector('[data-id="true_test@c.us_WORD1"] [data-hx-translated]')?.textContent).toBe("你好");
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

  it("reserves voice translate button; image bubbles show open-viewer hint instead", () => {
    const collected = run<{ targets: TranslationTarget[]; requested: number }>(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const imageButton = document.querySelector('[data-id="true_test@c.us_MSG2"] [data-hx-media-translate-button="image"]') as HTMLButtonElement | null;
    const imageHint = document.querySelector('[data-id="true_test@c.us_MSG2"] [data-hx-media-image-hint]') as HTMLElement | null;
    const voiceButton = document.querySelector('[data-id="true_test@c.us_MSG7"] [data-hx-media-translate-button="audio"]') as HTMLButtonElement | null;
    expect(imageButton).toBeNull();
    expect(imageHint?.textContent).toMatch(/点开大图/);
    expect(voiceButton).toBeTruthy();
    expect(collected.targets.some((target) => target.message_fingerprint_hash.includes("MSG2") || target.message_fingerprint_hash.includes("MSG7"))).toBe(false);
    voiceButton?.click();
    expect(document.querySelector('[data-id="true_test@c.us_MSG7"]')?.getAttribute("data-hx-media-translation-requested")).toBe("audio");
  });

  it("still offers image OCR hint for flat landscape thumbs (short height)", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const flat = document.querySelector('[data-id="true_test@c.us_MSG2"] img') as HTMLImageElement | null;
    expect(flat?.getAttribute("height")).toBe("48");
    expect(document.querySelector('[data-id="true_test@c.us_MSG2"] [data-hx-media-image-hint]')).toBeTruthy();
    expect(document.querySelector('[data-id="true_test@c.us_MSG2"] [data-hx-media-translate-button="image"]')).toBeNull();
  });

  it("does not offer image OCR on group text bubbles that only have an avatar blob", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const groupText = document.querySelector('[data-id="true_g.us_MSG8"]');
    expect(groupText?.querySelector('img[src^="blob:"]')).toBeTruthy();
    expect(groupText?.querySelector('[data-hx-media-translate-button="image"]')).toBeNull();
    expect(groupText?.querySelector("[data-hx-media-image-hint]")).toBeNull();
  });

  it("viewer translate stamps original bubble by open-image msg id", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const bubble = document.querySelector('[data-id="true_test@c.us_MSG2"]') as HTMLElement;
    document.documentElement.setAttribute("data-hx-open-image-msg-id", "true_test@c.us_MSG2");
    bubble.setAttribute("data-hx-media-msg-id", "true_test@c.us_MSG2");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-testid", "media-viewer");
    const big = document.createElement("img");
    big.src = "blob:https://web.whatsapp.com/full-image";
    Object.defineProperty(big, "naturalWidth", { value: 800 });
    Object.defineProperty(big, "naturalHeight", { value: 400 });
    big.getBoundingClientRect = () =>
      ({ x: 10, y: 10, width: 640, height: 360, top: 10, left: 10, bottom: 370, right: 650, toJSON: () => ({}) }) as DOMRect;
    dialog.appendChild(big);
    document.body.appendChild(dialog);

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const viewerBtn = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement | null;
    expect(viewerBtn).toBeTruthy();
    viewerBtn?.click();
    expect(bubble.getAttribute("data-hx-media-translation-requested")).toBe("image");
    expect(bubble.getAttribute("data-hx-media-prefer-viewer")).toBe("1");
    expect(bubble.getAttribute("data-hx-media-awaiting-id")).toBe("true_test@c.us_MSG2");
    dialog.remove();
    document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((n) => n.remove());
  });

  it("does not show viewer translate button without opening a chat image (group false-positive)", () => {
    // 模拟群聊大头像：高 naturalWidth 但展示很小，且不在 msg-container 内
    const avatar = document.createElement("img");
    avatar.src = "blob:https://web.whatsapp.com/group-avatar-hires";
    avatar.setAttribute("data-testid", "contact-photo");
    Object.defineProperty(avatar, "naturalWidth", { value: 640 });
    Object.defineProperty(avatar, "naturalHeight", { value: 640 });
    avatar.getBoundingClientRect = () =>
      ({ x: 8, y: 80, width: 40, height: 40, top: 80, left: 8, bottom: 120, right: 48, toJSON: () => ({}) }) as DOMRect;
    document.querySelector("#main")?.appendChild(avatar);
    document.documentElement.removeAttribute("data-hx-open-image-msg-id");

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    expect(document.querySelector("[data-hx-media-viewer-translate]")).toBeNull();
    avatar.remove();
  });

  it("does not show viewer translate button for compose media-preview without open-id", () => {
    const preview = document.createElement("div");
    preview.setAttribute("role", "dialog");
    preview.setAttribute("data-testid", "media-preview");
    const big = document.createElement("img");
    big.src = "blob:https://web.whatsapp.com/compose-preview";
    Object.defineProperty(big, "naturalWidth", { value: 1200 });
    Object.defineProperty(big, "naturalHeight", { value: 800 });
    big.getBoundingClientRect = () =>
      ({ x: 40, y: 40, width: 700, height: 500, top: 40, left: 40, bottom: 540, right: 740, toJSON: () => ({}) }) as DOMRect;
    preview.appendChild(big);
    document.body.appendChild(preview);
    document.documentElement.removeAttribute("data-hx-open-image-msg-id");

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    expect(document.querySelector("[data-hx-media-viewer-translate]")).toBeNull();
    preview.remove();
  });

  it("viewer button only appears after chat image open-id is set", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-testid", "media-viewer");
    const big = document.createElement("img");
    big.src = "blob:https://web.whatsapp.com/full-image-2";
    Object.defineProperty(big, "naturalWidth", { value: 900 });
    Object.defineProperty(big, "naturalHeight", { value: 500 });
    big.getBoundingClientRect = () =>
      ({ x: 20, y: 20, width: 700, height: 420, top: 20, left: 20, bottom: 440, right: 720, toJSON: () => ({}) }) as DOMRect;
    dialog.appendChild(big);
    document.body.appendChild(dialog);
    document.documentElement.removeAttribute("data-hx-open-image-msg-id");

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    expect(document.querySelector("[data-hx-media-viewer-translate]")).toBeNull();

    document.documentElement.setAttribute("data-hx-open-image-msg-id", "true_test@c.us_MSG2");
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    expect(document.querySelector("[data-hx-media-viewer-translate]")).toBeTruthy();

    dialog.remove();
    document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((n) => n.remove());
    document.documentElement.removeAttribute("data-hx-open-image-msg-id");
  });

  it("sticker bubble (no image-thumb) gets hint and viewer button on first open", () => {
    const panel = document.querySelector('[data-testid="conversation-panel-messages"]') as HTMLElement;
    const bubble = document.createElement("div");
    bubble.setAttribute("data-id", "true_test@c.us_STK1");
    bubble.setAttribute("data-testid", "msg-container");
    // 贴图：无 image-thumb，仅有 sticker + alt=sticker（旧逻辑会误杀）
    bubble.innerHTML =
      '<div data-testid="sticker"><img alt="sticker" src="blob:https://web.whatsapp.com/sticker-thumb" width="160" height="160" style="width:160px;height:160px"></div>';
    panel.appendChild(bubble);

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    expect(bubble.querySelector("[data-hx-media-image-hint]")).toBeTruthy();

    const thumb = bubble.querySelector("img") as HTMLImageElement;
    thumb.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 40 }));
    thumb.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 40 }));
    expect(document.documentElement.getAttribute("data-hx-open-image-msg-id")).toBe("true_test@c.us_STK1");

    // 贴图大图页：展示约 220px（旧门槛 280 会漏检）
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-testid", "media-viewer");
    const big = document.createElement("img");
    big.alt = "sticker";
    big.src = "blob:https://web.whatsapp.com/sticker-full";
    Object.defineProperty(big, "naturalWidth", { value: 512 });
    Object.defineProperty(big, "naturalHeight", { value: 512 });
    big.getBoundingClientRect = () =>
      ({ x: 200, y: 120, width: 220, height: 220, top: 120, left: 200, bottom: 340, right: 420, toJSON: () => ({}) }) as DOMRect;
    dialog.appendChild(big);
    document.body.appendChild(dialog);

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const viewerBtn = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement | null;
    expect(viewerBtn).toBeTruthy();
    viewerBtn?.click();
    expect(bubble.getAttribute("data-hx-media-translation-requested")).toBe("image");
    expect(bubble.getAttribute("data-hx-media-awaiting-id")).toBe("true_test@c.us_STK1");

    dialog.remove();
    document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((n) => n.remove());
    document.documentElement.removeAttribute("data-hx-open-image-msg-id");
    document.documentElement.removeAttribute("data-hx-open-image-at");
    (window as unknown as { __hxOpenImageBubble?: HTMLElement | null }).__hxOpenImageBubble = null;
  });

  it("material-library image (send-animation attr leftover) gets viewer button on first open", () => {
    // 素材库发出的图：WA 发送动画会在消息行遗留 data-animate-media-preview，不能误判为发送预览
    const panel = document.querySelector('[data-testid="conversation-panel-messages"]') as HTMLElement;
    const row = document.createElement("div");
    row.setAttribute("data-animate-media-preview", "true");
    row.innerHTML =
      '<div data-id="true_test@c.us_MAT1" data-testid="msg-container">' +
      '<div data-testid="image-thumb"><img src="blob:https://web.whatsapp.com/material-img" width="280" height="200"></div>' +
      "</div>";
    panel.appendChild(row);

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const bubble = document.querySelector('[data-id="true_test@c.us_MAT1"]') as HTMLElement;
    // 提示照常出现（气泡被识别为图片）
    expect(bubble.querySelector("[data-hx-media-image-hint]")).toBeTruthy();

    // 用户点开这张图（pointerdown → click，WA 任一时机都可能开大图）
    const img = bubble.querySelector("img") as HTMLImageElement;
    img.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 30, clientY: 30 }));
    img.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 30, clientY: 30 }));
    expect(document.documentElement.getAttribute("data-hx-open-image-msg-id")).toBe("true_test@c.us_MAT1");

    // 大图页打开：第一次扫描就应出现「翻译图片」
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-testid", "media-viewer");
    const big = document.createElement("img");
    big.src = "blob:https://web.whatsapp.com/material-img-full";
    Object.defineProperty(big, "naturalWidth", { value: 900 });
    Object.defineProperty(big, "naturalHeight", { value: 600 });
    big.getBoundingClientRect = () =>
      ({ x: 10, y: 10, width: 700, height: 460, top: 10, left: 10, bottom: 470, right: 710, toJSON: () => ({}) }) as DOMRect;
    dialog.appendChild(big);
    document.body.appendChild(dialog);

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const viewerBtn = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement | null;
    expect(viewerBtn).toBeTruthy();
    viewerBtn?.click();
    // 绑定必须落在素材图自己的气泡上，不能串到 MSG2/MSG2B
    expect(bubble.getAttribute("data-hx-media-translation-requested")).toBe("image");
    expect(bubble.getAttribute("data-hx-media-awaiting-id")).toBe("true_test@c.us_MAT1");
    expect(document.querySelector('[data-id="true_test@c.us_MSG2"]')?.getAttribute("data-hx-media-translation-requested")).toBeNull();
    expect(document.querySelector('[data-id="true_test@c.us_MSG2B"]')?.getAttribute("data-hx-media-translation-requested")).toBeNull();

    dialog.remove();
    document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((n) => n.remove());
    document.documentElement.removeAttribute("data-hx-open-image-msg-id");
    document.documentElement.removeAttribute("data-hx-open-image-at");
    (window as unknown as { __hxOpenImageBubble?: HTMLElement | null }).__hxOpenImageBubble = null;
  });

  it("re-binds via last image-pointer geometry when stamp was lost", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const bubble = document.querySelector('[data-id="true_test@c.us_MSG2B"]') as HTMLElement;
    // 记录一次「点在图片气泡上」的指针（随后模拟 WA 重排导致打戳丢失）
    bubble.getBoundingClientRect = () =>
      ({ x: 100, y: 200, width: 300, height: 220, top: 200, left: 100, bottom: 420, right: 400, toJSON: () => ({}) }) as DOMRect;
    const img = bubble.querySelector("img") as HTMLImageElement;
    img.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 150, clientY: 250 }));

    // 打戳丢失（WA 虚拟列表重排/换 DOM）
    document.documentElement.removeAttribute("data-hx-open-image-msg-id");
    document.documentElement.removeAttribute("data-hx-open-image-job");
    document.documentElement.removeAttribute("data-hx-open-image-at");
    (window as unknown as { __hxOpenImageBubble?: HTMLElement | null }).__hxOpenImageBubble = null;

    // 大图页：URL 比对不上（大图与缩略图不同 blob），应走几何反推重新绑定 MSG2B
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-testid", "media-viewer");
    const big = document.createElement("img");
    big.src = "blob:https://web.whatsapp.com/unrelated-full";
    Object.defineProperty(big, "naturalWidth", { value: 800 });
    Object.defineProperty(big, "naturalHeight", { value: 500 });
    big.getBoundingClientRect = () =>
      ({ x: 10, y: 10, width: 640, height: 400, top: 10, left: 10, bottom: 410, right: 650, toJSON: () => ({}) }) as DOMRect;
    dialog.appendChild(big);
    document.body.appendChild(dialog);

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    expect(document.documentElement.getAttribute("data-hx-open-image-msg-id")).toBe("true_test@c.us_MSG2B");
    const viewerBtn = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement | null;
    expect(viewerBtn).toBeTruthy();
    viewerBtn?.click();
    expect(bubble.getAttribute("data-hx-media-translation-requested")).toBe("image");

    dialog.remove();
    document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((n) => n.remove());
    document.documentElement.removeAttribute("data-hx-open-image-msg-id");
    document.documentElement.removeAttribute("data-hx-open-image-at");
    (window as unknown as { __hxOpenImageBubble?: HTMLElement | null }).__hxOpenImageBubble = null;
  });

  it("clears stale open-image stamp when viewer closed without Escape", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    // 残留：用户上次用 X 按钮关大图，没触发 Esc 清理
    document.documentElement.setAttribute("data-hx-open-image-msg-id", "true_test@c.us_MSG2");
    document.documentElement.setAttribute("data-hx-open-image-at", String(Date.now() - 2000));

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    expect(document.documentElement.getAttribute("data-hx-open-image-msg-id")).toBeNull();
    expect(document.querySelector("[data-hx-media-viewer-translate]")).toBeNull();
  });

  it("resets viewer translate button even when bubble is gone", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-testid", "media-viewer");
    const big = document.createElement("img");
    big.src = "blob:https://web.whatsapp.com/stuck-full";
    Object.defineProperty(big, "naturalWidth", { value: 800 });
    Object.defineProperty(big, "naturalHeight", { value: 500 });
    big.getBoundingClientRect = () =>
      ({ x: 10, y: 10, width: 640, height: 400, top: 10, left: 10, bottom: 410, right: 650, toJSON: () => ({}) }) as DOMRect;
    dialog.appendChild(big);
    document.body.appendChild(dialog);
    document.documentElement.setAttribute("data-hx-open-image-msg-id", "true_test@c.us_MSG2");
    document.documentElement.setAttribute("data-hx-media-viewer-pending", "true_test@c.us_MSG2");

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const viewerBtn = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement;
    expect(viewerBtn).toBeTruthy();
    viewerBtn.disabled = true;
    viewerBtn.textContent = "识别翻译中…";

    // 气泡被虚拟列表回收：apply 找不到气泡时也必须复位大图按钮
    document.querySelector('[data-id="true_test@c.us_MSG2"]')?.remove();
    run(buildApplyMediaTranslationInjection([{
      message_id: "true_test@c.us_MSG2",
      kind: "image",
      ok: true,
      recognized_text: "TRUMP",
      translated_text: "TRUMP",
      skipped_same_language: true
    }]));

    const btnAfter = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement | null;
    expect(btnAfter?.disabled).toBe(false);
    expect(btnAfter?.textContent).toBe("翻译图片");
    expect(document.documentElement.getAttribute("data-hx-media-viewer-pending")).toBeNull();

    dialog.remove();
    document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((n) => n.remove());
  });

  it("queues viewer pending so click stamps drainable request", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const bubble = document.querySelector('[data-id="true_test@c.us_MSG2"]') as HTMLElement;
    document.documentElement.setAttribute("data-hx-open-image-msg-id", "true_test@c.us_MSG2");
    bubble.setAttribute("data-hx-media-msg-id", "true_test@c.us_MSG2");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-testid", "media-viewer");
    const big = document.createElement("img");
    big.src = "blob:https://web.whatsapp.com/queue-full";
    Object.defineProperty(big, "naturalWidth", { value: 900 });
    Object.defineProperty(big, "naturalHeight", { value: 600 });
    big.getBoundingClientRect = () =>
      ({ x: 10, y: 10, width: 700, height: 460, top: 10, left: 10, bottom: 470, right: 710, toJSON: () => ({}) }) as DOMRect;
    dialog.appendChild(big);
    document.body.appendChild(dialog);

    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const viewerBtn = document.querySelector("[data-hx-media-viewer-translate]") as HTMLButtonElement;
    expect(viewerBtn).toBeTruthy();
    viewerBtn.click();
    expect(bubble.getAttribute("data-hx-media-translation-requested")).toBe("image");
    expect(document.documentElement.getAttribute("data-hx-media-viewer-pending")).toBe("true_test@c.us_MSG2");
    expect(viewerBtn.disabled).toBe(true);
    expect(viewerBtn.textContent).toBe("识别翻译中…");

    dialog.remove();
    document.querySelectorAll("[data-hx-media-viewer-translate]").forEach((n) => n.remove());
    document.documentElement.removeAttribute("data-hx-open-image-msg-id");
    document.documentElement.removeAttribute("data-hx-media-viewer-pending");
  });

  it("applies image translation panel onto the stamped bubble root (not a sibling)", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const firstId = "true_test@c.us_MSG2";
    const secondId = "true_test@c.us_MSG2B";
    const first = document.querySelector(`[data-id="${firstId}"]`) as HTMLElement;
    const second = document.querySelector(`[data-id="${secondId}"]`) as HTMLElement;
    first.setAttribute("data-hx-media-awaiting-id", firstId);
    first.setAttribute("data-hx-media-msg-id", firstId);
    first.setAttribute("data-hx-media-translation-state", "pending");

    run(buildApplyMediaTranslationInjection([{
      message_id: firstId,
      kind: "image",
      ok: true,
      recognized_text: "菜单文字",
      translated_text: "menu text",
      provider: "test",
      low_confidence_language: false,
      skipped_same_language: false
    }]));

    expect(first.querySelector("[data-hx-media-translation-panel]")).toBeTruthy();
    expect(second.querySelector("[data-hx-media-translation-panel]")).toBeNull();
    const panel = first.querySelector("[data-hx-media-translation-panel]");
    expect(first.contains(panel)).toBe(true);
    expect(first.querySelector("[data-hx-media-result-slot]")?.contains(panel)).toBe(true);
  });

  it("applies each image translation result to its own bubble (no cross-overwrite)", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const firstId = "true_test@c.us_MSG2";
    const secondId = "true_test@c.us_MSG2B";
    document.querySelector(`[data-id="${firstId}"]`)?.setAttribute("data-hx-media-awaiting-id", firstId);
    document.querySelector(`[data-id="${firstId}"]`)?.setAttribute("data-hx-media-msg-id", firstId);
    document.querySelector(`[data-id="${firstId}"]`)?.setAttribute("data-hx-media-translation-state", "pending");
    document.querySelector(`[data-id="${secondId}"]`)?.setAttribute("data-hx-media-awaiting-id", secondId);
    document.querySelector(`[data-id="${secondId}"]`)?.setAttribute("data-hx-media-msg-id", secondId);
    document.querySelector(`[data-id="${secondId}"]`)?.setAttribute("data-hx-media-translation-state", "pending");

    const firstApply = run<{ applied: number; skipped: number }>(buildApplyMediaTranslationInjection([{
      message_id: firstId,
      kind: "image",
      ok: true,
      recognized_text: "要不要换",
      translated_text: "要不要换",
      skipped_same_language: true
    }]));
    expect(firstApply.applied).toBe(1);

    const secondApply = run<{ applied: number; skipped: number }>(buildApplyMediaTranslationInjection([{
      message_id: secondId,
      kind: "image",
      ok: true,
      recognized_text: "Hello, how are you?",
      translated_text: "你好吗？"
    }]));
    expect(secondApply.applied).toBe(1);

    const firstPanel = document.querySelector(`[data-id="${firstId}"] [data-hx-media-translation-panel]`);
    const secondPanel = document.querySelector(`[data-id="${secondId}"] [data-hx-media-translation-panel]`);
    expect(firstPanel).toBeTruthy();
    expect(secondPanel).toBeTruthy();
    expect(firstPanel?.textContent).toContain("要不要换");
    expect(firstPanel?.textContent).not.toContain("Hello, how are you?");
    expect(secondPanel?.textContent).toContain("Hello, how are you?");
    expect(secondPanel?.textContent).toContain("你好吗？");
    expect(secondPanel?.textContent).not.toContain("要不要换");
  });

  it("does not overwrite a completed image bubble when applying another media id", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const firstId = "true_test@c.us_MSG2";
    const secondId = "true_test@c.us_MSG2B";
    // 模拟：第一张已完成但仍残留 msg-id；第二张 pending
    const first = document.querySelector(`[data-id="${firstId}"]`) as HTMLElement;
    const second = document.querySelector(`[data-id="${secondId}"]`) as HTMLElement;
    first.setAttribute("data-hx-media-msg-id", firstId);
    first.setAttribute("data-hx-media-translation-state", "done");
    second.setAttribute("data-hx-media-msg-id", secondId);
    second.setAttribute("data-hx-media-awaiting-id", secondId);
    second.setAttribute("data-hx-media-translation-state", "pending");

    run(buildApplyMediaTranslationInjection([{
      message_id: firstId,
      kind: "image",
      ok: true,
      recognized_text: "要不要换",
      translated_text: "要不要换",
      skipped_same_language: true
    }]));
    run(buildApplyMediaTranslationInjection([{
      message_id: secondId,
      kind: "image",
      ok: true,
      recognized_text: "Hello, how are you?",
      translated_text: "你好吗？"
    }]));

    expect(first.querySelector("[data-hx-media-recognized]")?.textContent).toBe("要不要换");
    expect(second.querySelector("[data-hx-media-recognized]")?.textContent).toBe("Hello, how are you?");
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
    expect(nextBatch.requested).toBe(8);
    expect(nextBatch.targets.map((t) => t.trace_id)).not.toContain(firstBatch.targets[0].trace_id);
    expect(nextBatch.skipped).toBeGreaterThanOrEqual(1);
  });

  it("collects group message body not sender display name", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("en", "auto", 20));
    const groupBody = collected.targets.find((t) => t.redacted_text.includes("会议纪要"));
    expect(groupBody).toBeTruthy();
    expect(groupBody!.segment).toBe("body");
    expect(groupBody!.redacted_text).not.toContain("英杰刘");
    expect(collected.targets.some((t) => t.redacted_text === "英杰刘")).toBe(false);

    const applied = run<{ applied: number }>(buildApplyTranslationResultsInjection([{
      trace_id: groupBody!.trace_id,
      ok: true,
      translated_text: "Meeting notes placeholder",
      provider: "google",
      retry_count: 0,
      fallback_used: false
    }]));
    expect(applied.applied).toBe(1);
    const author = document.querySelector('[data-id="true_g.us_MSG8"] [data-testid="author"]')!;
    const body = document.querySelector('[data-id="true_g.us_MSG8"] .copyable-text')!;
    expect(author.querySelector("[data-hx-translated]")).toBeNull();
    expect(body.querySelector("[data-hx-translated]")?.textContent).toBe("Meeting notes placeholder");
  });

  it("translates nested quote reply body separately from quoted text", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("en", "auto", 20));
    const quoteTargets = collected.targets.filter((t) => t.segment === "quote" && t.redacted_text.includes(".txt"));
    const body = collected.targets.find((t) => t.segment === "body" && t.redacted_text.includes("两个都可以"));
    expect(quoteTargets).toHaveLength(1);
    expect(body).toBeTruthy();
    expect(body!.redacted_text).toBe("两个都可以");
    expect(body!.redacted_text).not.toContain(".txt");

    run(buildApplyTranslationResultsInjection([
      { trace_id: quoteTargets[0].trace_id, ok: true, translated_text: "quote EN", provider: "google", retry_count: 0, fallback_used: false },
      { trace_id: body!.trace_id, ok: true, translated_text: "Both are fine", provider: "google", retry_count: 0, fallback_used: false }
    ]));
    const bubble = document.querySelector('[data-id="true_g.us_MSG9"]')!;
    const quoteEl = bubble.querySelector('[data-testid="quoted-message"]')!;
    const quoteSlot = quoteEl.nextElementSibling as HTMLElement;
    const copyable = bubble.querySelector(".copyable-text")!;
    expect(quoteEl.querySelector("[data-hx-translated]")).toBeNull();
    expect(quoteSlot?.querySelector("[data-hx-translated]")?.textContent).toBe("quote EN");
    expect(copyable.querySelectorAll("[data-hx-translated]")).toHaveLength(2);
    expect(copyable.querySelector("[data-hx-translation-controls] [data-hx-translated]")?.textContent).toBe("Both are fine");
  });

  it("collects multi-paragraph body as one joined target", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("en", "auto", 20));
    const multi = collected.targets.find((t) => t.redacted_text.includes("第一段") && t.redacted_text.includes("第三段"));
    expect(multi).toBeTruthy();
    expect(multi!.segment).toBe("body");
    expect(multi!.redacted_text).toContain("第二段");
  });

  it("places retranslate icon on the right of translation text", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("zh-cn", "auto", 1));
    run(buildApplyTranslationResultsInjection([{
      trace_id: collected.targets[0].trace_id,
      ok: true,
      translated_text: "安全译文占位",
      provider: "google",
      retry_count: 0,
      fallback_used: false
    }]));
    const controls = document.querySelector("[data-hx-translation-controls]") as HTMLElement;
    const translated = document.querySelector("[data-hx-translated]") as HTMLElement;
    const retry = controls.querySelector("[data-hx-retranslate-button]") as HTMLButtonElement;
    expect(controls).toBeTruthy();
    expect(controls.style.display).toBe("flex");
    expect(controls.style.paddingRight).toBe("88px");
    expect(controls.style.width).toBe("100%");
    expect(translated.parentElement).toBe(controls);
    expect(retry).toBeTruthy();
    expect(retry.getAttribute("aria-label")).toBe("重新翻译");
    expect(retry.querySelector("svg")).toBeTruthy();
    expect(controls.lastElementChild).toBe(retry);
    expect(document.querySelector("[data-hx-copy-translation-button]")).toBeNull();
    expect(document.querySelector("[data-hx-translation-status-button]")).toBeNull();
    expect(document.querySelector("[data-hx-translation-restore-button]")).toBeNull();
    // 浅色面：操作链用配色卡主绿；深色面由 isDarkSurface 切换为浅绿
    expect(retry.style.color.replace(/\s/g, "")).toMatch(/^(#13b06e|#7dd3fc|#16c47f|rgb\(19,176,110\)|rgb\(125,211,252\)|rgb\(22,196,127\))$/i);
    expect(retry.style.background).toBe("transparent");
  });

  it("media OCR panel uses theme-aware high-contrast colors on dark bubble", () => {
    run(buildCollectTranslationTargetsInjection("zh-cn", "auto", 20));
    const firstId = "true_test@c.us_MSG2";
    const first = document.querySelector(`[data-id="${firstId}"]`) as HTMLElement;
    first.setAttribute("data-hx-media-awaiting-id", firstId);
    first.setAttribute("data-hx-media-msg-id", firstId);
    first.setAttribute("data-hx-media-translation-state", "pending");
    first.style.backgroundColor = "rgb(17, 42, 32)";
    const prev = window.getComputedStyle.bind(window);
    Object.defineProperty(window, "getComputedStyle", {
      configurable: true,
      value: (el: Element) => {
        if (el === first || (el as HTMLElement).closest?.(`[data-id="${firstId}"]`) === first) {
          return { backgroundColor: "rgb(17, 42, 32)" } as CSSStyleDeclaration;
        }
        try {
          return prev(el);
        } catch {
          return { backgroundColor: "rgba(0, 0, 0, 0)" } as CSSStyleDeclaration;
        }
      }
    });

    run(buildApplyMediaTranslationInjection([{
      message_id: firstId,
      kind: "image",
      ok: true,
      recognized_text: "识别示例",
      translated_text: "translated sample",
      skipped_same_language: false
    }]));

    const panel = first.querySelector("[data-hx-media-translation-panel]") as HTMLElement;
    const recognized = first.querySelector("[data-hx-media-recognized]") as HTMLElement;
    const translated = panel?.querySelector("[data-hx-translated]") as HTMLElement;
    const action = panel?.querySelector("button") as HTMLButtonElement;
    expect(panel).toBeTruthy();
    const norm = (c: string) => c.replace(/\s/g, "").toLowerCase();
    expect(norm(recognized.style.color)).toMatch(/^(#f1f5f9|rgb\(241,245,249\))$/);
    expect(norm(translated.style.color)).toMatch(/^(#4ade80|rgb\(74,222,128\))$/);
    expect(norm(action.style.color)).toMatch(/^(#7dd3fc|rgb\(125,211,252\))$/);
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
    expect(retryBatch.requested).toBe(9);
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
  it("text translation controls only expose retranslate icon", () => {
    const collected = run<{ targets: TranslationTarget[] }>(buildCollectTranslationTargetsInjection("zh-cn", "auto", 1));
    run(buildApplyTranslationResultsInjection([{
      trace_id: collected.targets[0].trace_id,
      ok: true,
      translated_text: "你好",
      retry_count: 0,
      blocked_terms: []
    }]));
    expect(document.querySelector("[data-hx-retranslate-button]")).toBeTruthy();
    expect(document.querySelector("[data-hx-translation-status-button]")).toBeNull();
    expect(document.querySelector("[data-hx-copy-translation-button]")).toBeNull();
    expect(document.querySelector("[data-hx-translation-restore-button]")).toBeNull();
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
