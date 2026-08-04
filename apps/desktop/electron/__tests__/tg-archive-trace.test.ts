import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("tg-archive-trace injection", () => {
  const src = readFileSync(join(__dirname, "../tg-archive-trace.ts"), "utf8");

  it("uses v5 injection that does not bail when peerId is empty", () => {
    expect(src).toContain("tg-archive-v5");
    expect(src).toContain('chatId = "tg:active"');
    expect(src).toContain("findBubbles");
    expect(src).toContain("appImManager?.chat?.peerId");
  });

  it("classifies TG groups by negative peer id, not .chat className", () => {
    expect(src).toContain('return peer.startsWith("-")');
    expect(src).not.toContain("/chat|channel|megagroup/i");
    expect(src).toContain("勿用 /chat/ 匹配 class");
  });

  it("scans all bubble selectors without early break on wrong root", () => {
    expect(src).toContain("全页并集");
    expect(src).toContain("document.querySelectorAll(sel).forEach");
  });

  it("avoids same-second soft-dedupe by omitting fake timestamps", () => {
    expect(src).toContain("bubbleTimestamp");
    expect(src).toContain("timestamp: ts || undefined");
    expect(src).toContain("...(sentAt ? { sent_at: sentAt } : {})");
  });

  it("drain forces scanNow and returns scan diagnostics", () => {
    expect(src).toContain("last_scan_bubble_count");
    expect(src).toContain("events: batch");
    expect(src).toContain('typeof state.scanNow === "function"');
  });

  it("hot-upgrades older page injections that are not v5", () => {
    expect(src).toContain('ver !== "tg-archive-v5"');
    expect(src).toContain("window.__hxTgArchiveTrace = null");
  });

  it("resolves peer nickname from DOM and appUsersManager/appChatsManager", () => {
    expect(src).toContain("fromManagers");
    expect(src).toContain("appUsersManager?.getUser");
    expect(src).toContain("appChatsManager?.getChat");
    expect(src).toContain("chat-info-container .peer-title");
  });
});
