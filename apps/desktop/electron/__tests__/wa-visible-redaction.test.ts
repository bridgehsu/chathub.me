import { describe, it, expect, beforeEach } from "vitest";
import {
  findSensitiveTextNodes,
  redactTextNodeInPlace,
  restoreRedactedTextNodes,
  clearRedactionMarks,
  getVisibleRedactionStatus,
  createTextNodeFingerprint,
  isSkippableParent,
  ensureVRStore
} from "../wa-visible-redaction.js";
import { scanSurface, findVisibleSurfaces, resolveSurfaceRoot } from "../wa-surface-scanner.js";
import { buildWhatsAppFixture, resetVRStore, SAMPLE } from "../__fixtures__/wa-surface-fixture.js";

function textOf(sel: string): string {
  const el = document.querySelector(sel);
  return el ? el.textContent || "" : "";
}

beforeEach(() => {
  resetVRStore();
  document.body.innerHTML = "";
});

describe("M3.7.2 visible redaction — per-surface phone/email/crypto/mnemonic", () => {
  it("1. conversation_bubble: phone redacted in place", () => {
    buildWhatsAppFixture();
    const res = scanSurface("conversation_bubble");
    expect(res.redacted_node_count).toBeGreaterThan(0);
    const panel = textOf('[data-testid="conversation-panel-messages"]');
    expect(panel).not.toContain(SAMPLE.PHONE);
  });

  it("2. chat_list: phone redacted in place", () => {
    buildWhatsAppFixture();
    const res = scanSurface("chat_list");
    expect(res.redacted_node_count).toBeGreaterThan(0);
    expect(textOf("#pane-side")).not.toContain(SAMPLE.PHONE2);
  });

  it("3. header: phone redacted when title is a phone number", () => {
    buildWhatsAppFixture({ headerTitle: SAMPLE.PHONE });
    const res = scanSurface("header");
    expect(res.redacted_node_count).toBeGreaterThan(0);
    expect(textOf("#main header")).not.toContain(SAMPLE.PHONE);
  });

  it("3b. header: no sensitive candidate when title is a normal name", () => {
    buildWhatsAppFixture({ headerTitle: "Alice" });
    const res = scanSurface("header");
    expect(res.redacted_node_count).toBe(0);
    expect(res.status).toBe("scanned");
  });

  it("4. contact_profile: phone redacted in drawer", () => {
    buildWhatsAppFixture({ withContactProfile: true });
    const res = scanSurface("contact_profile");
    expect(res.redacted_node_count).toBeGreaterThan(0);
    expect(textOf('[data-testid="drawer-right"]')).not.toContain(SAMPLE.PHONE);
  });

  it("5. group_member_list: member phone redacted", () => {
    buildWhatsAppFixture({ withGroupMembers: true });
    const res = scanSurface("group_member_list");
    expect(res.redacted_node_count).toBeGreaterThan(0);
    expect(textOf('[data-testid="group-participant-row"]')).not.toContain(SAMPLE.PHONE);
  });

  it("6. email redacted in visible surface", () => {
    buildWhatsAppFixture();
    scanSurface("chat_list");
    expect(textOf("#pane-side")).not.toContain(SAMPLE.EMAIL);
  });

  it("7. crypto address redacted", () => {
    buildWhatsAppFixture();
    scanSurface("conversation_bubble");
    expect(textOf('[data-testid="conversation-panel-messages"]')).not.toContain(SAMPLE.CRYPTO);
  });

  it("8. mnemonic redacted", () => {
    buildWhatsAppFixture();
    scanSurface("conversation_bubble");
    expect(textOf('[data-testid="conversation-panel-messages"]')).not.toContain(SAMPLE.MNEMONIC);
  });

  it("9. plain text is not processed", () => {
    buildWhatsAppFixture();
    scanSurface("conversation_bubble");
    expect(textOf('[data-testid="conversation-panel-messages"]')).toContain(SAMPLE.PLAIN);
  });
});

describe("M3.7.2 skip rules", () => {
  it("10. footer / contenteditable / send button are skipped", () => {
    buildWhatsAppFixture();
    scanSurface("conversation_bubble");
    // footer 输入框草稿 + 发送按钮里的手机号必须保留原文（未脱敏）
    expect(textOf("footer")).toContain(SAMPLE.PHONE);
    expect(document.querySelector("footer [contenteditable] , footer [data-testid='send']")).toBeTruthy();
    expect(textOf('[data-testid="send"]')).toContain(SAMPLE.PHONE);
  });

  it("11. HX own UI is skipped", () => {
    buildWhatsAppFixture();
    // 直接定位 HX UI 文本节点并尝试脱敏，应被拒
    const hxNode = document.querySelector("[data-hx-ui] span")!.firstChild as Text;
    const r = redactTextNodeInPlace(hxNode, "chat_list");
    expect(r.redacted).toBe(false);
    expect(r.reason).toBe("skipped_scope");
    expect(textOf("[data-hx-ui]")).toContain(SAMPLE.PHONE);
  });

  it("12. script/style/svg/canvas/aria-hidden are skipped", () => {
    buildWhatsAppFixture();
    const before = textOf("#skip-zone");
    // 直接对 skip-zone 根扫描，不应找到任何敏感节点
    const root = document.querySelector("#skip-zone")!;
    const nodes = findSensitiveTextNodes(root);
    expect(nodes.length).toBe(0);
    expect(textOf("#skip-zone")).toBe(before);
  });
});

describe("M3.7.2 idempotency / reversibility / marks", () => {
  it("13. idempotent: second scan does not re-process", () => {
    buildWhatsAppFixture();
    const first = scanSurface("conversation_bubble");
    expect(first.redacted_node_count).toBeGreaterThan(0);
    const snapshot = textOf('[data-testid="conversation-panel-messages"]');
    const second = scanSurface("conversation_bubble");
    expect(second.redacted_node_count).toBe(0);
    expect(second.scanned_node_count).toBe(0);
    expect(textOf('[data-testid="conversation-panel-messages"]')).toBe(snapshot);
  });

  it("14. restore brings back original text", () => {
    buildWhatsAppFixture();
    const original = textOf('[data-testid="conversation-panel-messages"]');
    scanSurface("conversation_bubble");
    expect(textOf('[data-testid="conversation-panel-messages"]')).not.toBe(original);
    const restored = restoreRedactedTextNodes();
    expect(restored).toBeGreaterThan(0);
    expect(textOf('[data-testid="conversation-panel-messages"]')).toBe(original);
    expect(getVisibleRedactionStatus().remaining_hx_redacted_nodes).toBe(0);
  });

  it("15. clearRedactionMarks removes all data-hx-* marks", () => {
    buildWhatsAppFixture();
    scanSurface("conversation_bubble");
    expect(document.querySelectorAll("[data-hx-vr]").length).toBeGreaterThan(0);
    const cleared = clearRedactionMarks();
    expect(cleared).toBeGreaterThan(0);
    expect(document.querySelectorAll("[data-hx-vr]").length).toBe(0);
    expect(document.querySelectorAll("[data-hx-redacted]").length).toBe(0);
    expect(document.querySelectorAll("[data-hx-surface]").length).toBe(0);
    expect(document.querySelectorAll("[data-hx-fingerprint]").length).toBe(0);
  });
});

describe("M3.7.2 evidence safety / structure preservation", () => {
  it("16. JSON evidence contains no raw text / PII", () => {
    buildWhatsAppFixture({ withContactProfile: true, withGroupMembers: true });
    const results = ["conversation_bubble", "chat_list", "header", "contact_profile", "group_member_list"].map((t) => scanSurface(t));
    const json = JSON.stringify(results);
    for (const v of [SAMPLE.PHONE, SAMPLE.PHONE2, SAMPLE.EMAIL, SAMPLE.CRYPTO, SAMPLE.MNEMONIC]) {
      expect(json).not.toContain(v);
    }
    // 也不含脱敏后文本片段（masked）；只允许 selector/计数
    expect(json).not.toContain("***");
    expect(json).not.toContain("[REDACTED_MNEMONIC]");
  });

  it("17. #pane-side redaction keeps container structure & click targets intact", () => {
    buildWhatsAppFixture();
    const cell = document.querySelector('#pane-side [data-testid="cell-frame-container"]')!;
    const beforeChildren = cell.children.length;
    const beforeTitleEl = document.querySelector('#pane-side [data-testid="cell-frame-title"]');
    scanSurface("chat_list");
    const afterCell = document.querySelector('#pane-side [data-testid="cell-frame-container"]')!;
    expect(afterCell.children.length).toBe(beforeChildren);
    expect(document.querySelector('#pane-side [data-testid="cell-frame-title"]')).toBe(beforeTitleEl);
    expect(document.querySelector('#pane-side [data-testid="last-msg-status"]')).toBeTruthy();
  });

  it("18. #main redaction does not touch existing bubble-translation (data-hx-processed) structure", () => {
    buildWhatsAppFixture({ withProcessedBubble: true });
    const processed = document.querySelector('[data-hx-processed]')!;
    const beforeHtml = processed.innerHTML;
    const res = scanSurface("conversation_bubble");
    // 已处理气泡被跳过：结构不变、未被二次脱敏
    expect(document.querySelector('[data-hx-processed]')!.innerHTML).toBe(beforeHtml);
    // 其它未处理气泡仍正常脱敏
    expect(res.redacted_node_count).toBeGreaterThan(0);
  });
});

describe("M3.7.2 surface scanner + engine plumbing", () => {
  it("findVisibleSurfaces lists all 8 surface types with hit flags", () => {
    buildWhatsAppFixture();
    const surfaces = findVisibleSurfaces();
    const types = surfaces.map((s) => s.surface_type);
    expect(types).toEqual([
      "conversation_bubble",
      "chat_list",
      "header",
      "contact_profile",
      "group_profile",
      "group_member_list",
      "search_results",
      "tooltip_or_popover"
    ]);
    expect(surfaces.find((s) => s.surface_type === "conversation_bubble")!.root_selector_hit).toBe(true);
    expect(surfaces.find((s) => s.surface_type === "chat_list")!.root_selector_hit).toBe(true);
  });

  it("scanSurface returns not_available when surface absent", () => {
    buildWhatsAppFixture();
    const res = scanSurface("tooltip_or_popover");
    expect(res.status).toBe("not_available");
    expect(res.redacted_node_count).toBe(0);
  });

  it("dryRun counts sensitive candidates without redacting (read-only pre-count)", () => {
    buildWhatsAppFixture();
    const before = textOf('[data-testid="conversation-panel-messages"]');
    const res = scanSurface("conversation_bubble", { dryRun: true });
    expect(res.scanned_node_count).toBeGreaterThan(0);
    expect(res.redacted_node_count).toBe(0);
    expect(textOf('[data-testid="conversation-panel-messages"]')).toBe(before);
    expect(getVisibleRedactionStatus().total_redacted_nodes).toBe(0);
  });

  it("privacy redaction is independent from any translation toggle", () => {
    // 没有任何 window.__hx / 翻译开关；可见脱敏仍生效
    buildWhatsAppFixture();
    expect((window as unknown as { __hx?: unknown }).__hx).toBeUndefined();
    const res = scanSurface("chat_list");
    expect(res.redacted_node_count).toBeGreaterThan(0);
  });

  it("fingerprint is stable for the same node text/position", () => {
    buildWhatsAppFixture();
    const node = document.querySelector('[data-testid="last-msg-status"] span')!.firstChild as Text;
    expect(createTextNodeFingerprint(node)).toBe(createTextNodeFingerprint(node));
  });

  it("isSkippableParent flags footer/input/send/hx-ui/script", () => {
    buildWhatsAppFixture();
    expect(isSkippableParent(document.querySelector("footer [contenteditable]"))).toBe(true);
    expect(isSkippableParent(document.querySelector('[data-testid="send"]'))).toBe(true);
    expect(isSkippableParent(document.querySelector("[data-hx-ui] span"))).toBe(true);
    expect(isSkippableParent(document.querySelector('[data-testid="cell-frame-title"] span'))).toBe(false);
  });

  it("ensureVRStore initializes an isolated store", () => {
    buildWhatsAppFixture();
    const s = ensureVRStore();
    expect(s.version).toBe("m3.7.2");
    expect(Array.isArray(s.list)).toBe(true);
    expect(resolveSurfaceRoot("conversation_bubble").root).toBeTruthy();
  });
});
