import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  scanAllSurfaces,
  enableVisiblePrivacyRedaction,
  disableVisiblePrivacyRedaction,
  getAutoRedactionStatus
} from "../wa-auto-redaction.js";
import { isVisibleRedactionObserverRunning, stopVisibleRedactionObserver } from "../wa-mutation-observer.js";
import { getVisibleRedactionStatus } from "../wa-visible-redaction.js";
import { stopPrivacyGateObserver, uninstallGateEventGuards } from "../wa-privacy-gate.js";
import { uninstallCopyGuard, uninstallClickGuard } from "../wa-interaction-guards.js";
import { buildWhatsAppFixture, resetVRStore, SAMPLE } from "../__fixtures__/wa-surface-fixture.js";

function paneSideText(): string {
  return document.querySelector("#pane-side")?.textContent || "";
}
function bubbleText(): string {
  return document.querySelector('[data-testid="conversation-panel-messages"]')?.textContent || "";
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  resetVRStore();
  document.body.innerHTML = "";
});
afterEach(() => {
  stopVisibleRedactionObserver();
  stopPrivacyGateObserver();
  uninstallGateEventGuards();
  uninstallCopyGuard();
  uninstallClickGuard();
  resetVRStore();
});

describe("M3.7.3 enable: default-on visible privacy + initial auto-redaction", () => {
  it("enable redacts existing content across surfaces and starts observer", () => {
    buildWhatsAppFixture({ withContactProfile: true });
    const res = enableVisiblePrivacyRedaction();
    expect(res.visible_privacy_redaction_default_on).toBe(true);
    expect(res.auto_redact_enabled).toBe(true);
    expect(res.observer_started).toBe(true);
    expect(isVisibleRedactionObserverRunning()).toBe(true);
    const initial = res.initial as { total_redacted: number };
    expect(initial.total_redacted).toBeGreaterThan(0);
    expect(paneSideText()).not.toContain(SAMPLE.PHONE2);
    expect(bubbleText()).not.toContain(SAMPLE.PHONE);
    expect(document.querySelector('[data-testid="drawer-right"]')!.textContent).not.toContain(SAMPLE.PHONE);
  });

  it("privacy redaction is independent of bubble translation demo (window.__hx absent)", () => {
    buildWhatsAppFixture();
    expect((window as unknown as { __hx?: unknown }).__hx).toBeUndefined();
    enableVisiblePrivacyRedaction();
    const st = getAutoRedactionStatus();
    expect(st.bubble_translation_demo_enabled).toBe(false);
    expect(st.visible_privacy_redaction_enabled).toBe(true);
    expect(paneSideText()).not.toContain(SAMPLE.PHONE2);
  });
});

describe("M3.7.3 auto-redact new content via observer", () => {
  it("redacts a newly inserted message node without manual action", async () => {
    buildWhatsAppFixture();
    enableVisiblePrivacyRedaction({ debounceMs: 5, minIntervalMs: 5 });
    const panel = document.querySelector('[data-testid="conversation-panel-messages"]')!;
    const before = getVisibleRedactionStatus().total_redacted_nodes;
    // 模拟新消息到达
    const msg = document.createElement("div");
    msg.setAttribute("data-testid", "msg-container");
    msg.innerHTML = '<span class="selectable-text"><span>new ' + SAMPLE.PHONE2 + " ping</span></span>";
    panel.appendChild(msg);
    await wait(40);
    expect(getVisibleRedactionStatus().total_redacted_nodes).toBeGreaterThan(before);
    expect(panel.textContent).not.toContain(SAMPLE.PHONE2);
  });

  it("redacts a newly inserted chat-list preview node", async () => {
    buildWhatsAppFixture();
    enableVisiblePrivacyRedaction({ debounceMs: 5, minIntervalMs: 5 });
    const pane = document.querySelector("#pane-side")!;
    const row = document.createElement("div");
    row.innerHTML = '<div data-testid="last-msg-status"><span>preview ' + SAMPLE.EMAIL + "</span></div>";
    pane.appendChild(row);
    await wait(40);
    expect(pane.textContent).not.toContain(SAMPLE.EMAIL);
  });

  it("is idempotent: repeated observer triggers do not re-process", async () => {
    buildWhatsAppFixture();
    enableVisiblePrivacyRedaction({ debounceMs: 5, minIntervalMs: 5 });
    await wait(20);
    const afterFirst = getVisibleRedactionStatus().total_redacted_nodes;
    // 触发多次无新增敏感内容的 mutation
    for (let i = 0; i < 5; i++) {
      const d = document.createElement("div");
      d.textContent = "harmless plain text " + i;
      document.querySelector("#main")!.appendChild(d);
    }
    await wait(40);
    expect(getVisibleRedactionStatus().total_redacted_nodes).toBe(afterFirst);
  });
});

describe("M3.7.3 scanAllSurfaces error boundary", () => {
  it("absent surfaces are not_available, not errors; one surface cannot break others", () => {
    buildWhatsAppFixture();
    const res = scanAllSurfaces();
    expect(Array.isArray(res.errors)).toBe(true);
    expect(res.errors.length).toBe(0);
    const bubble = res.surfaces.find((s) => s.surface_type === "conversation_bubble")!;
    const search = res.surfaces.find((s) => s.surface_type === "search_results")!;
    expect(bubble.redacted_node_count).toBeGreaterThan(0);
    expect(search.status).toBe("not_available");
    expect(res.total_redacted).toBeGreaterThan(0);
  });
});

describe("M3.7.3 disable: stop observer + restore", () => {
  it("disable restores original text and remaining=0", () => {
    buildWhatsAppFixture();
    const original = bubbleText();
    enableVisiblePrivacyRedaction();
    expect(bubbleText()).not.toBe(original);
    const res = disableVisiblePrivacyRedaction();
    expect(res.restored_node_count as number).toBeGreaterThan(0);
    expect(res.remaining_hx_redacted_nodes).toBe(0);
    expect(isVisibleRedactionObserverRunning()).toBe(false);
    expect(bubbleText()).toBe(original);
  });

  it("after disable, new content is NOT auto-redacted (observer stopped)", async () => {
    buildWhatsAppFixture();
    enableVisiblePrivacyRedaction({ debounceMs: 5, minIntervalMs: 5 });
    disableVisiblePrivacyRedaction();
    const panel = document.querySelector('[data-testid="conversation-panel-messages"]')!;
    const msg = document.createElement("div");
    msg.setAttribute("data-testid", "msg-container");
    msg.innerHTML = '<span class="selectable-text"><span>late ' + SAMPLE.PHONE2 + "</span></span>";
    panel.appendChild(msg);
    await wait(40);
    // observer 已停，新内容保留原文（未脱敏）
    expect(panel.textContent).toContain(SAMPLE.PHONE2);
  });
});

describe("M3.7.3 status reporting", () => {
  it("getAutoRedactionStatus exposes both toggles and observer state", () => {
    buildWhatsAppFixture();
    enableVisiblePrivacyRedaction();
    const st = getAutoRedactionStatus();
    expect(st.visible_privacy_redaction_enabled).toBe(true);
    expect(st.auto_redact_enabled).toBe(true);
    expect(st.observer_running).toBe(true);
    expect(st.observer_halted).toBe(false);
    expect(st.bubble_translation_demo_enabled).toBe(false);
    expect(st.no_chat_text_logged).toBe(true);
  });

  it("enable with autoRedact:false redacts once but does not start observer", () => {
    buildWhatsAppFixture();
    const res = enableVisiblePrivacyRedaction({ autoRedact: false });
    expect(res.auto_redact_enabled).toBe(false);
    expect(res.observer_started).toBe(false);
    expect(isVisibleRedactionObserverRunning()).toBe(false);
    expect((res.initial as { total_redacted: number }).total_redacted).toBeGreaterThan(0);
  });
});
