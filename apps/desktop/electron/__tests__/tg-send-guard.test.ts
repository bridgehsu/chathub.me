import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(join(__dirname, "../tg-send-guard.ts"), "utf8");

describe("tg-send-guard group creation safety", () => {
  it("scopes send gestures away from New Group / Add Members UI", () => {
    expect(src).toContain("isTgGroupCreationUiOpen");
    expect(src).toContain("isInTgChatSendArea");
    expect(src).toContain("new-group-container");
    expect(src).toContain("if (isTgGroupCreationUiOpen()) return false");
  });

  it("hides outbound translate button instead of bottom-right fallback over ButtonCorner", () => {
    expect(src).toContain("禁止右下角兜底");
    expect(src).toContain("ButtonCorner");
    expect(src).not.toMatch(/btn\.style\.bottom\s*=\s*["']18px["']/);
    expect(src).toContain("tg-send-guard-2.1.5");
  });

  it("wires DLP policy evaluate + event drain with platform telegram", () => {
    expect(src).toContain("evaluateTgOutgoingPolicies");
    expect(src).toContain("drainTgSendGuardEvents");
    expect(src).toContain('platform: "telegram"');
    expect(src).toContain("installTgSendGuardPolicyRules");
    expect(src).toContain("buildTgSendGuardDrainInjection");
  });

  it("does not treat sidebar new-chat ButtonCorner as group-creation (which skipped all send guards)", () => {
    expect(src).toContain("侧栏常驻「新建会话」ButtonCorner 不能当建群态");
    expect(src).not.toMatch(/#column-left button\.btn-circle\.btn-corner/);
    expect(src).toContain("scheduleTgSafeSend");
    expect(src).toContain("requestTgNativeReplaceAndSend");
    expect(src).toContain("replaceMatchedKeywordsWithMask");
  });

  it("flushes L3 alerts to main immediately via bridge", () => {
    expect(src).toContain("notifyTgSendGuardEventsPending");
    expect(src).toContain("DLP_LEVEL_3_ALERT_ONLY");
    expect(src).toContain("三级规则已报警");
    expect(src).toContain("recordTgLevel3Alert");
    expect(src).toContain("compositionend");
    expect(src).toContain("dedup: false");
  });

  it("drains events via thin store read (no full reinjection)", () => {
    expect(src).toContain("直接读页面 store");
    expect(src).toContain("window.__hxTgSendGuard");
    const start = src.indexOf("export function buildTgSendGuardDrainInjection");
    const end = src.indexOf("export function buildTgSendGuardPolicyInstallInjection");
    const drainFn = src.slice(start, end > start ? end : start + 500);
    expect(drainFn).toContain("s.events.slice()");
    expect(drainFn).not.toContain("buildTgSendGuardDefs()");
  });

  it("Windows IME: Enter send uses isOutboundSendEnterKey (code=Enter, skip composing/229)", () => {
    expect(src).toContain("isOutboundSendEnterKey");
    expect(src).toContain('ke.key === "Enter" || ke.code === "Enter"');
    expect(src).toContain("ke.isComposing || ke.keyCode === 229");
    expect(src).toContain("var isOutboundSendEnterKey=");
    expect(src).toContain("\\u3400-\\u9fff");
  });
});
