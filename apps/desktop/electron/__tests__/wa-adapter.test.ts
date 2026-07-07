import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import {
  getConversationRoot, findMessageBubbles, getBubbleTextContainer, classifyBubbleType,
  createMessageFingerprint, storeOriginalBubbleSnapshot, markBubbleProcessed, rejectWithReason,
  waDryRunSample, type RejectRecord
} from "../wa-adapter";

const FIXTURE = readFileSync(resolve(__dirname, "../__fixtures__/whatsapp-conversation.html"), "utf8");

function load() {
  document.body.innerHTML = FIXTURE;
}

const report: Record<string, unknown> = { suite: "wa-adapter", cases: {} as Record<string, boolean> };
const mark = (name: string, ok: boolean) => { (report.cases as Record<string, boolean>)[name] = ok; };

beforeEach(load);

describe("Bubble Adapter base", () => {
  it("findMessageBubbles scoped to #main, distinct, excludes chat-list and header/footer", () => {
    const bubbles = findMessageBubbles(document);
    expect(bubbles.length).toBe(8); // 8 msg-container in conversation panel, NOT chat-list rows
    // none inside #pane-side
    expect(bubbles.some((b) => b.closest("#pane-side"))).toBe(false);
    mark("distinct_scoped_messages", bubbles.length === 8);
  });

  it("getConversationRoot resolves #main", () => {
    expect(getConversationRoot(document)).toBeTruthy();
    mark("conversation_root", !!getConversationRoot(document));
  });

  it("getBubbleTextContainer finds text container", () => {
    const b = findMessageBubbles(document)[0];
    const c = getBubbleTextContainer(b);
    expect(c).toBeTruthy();
    mark("text_container", !!c);
  });

  it("classifyBubbleType classifies text/image/quote/emoji", () => {
    const b = findMessageBubbles(document);
    const types = b.map(classifyBubbleType);
    expect(types[0]).toBe("text");
    expect(types[1]).toBe("image");
    expect(types[2]).toBe("quote");
    expect(types[3]).toBe("emoji");
    expect(types[4]).toBe("text"); // text-form emoji remains a text bubble for adapter sampling
    expect(types[5]).toBe("text"); // text + reaction → text
    expect(types[6]).toBe("voice");
    expect(types[7]).toBe("unknown");
    mark("classify", types[0] === "text" && types[1] === "image" && types[2] === "quote" && types[3] === "emoji");
  });

  it("createMessageFingerprint deterministic + distinct per message", () => {
    const b = findMessageBubbles(document);
    const fp0a = createMessageFingerprint(b[0]);
    load();
    const fp0b = createMessageFingerprint(findMessageBubbles(document)[0]);
    expect(fp0a).toBe(fp0b); // deterministic
    const fps = findMessageBubbles(document).map(createMessageFingerprint);
    expect(new Set(fps).size).toBe(fps.length); // distinct
    expect(fp0a).toMatch(/^[0-9a-f]{8}$/); // hash only, no text
    mark("fingerprint_deterministic_distinct", fp0a === fp0b && new Set(fps).size === fps.length);
  });

  it("storeOriginalBubbleSnapshot stores innerHTML for reversibility", () => {
    const b = findMessageBubbles(document)[0];
    const store = new Map<string, string>();
    storeOriginalBubbleSnapshot(b, store, "fp1");
    expect(store.get("fp1")).toContain("Hello, test message one");
    mark("snapshot_stored", (store.get("fp1") ?? "").length > 0);
  });

  it("markBubbleProcessed sets data-hx-* on (mock) node", () => {
    const b = findMessageBubbles(document)[0];
    markBubbleProcessed(b, "fpX", "wa-adapter-1.0.0");
    expect(b.getAttribute("data-hx-processed")).toBe("wa-adapter-1.0.0");
    expect(b.getAttribute("data-hx-message-fingerprint")).toBe("fpX");
    mark("mark_processed_mock", b.getAttribute("data-hx-message-fingerprint") === "fpX");
  });

  it("rejectWithReason records reason + node summary", () => {
    const b = findMessageBubbles(document)[5]; // malformed
    const rejects: RejectRecord[] = [];
    rejectWithReason(b, "no_text_or_known_type", rejects);
    expect(rejects.length).toBe(1);
    expect(rejects[0].reason).toBe("no_text_or_known_type");
    mark("reject_reason", rejects[0].reason === "no_text_or_known_type");
  });

  it("waDryRunSample distinct counts consistent with findMessageBubbles, no mutation", () => {
    const before = document.body.innerHTML;
    const r = waDryRunSample(document);
    const after = document.body.innerHTML;
    expect(after).toBe(before); // NO mutation
    expect(r.distinct_message_count).toBe(findMessageBubbles(document).length); // drift guard
    expect(r.distinct_message_count).toBe(8);
    expect(r.distinct_text_container_count).toBe(4);
    expect(r.image_detected).toBe(true);
    expect(r.voice_detected).toBe(true);
    expect(r.quote_detected).toBe(true);
    expect(r.emoji_detected).toBe(true);
    expect(r.reaction_detected).toBe(true);
    expect(r.reject_count).toBe(1);
    expect(r.fingerprints_generated).toBe(7);
    expect(r.no_dom_mutation_confirmed && r.no_send_action_confirmed && r.no_chat_text_logged).toBe(true);
    mark("dryrun_consistent_no_mutation", after === before && r.distinct_message_count === 8 && r.reject_count === 1);
  });
});

afterAll(() => {
  const cases = report.cases as Record<string, boolean>;
  const pass = Object.values(cases).every(Boolean);
  const out = { ...report, pass, ts: "fixture-run" };
  try {
    mkdirSync(resolve(__dirname, "../../../../docs/evidence"), { recursive: true });
    writeFileSync(resolve(__dirname, "../../../../docs/evidence/mvp3-bubble-adapter-test-report.json"), JSON.stringify(out, null, 2));
  } catch { /* path optional */ }
});
