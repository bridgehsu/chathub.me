import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  installPrivacyGateStyle,
  installPrivacyGate,
  uninstallPrivacyGate,
  startPrivacyGateObserver,
  stopPrivacyGateObserver,
  installGateEventGuards,
  uninstallGateEventGuards,
  markPending,
  releaseReady,
  processPendingSurface,
  gateNode,
  getPrivacyGateStatus
} from "../wa-privacy-gate.js";
import { buildWhatsAppFixture, resetVRStore, SAMPLE } from "../__fixtures__/wa-surface-fixture.js";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  resetVRStore();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});
afterEach(() => {
  stopPrivacyGateObserver();
  uninstallGateEventGuards();
  resetVRStore();
});

describe("M3.7.4 privacy gate: pending → redact → ready", () => {
  it("1+2. gateNode hides a sensitive node, redacts, then marks ready", () => {
    buildWhatsAppFixture();
    installPrivacyGateStyle();
    const msg = document.createElement("div");
    msg.setAttribute("data-testid", "msg-container");
    msg.innerHTML = '<span class="selectable-text"><span>num ' + SAMPLE.PHONE2 + "</span></span>";
    document.querySelector('[data-testid="conversation-panel-messages"]')!.appendChild(msg);
    expect(gateNode(msg)).toBe(true);
    expect(msg.getAttribute("data-hx-privacy-ready")).toBe("true");
    expect(msg.getAttribute("data-hx-privacy-pending")).toBeNull();
    expect(msg.textContent).not.toContain(SAMPLE.PHONE2);
  });

  it("3. while pending (not yet processed) the node is marked hidden", () => {
    buildWhatsAppFixture();
    installPrivacyGateStyle();
    const msg = document.createElement("div");
    msg.innerHTML = "<span>" + SAMPLE.PHONE + "</span>";
    document.body.appendChild(msg);
    markPending(msg, "conversation_bubble");
    // pending attr drives CSS visibility:hidden — content not yet revealed
    expect(msg.getAttribute("data-hx-privacy-pending")).toBe("true");
    expect(msg.getAttribute("data-hx-privacy-ready")).toBeNull();
    const r = processPendingSurface(msg, "conversation_bubble");
    expect(r.ready).toBe(true);
    expect(msg.getAttribute("data-hx-privacy-ready")).toBe("true");
    expect(msg.textContent).not.toContain(SAMPLE.PHONE);
  });

  it("10. non-sensitive node is NOT gated (no flicker for normal text)", () => {
    buildWhatsAppFixture();
    installPrivacyGateStyle();
    const plain = document.createElement("div");
    plain.textContent = "just a normal greeting";
    document.body.appendChild(plain);
    expect(gateNode(plain)).toBe(false);
    expect(plain.getAttribute("data-hx-privacy-pending")).toBeNull();
    expect(plain.getAttribute("data-hx-privacy-ready")).toBeNull();
  });
});

describe("M3.7.4 gate observer auto-gates added nodes (no unredacted reveal)", () => {
  it("4. new chat_list preview is gated + redacted on insertion", async () => {
    buildWhatsAppFixture();
    installPrivacyGate();
    const row = document.createElement("div");
    row.innerHTML = '<div data-testid="cell-frame-container"><div data-testid="last-msg-status"><span>preview ' + SAMPLE.PHONE2 + "</span></div></div>";
    document.querySelector("#pane-side")!.appendChild(row);
    await wait(20);
    expect(row.textContent).not.toContain(SAMPLE.PHONE2);
    expect(getPrivacyGateStatus().sensitive_leak_prevented_count).toBeGreaterThan(0);
  });

  it("5. opened contact-profile drawer is gated + redacted", async () => {
    buildWhatsAppFixture();
    installPrivacyGate();
    const drawer = document.createElement("div");
    drawer.setAttribute("data-testid", "drawer-right");
    drawer.innerHTML = "<span>" + SAMPLE.PHONE + "</span><span>" + SAMPLE.EMAIL + "</span>";
    document.body.appendChild(drawer);
    await wait(20);
    expect(drawer.textContent).not.toContain(SAMPLE.PHONE);
    expect(drawer.textContent).not.toContain(SAMPLE.EMAIL);
  });

  it("6. tooltip/menu node is gated + redacted on appearance", async () => {
    buildWhatsAppFixture();
    installPrivacyGate();
    const tip = document.createElement("div");
    tip.setAttribute("role", "tooltip");
    tip.innerHTML = "<span>" + SAMPLE.PHONE + "</span>";
    document.body.appendChild(tip);
    await wait(20);
    expect(tip.textContent).not.toContain(SAMPLE.PHONE);
  });
});

describe("M3.7.4 event guards + timeout + restore", () => {
  it("7. pending surface blocks contextmenu / mouseover interaction", () => {
    buildWhatsAppFixture();
    installGateEventGuards();
    const el = document.createElement("div");
    el.innerHTML = "<span>x</span>";
    document.body.appendChild(el);
    markPending(el, "conversation_bubble");
    const span = el.querySelector("span")!;
    const ctx = new Event("contextmenu", { cancelable: true, bubbles: true });
    span.dispatchEvent(ctx);
    expect(ctx.defaultPrevented).toBe(true);
    const over = new Event("mouseover", { cancelable: true, bubbles: true });
    span.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
  });

  it("7b. non-pending surface does not block interaction", () => {
    buildWhatsAppFixture();
    installGateEventGuards();
    const el = document.createElement("div");
    el.innerHTML = "<span>ok</span>";
    document.body.appendChild(el);
    const over = new Event("mouseover", { cancelable: true, bubbles: true });
    el.querySelector("span")!.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(false);
  });

  it("8. timeout shows safe placeholder and counts, never reveals original", () => {
    vi.useFakeTimers();
    try {
      buildWhatsAppFixture();
      installPrivacyGateStyle();
      const el = document.createElement("div");
      el.innerHTML = "<span>" + SAMPLE.PHONE + "</span>";
      document.body.appendChild(el);
      markPending(el, "conversation_bubble"); // do NOT process → simulate stuck
      vi.advanceTimersByTime(800);
      expect(el.getAttribute("data-hx-privacy-timeout")).toBe("true");
      expect(getPrivacyGateStatus().safe_placeholder_used_count).toBeGreaterThan(0);
      // still hidden/placeholder, original never released to visible
      expect(el.getAttribute("data-hx-privacy-ready")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("9. uninstall clears all privacy-gate marks", () => {
    buildWhatsAppFixture();
    installPrivacyGate();
    const msg = document.createElement("div");
    msg.setAttribute("data-testid", "msg-container");
    msg.innerHTML = "<span>" + SAMPLE.PHONE2 + "</span>";
    document.querySelector('[data-testid="conversation-panel-messages"]')!.appendChild(msg);
    markPending(msg, "conversation_bubble");
    releaseReady(msg);
    expect(document.querySelectorAll("[data-hx-privacy-ready]").length).toBeGreaterThan(0);
    const cleared = uninstallPrivacyGate();
    expect(cleared).toBeGreaterThan(0);
    expect(document.querySelectorAll("[data-hx-privacy-pending],[data-hx-privacy-ready],[data-hx-privacy-surface]").length).toBe(0);
    expect(getPrivacyGateStatus().privacy_gate_enabled).toBe(false);
    expect(getPrivacyGateStatus().pending_surface_count).toBe(0);
  });

  it("style injection + observer start are idempotent", () => {
    buildWhatsAppFixture();
    expect(installPrivacyGateStyle()).toBe(true);
    expect(installPrivacyGateStyle()).toBe(true);
    expect(document.querySelectorAll("#hx-privacy-gate-style").length).toBe(1);
    expect(startPrivacyGateObserver()).toBe(true);
    expect(startPrivacyGateObserver()).toBe(true);
  });
});
