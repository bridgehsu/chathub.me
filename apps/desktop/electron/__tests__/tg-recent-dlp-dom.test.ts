import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findTgMessageBubbles } from "../tg-adapter.js";
import {
  installTgRecentDlp,
  uninstallTgRecentDlp,
  readTgRecentMessages,
  scanTgRecentWindow,
  getTgRecentDlpStatus,
  unlockTgRecentDlp,
  buildTgRecentDlpEnableInjection,
  checkAndApplyTgRecentWindowAtSend,
  setTgExcludedMessageIds,
  mergeTgExcludedMessageIds
} from "../tg-recent-dlp.js";

function lockViaSend(compose = "ok") {
  return checkAndApplyTgRecentWindowAtSend(compose);
}

const L1_RECENT_POLICIES = [{ id: "tg_recent_l1", level: "LEVEL_1_LOCK_CHAT", threshold: 9 }];

function resetStore(): void {
  (window as unknown as { __hxTgRecentDlp?: unknown }).__hxTgRecentDlp = undefined;
}

function buildTgFixtureWithoutDataMid(messages: string[]): void {
  const rows = messages
    .map(
      (t) => `
        <div class="bubble is-out">
          <div class="bubble-content">
            <div class="message">
              <div class="text-content">${t}</div>
              <span class="time">15:45</span>
            </div>
          </div>
        </div>`
    )
    .join("");
  document.body.innerHTML = `
    <div id="column-center">
      <div class="bubbles">
        <div class="bubbles-inner">${rows}</div>
      </div>
      <div class="chat-input">
        <div id="editable-message-text" contenteditable="true"></div>
        <button class="btn-send">send</button>
      </div>
    </div>`;
}

function buildTgFixtureWithDataMid(messages: string[]): void {
  const rows = messages
    .map(
      (t, i) => `
        <div class="bubble is-out" data-mid="${1000 + i}">
          <div class="bubble-content">
            <div class="message">
              <div class="text-content">${t}</div>
              <span class="time">15:45</span>
            </div>
          </div>
        </div>`
    )
    .join("");
  document.body.innerHTML = `
    <div id="column-center">
      <div class="bubbles">
        <div class="bubbles-inner">${rows}</div>
      </div>
      <div class="chat-input">
        <div id="editable-message-text" contenteditable="true"></div>
        <button class="btn-send">send</button>
      </div>
    </div>`;
}

beforeEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

afterEach(() => {
  uninstallTgRecentDlp();
  resetStore();
  document.body.innerHTML = "";
});

describe("tg-recent-dlp DOM fallback", () => {
  it("reads recent bubbles even when data-mid is absent", () => {
    buildTgFixtureWithoutDataMid(["hello", "my number is 1234567890", "thanks"]);
    const msgs = readTgRecentMessages();
    expect(msgs).toContain("my number is 1234567890");
    expect(msgs).not.toContain("15:45");
  });

  it("locks Telegram chat at send for recent numeric risk without data-mid", () => {
    buildTgFixtureWithoutDataMid(["hello", "my number is 1234567890", "thanks"]);
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    const scan = scanTgRecentWindow();
    expect(scan.risk_detected).toBe(true);
    expect(scan.suppress_reason).toBe("send_time_only");
    expect(getTgRecentDlpStatus().locked).toBe(false);
    expect(lockViaSend("ok").hit).toBe(true);
    expect(getTgRecentDlpStatus().locked).toBe(true);
  });

  it("preserves recent policies when reinstall omits recentPolicies", () => {
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    installTgRecentDlp({ ctx: { user_id: "u1" } });
    expect(getTgRecentDlpStatus().recent_policy_count).toBe(1);
  });

  it("finds bubbles when bubbles-inner is empty but data-mid nodes exist elsewhere", () => {
    document.body.innerHTML = `
      <div id="column-center">
        <div class="bubbles"><div class="bubbles-inner"></div></div>
        <div class="bubbles-group">
          <div class="bubble is-out" data-mid="101"><div class="bubble-content"><div class="message"><div class="text-content">123</div></div></div></div>
          <div class="bubble is-out" data-mid="102"><div class="bubble-content"><div class="message"><div class="text-content">1234</div></div></div></div>
          <div class="bubble is-out" data-mid="103"><div class="bubble-content"><div class="message"><div class="text-content">1</div></div></div></div>
        </div>
      </div>`;
    expect(findTgMessageBubbles(document).length).toBe(3);
    const msgs = readTgRecentMessages();
    expect(msgs).toEqual(["123", "1234", "1"]);
  });

  it("reports matched policy metadata when lock threshold is met at send", () => {
    buildTgFixtureWithoutDataMid(["123", "1234", "123", "1"]);
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    expect(getTgRecentDlpStatus().locked).toBe(false);
    expect(lockViaSend("ok").hit).toBe(true);
    expect(getTgRecentDlpStatus().locked).toBe(true);
    const scan = scanTgRecentWindow();
    expect(scan.matched_policy_ids).toEqual(["tg_recent_l1"]);
    expect(scan.matched_policy_levels).toEqual(["LEVEL_1_LOCK_CHAT"]);
    expect(scan.policy_action).toBe("lock_chat");
    expect(scan.suppress_reason).toBe("send_time_only");
  });

  it("re-locks after admin unlock when a new digit sequence reaches threshold at send", () => {
    buildTgFixtureWithoutDataMid(["123", "1234", "123", "1"]);
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    lockViaSend("ok");
    expect(getTgRecentDlpStatus().locked).toBe(true);
    unlockTgRecentDlp({ role: "Admin" });
    expect(getTgRecentDlpStatus().locked).toBe(false);

    const inner = document.querySelector("#column-center .bubbles-inner");
    inner?.insertAdjacentHTML(
      "beforeend",
      [
        `<div class="bubble is-out" data-mid="991"><div class="bubble-content"><div class="message"><div class="text-content">987</div></div></div></div>`,
        `<div class="bubble is-out" data-mid="992"><div class="bubble-content"><div class="message"><div class="text-content">6543</div></div></div></div>`,
        `<div class="bubble is-out" data-mid="993"><div class="bubble-content"><div class="message"><div class="text-content">21</div></div></div></div>`
      ].join("")
    );
    expect(checkAndApplyTgRecentWindowAtSend("0").hit).toBe(true);
    expect(getTgRecentDlpStatus().locked).toBe(true);
  });

  it("does not lock on incoming Telegram digit messages", () => {
    document.body.innerHTML = `
      <div id="column-center">
        <div class="bubbles">
          <div class="bubbles-inner">
            <div class="bubble"><div class="bubble-content"><div class="message"><div class="text-content">1234567890</div></div></div></div>
            <div class="bubble"><div class="bubble-content"><div class="message"><div class="text-content">9876543210</div></div></div></div>
          </div>
        </div>
      </div>`;
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    const scan = scanTgRecentWindow();
    expect(readTgRecentMessages()).toEqual([]);
    expect(scan.risk_detected).toBe(false);
    expect(getTgRecentDlpStatus().locked).toBe(false);
  });

  it("ignores outgoing file/document bubbles (filename digits do not count toward recent-10)", () => {
    document.body.innerHTML = `
      <div id="column-center">
        <div class="bubbles">
          <div class="bubbles-inner">
            <div class="bubble is-out" data-mid="9001">
              <div class="bubble-content">
                <div class="message">
                  <div class="document-message">
                    <div class="document-name">13408025934.txt</div>
                    <div class="document-size">3 B</div>
                  </div>
                  <span class="time">15:45</span>
                </div>
              </div>
            </div>
            <div class="bubble is-out" data-mid="9002">
              <div class="bubble-content"><div class="message"><div class="text-content">hi</div><span class="time">15:46</span></div></div>
            </div>
          </div>
        </div>
        <div class="chat-input">
          <div id="editable-message-text" contenteditable="true">123</div>
          <button class="btn-send">send</button>
        </div>
      </div>`;
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    expect(readTgRecentMessages()).toEqual(["hi"]);
    const atSend = lockViaSend("123");
    expect(atSend.hit).toBe(false);
    expect(getTgRecentDlpStatus().locked).toBe(false);
  });

  it("locks from outgoing bubbles and ignores incoming digits", () => {
    document.body.innerHTML = `
      <div id="column-center">
        <div class="bubbles">
          <div class="bubbles-inner">
            <div class="bubble"><div class="bubble-content"><div class="message"><div class="text-content">1234567890</div></div></div></div>
            <div class="bubble is-out"><div class="bubble-content"><div class="message"><div class="text-content">123</div></div></div></div>
            <div class="bubble is-out"><div class="bubble-content"><div class="message"><div class="text-content">1234</div></div></div></div>
            <div class="bubble is-out"><div class="bubble-content"><div class="message"><div class="text-content">123</div></div></div></div>
            <div class="bubble is-out"><div class="bubble-content"><div class="message"><div class="text-content">1</div></div></div></div>
          </div>
        </div>
      </div>`;
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    expect(readTgRecentMessages()).toEqual(["123", "1234", "123", "1"]);
    expect(getTgRecentDlpStatus().locked).toBe(false);
    expect(lockViaSend("ok").hit).toBe(true);
    expect(getTgRecentDlpStatus().locked).toBe(true);
  });

  it("does not lock when takeover overlay contains long digit timestamps", () => {
    buildTgFixtureWithoutDataMid(["123", "1234", "123", "1"]);
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="hx-tg-takeover-mask-overlay" data-hx-ui="1">
        <p>开始时间：2026/08/19 11:20:45</p>
      </div>`
    );
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    const scan = scanTgRecentWindow();
    expect(getTgRecentDlpStatus().locked).toBe(false);
    expect(scan.suppress_reason).toBe("takeover_mask_active");
    expect(lockViaSend("ok").hit).toBe(false);
    expect(getTgRecentDlpStatus().locked).toBe(false);
  });

  it("unlock excludes only digit-bearing data-mid bubbles", () => {
    buildTgFixtureWithDataMid(["hello", "world", "123", "1234", "123", "1"]);
    installTgRecentDlp({
      recentPolicies: L1_RECENT_POLICIES,
      ctx: { account_env_id: "env_tg_ex", conversation_fingerprint_hash: "conv_tg_ex" }
    });
    expect(lockViaSend("ok").hit).toBe(true);
    const r = unlockTgRecentDlp({ role: "Admin" }) as Record<string, unknown>;
    expect(r.unlocked).toBe(true);
    expect(r.excluded_message_ids).toEqual(["1002", "1003", "1004", "1005"]);
    expect(readTgRecentMessages()).toEqual(["hello", "world"]);
    expect(checkAndApplyTgRecentWindowAtSend("ok").hit).toBe(false);
    expect(getTgRecentDlpStatus().locked).toBe(false);
  });

  it("excluded id set caps at 50 and drops oldest (LRU)", () => {
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    let kept: string[] = [];
    for (let i = 0; i < 55; i++) {
      kept = mergeTgExcludedMessageIds([`mid_${i}`]);
    }
    expect(kept).toHaveLength(50);
    expect(kept[0]).toBe("mid_5");
    expect(kept[49]).toBe("mid_54");
  });

  it("draft alone at/above threshold re-locks after unlock", () => {
    buildTgFixtureWithDataMid(["1234567890"]);
    installTgRecentDlp({
      recentPolicies: L1_RECENT_POLICIES,
      ctx: { account_env_id: "env_tg_ex2", conversation_fingerprint_hash: "conv_tg_ex2" }
    });
    expect(lockViaSend("ok").hit).toBe(true);
    unlockTgRecentDlp({ role: "Admin" });
    expect(getTgRecentDlpStatus().locked).toBe(false);
    expect(checkAndApplyTgRecentWindowAtSend("9876543210").hit).toBe(true);
    expect(getTgRecentDlpStatus().locked).toBe(true);
  });

  it("setTgExcludedMessageIds restores server-synced exemptions", () => {
    buildTgFixtureWithDataMid(["1234567890", "hello"]);
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    setTgExcludedMessageIds(["1000"]);
    expect(readTgRecentMessages()).toEqual(["hello"]);
    expect(checkAndApplyTgRecentWindowAtSend("ok").hit).toBe(false);
  });

  it("injects getTgBubbleStats into the page IIFE", () => {
    const code = buildTgRecentDlpEnableInjection();
    expect(code).toContain("var getTgBubbleStats=");
    expect(code).toContain("var isTgOutgoingBubble=");
    expect(code).toContain("var listTgOutgoingBubbles=");
    expect(code).toContain("var isAcknowledgedRisk=");
    expect(code).toContain("var isTgTakeoverTargetMaskActive=");
    expect(code).toContain("var checkAndApplyTgRecentWindowAtSend=");
    expect(code).toContain("var bindTgRecentDlpSendHook=");
    expect(code).toContain("var snapshotTgRecentOutgoingMessageIds=");
    expect(code).toContain("var mergeTgExcludedMessageIds=");
    expect(code).toContain("var setTgExcludedMessageIds=");
  });
});
