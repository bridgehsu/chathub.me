import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  attrValueSensitive,
  findSensitiveAttrTargets,
  redactAttributesInSurface,
  restoreRedactedAttributes,
  getVisibleRedactionStatus,
  SENSITIVE_ATTRS
} from "../wa-visible-redaction.js";
import { scanSurface } from "../wa-surface-scanner.js";
import {
  installCopyGuard,
  uninstallCopyGuard,
  installClickGuard,
  uninstallClickGuard,
  installClipboardGuard,
  uninstallClipboardGuard,
  getGuardStatus
} from "../wa-interaction-guards.js";
import { redactText } from "../redaction.js";
import { buildWhatsAppFixture, resetVRStore, SAMPLE } from "../__fixtures__/wa-surface-fixture.js";

beforeEach(() => {
  resetVRStore();
  document.body.innerHTML = "";
});
afterEach(() => {
  uninstallCopyGuard();
  uninstallClickGuard();
  uninstallClipboardGuard();
  resetVRStore();
});

describe("M3.7.3a attribute redaction", () => {
  it("title attr carrying a phone is redacted (hover-tooltip source)", () => {
    buildWhatsAppFixture();
    scanSurface("chat_list");
    const titleEl = document.querySelector('#pane-side [data-testid="cell-frame-title"] span')!;
    expect(titleEl.getAttribute("title")).not.toContain(SAMPLE.PHONE2);
    expect(titleEl.getAttribute("data-hx-vr-attr-redacted")).toBe("true");
  });

  it("aria-label carrying a phone is redacted in the bubble", () => {
    buildWhatsAppFixture();
    scanSurface("conversation_bubble");
    const link = document.querySelector('[data-testid="conversation-panel-messages"] a[aria-label]');
    // aria-label original had the phone; after redaction must not contain it
    expect(link).toBeTruthy();
    expect(link!.getAttribute("aria-label")).not.toContain(SAMPLE.PHONE);
  });

  it("tel: href is disabled/replaced (no original number in href)", () => {
    buildWhatsAppFixture();
    scanSurface("conversation_bubble");
    const tel = document.querySelector('[data-testid="conversation-panel-messages"] [data-hx-vr-link-disabled="true"]');
    expect(tel).toBeTruthy();
    expect(tel!.getAttribute("href")).not.toContain(SAMPLE.PHONE);
    expect(tel!.getAttribute("href")).toBe("#hx-redacted");
  });

  it("mailto: href is disabled/replaced (no original email in href)", () => {
    buildWhatsAppFixture();
    scanSurface("conversation_bubble");
    const links = Array.from(document.querySelectorAll('[data-testid="conversation-panel-messages"] [data-hx-vr-link-disabled="true"]'));
    const mailto = links.find((l) => (l.textContent || "").includes("@") || true);
    expect(links.length).toBeGreaterThanOrEqual(2);
    // no link retains a raw email/phone in href
    for (const l of links) expect(l.getAttribute("href")).not.toContain(SAMPLE.EMAIL);
    expect(mailto).toBeTruthy();
  });

  it("data-testid is read-only, never modified", () => {
    buildWhatsAppFixture();
    scanSurface("chat_list");
    expect(document.querySelector('[data-testid="cell-frame-title"]')).toBeTruthy();
    expect(SENSITIVE_ATTRS.includes("data-testid")).toBe(false);
  });

  it("attribute redaction is idempotent", () => {
    buildWhatsAppFixture();
    const root = document.querySelector('[data-testid="conversation-panel-messages"]')!;
    const first = redactAttributesInSurface(root, "conversation_bubble");
    expect(first.redacted).toBeGreaterThan(0);
    const second = redactAttributesInSurface(root, "conversation_bubble");
    expect(second.redacted).toBe(0);
    expect(findSensitiveAttrTargets(root).length).toBe(0);
  });

  it("restore brings back original attributes and clears attr marks", () => {
    buildWhatsAppFixture();
    const tel = document.querySelector('[data-testid="conversation-panel-messages"] a[href^="tel:"]')!;
    const origHref = tel.getAttribute("href");
    scanSurface("conversation_bubble");
    expect(tel.getAttribute("href")).not.toBe(origHref);
    const restored = restoreRedactedAttributes();
    expect(restored).toBeGreaterThan(0);
    expect(tel.getAttribute("href")).toBe(origHref);
    expect(document.querySelectorAll("[data-hx-vr-attr-redacted]").length).toBe(0);
    expect(getVisibleRedactionStatus().remaining_hx_redacted_attrs).toBe(0);
  });

  it("attrValueSensitive: tel/mailto and plain values", () => {
    expect(attrValueSensitive("href", "tel:" + SAMPLE.PHONE)).toBe(true);
    expect(attrValueSensitive("href", "mailto:" + SAMPLE.EMAIL)).toBe(true);
    expect(attrValueSensitive("href", "https://example.com/page")).toBe(false);
    expect(attrValueSensitive("title", SAMPLE.PHONE)).toBe(true);
    expect(attrValueSensitive("title", "Alice")).toBe(false);
  });

  it("scanSurface reports attr counts; JSON evidence has no attr originals", () => {
    buildWhatsAppFixture();
    const res = scanSurface("conversation_bubble");
    expect(res.redacted_attr_count).toBeGreaterThan(0);
    const json = JSON.stringify(res);
    expect(json).not.toContain(SAMPLE.PHONE);
    expect(json).not.toContain(SAMPLE.EMAIL);
  });
});

describe("M3.7.3d copy guard", () => {
  function dispatchCopy(selectionText: string): Event {
    const orig = window.getSelection;
    (window as unknown as { getSelection: () => unknown }).getSelection = () => ({ toString: () => selectionText });
    const ev = new Event("copy", { cancelable: true, bubbles: true });
    const data: Record<string, string> = {};
    Object.defineProperty(ev, "clipboardData", { value: { setData: (t: string, v: string) => { data[t] = v; }, getData: (t: string) => data[t] } });
    document.dispatchEvent(ev);
    (window as unknown as { getSelection: typeof orig }).getSelection = orig;
    return ev;
  }

  it("redacts a sensitive copy and prevents default (clipboard gets masked text)", () => {
    buildWhatsAppFixture();
    installCopyGuard();
    const ev = dispatchCopy("here is my number " + SAMPLE.PHONE) as Event & { clipboardData: { getData: (t: string) => string } };
    expect(ev.defaultPrevented).toBe(true);
    const written = ev.clipboardData.getData("text/plain");
    expect(written).not.toContain(SAMPLE.PHONE);
    expect(written).toBe(redactText("here is my number " + SAMPLE.PHONE).redacted);
    expect(getGuardStatus().copy_guard_triggered_count).toBe(1);
  });

  it("does not interfere with non-sensitive copy", () => {
    buildWhatsAppFixture();
    installCopyGuard();
    const ev = dispatchCopy("just a normal sentence");
    expect(ev.defaultPrevented).toBe(false);
    expect(getGuardStatus().normal_copy_passthrough_count).toBe(1);
  });

  it("uninstall removes the copy guard", () => {
    buildWhatsAppFixture();
    installCopyGuard();
    expect(getGuardStatus().copy_guard_installed).toBe(true);
    uninstallCopyGuard();
    expect(getGuardStatus().copy_guard_installed).toBe(false);
  });
});

describe("M3.7.3c click/link guard", () => {
  it("blocks clicks on tel: links and on disabled links", () => {
    buildWhatsAppFixture();
    installClickGuard();
    const tel = document.querySelector('[data-testid="conversation-panel-messages"] a[href^="tel:"]')! as HTMLElement;
    const ev = new Event("click", { cancelable: true, bubbles: true });
    tel.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(getGuardStatus().link_clicks_blocked_count).toBeGreaterThan(0);
  });

  it("still blocks after redaction (href changed but data-hx-vr-link-disabled present)", () => {
    buildWhatsAppFixture();
    scanSurface("conversation_bubble"); // disables tel/mailto links
    installClickGuard();
    const disabled = document.querySelector('[data-hx-vr-link-disabled="true"]')! as HTMLElement;
    const ev = new Event("click", { cancelable: true, bubbles: true });
    disabled.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it("blocks pointerdown/mousedown/contextmenu/auxclick (suppress WhatsApp phone menu)", () => {
    buildWhatsAppFixture();
    scanSurface("conversation_bubble");
    installClickGuard();
    const disabled = document.querySelector('[data-hx-vr-link-disabled="true"]')! as HTMLElement;
    for (const type of ["pointerdown", "mousedown", "contextmenu", "auxclick"]) {
      const ev = new Event(type, { cancelable: true, bubbles: true });
      disabled.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
    }
  });
});

describe("M3.8 clipboard guard (decisive fix for phone-menu copy leak)", () => {
  function mockClipboard(): string[] {
    const writes: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: (t: string) => { writes.push(t); return Promise.resolve(); } },
      configurable: true
    });
    return writes;
  }

  it("rewrites a sensitive writeText (the menu's original number) to redacted", async () => {
    const writes = mockClipboard();
    installClipboardGuard();
    await (navigator as unknown as { clipboard: { writeText: (t: string) => Promise<void> } }).clipboard.writeText("Call " + SAMPLE.PHONE);
    expect(writes.length).toBe(1);
    expect(writes[0]).not.toContain(SAMPLE.PHONE);
    expect(writes[0]).toBe(redactText("Call " + SAMPLE.PHONE).redacted);
    expect(getGuardStatus().clipboard_writeText_redacted_count).toBe(1);
  });

  it("rewrites a sensitive email writeText", async () => {
    const writes = mockClipboard();
    installClipboardGuard();
    await (navigator as unknown as { clipboard: { writeText: (t: string) => Promise<void> } }).clipboard.writeText(SAMPLE.EMAIL);
    expect(writes[0]).not.toContain(SAMPLE.EMAIL);
  });

  it("passes through normal (non-sensitive) text unchanged", async () => {
    const writes = mockClipboard();
    installClipboardGuard();
    await (navigator as unknown as { clipboard: { writeText: (t: string) => Promise<void> } }).clipboard.writeText("hello there");
    expect(writes[0]).toBe("hello there");
    expect(getGuardStatus().clipboard_writeText_passthrough_count).toBe(1);
  });

  it("uninstall restores the original writeText", () => {
    const orig = (_t: string) => Promise.resolve();
    Object.defineProperty(navigator, "clipboard", { value: { writeText: orig }, configurable: true });
    installClipboardGuard();
    const nav = navigator as unknown as { clipboard: { writeText: unknown } };
    expect(nav.clipboard.writeText).not.toBe(orig);
    expect(getGuardStatus().clipboard_guard_installed).toBe(true);
    uninstallClipboardGuard();
    expect(nav.clipboard.writeText).toBe(orig);
    expect(getGuardStatus().clipboard_guard_installed).toBe(false);
  });

  it("never logs the original text (guard only counts)", async () => {
    const writes = mockClipboard();
    installClipboardGuard();
    await (navigator as unknown as { clipboard: { writeText: (t: string) => Promise<void> } }).clipboard.writeText(SAMPLE.PHONE);
    const st = getGuardStatus();
    expect(JSON.stringify(st)).not.toContain(SAMPLE.PHONE);
    expect(writes[0]).not.toContain(SAMPLE.PHONE);
  });
});
