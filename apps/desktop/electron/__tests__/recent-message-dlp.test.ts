import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { detectNumericRisk, aggregateRecentRisk, stripRecentDlpTimeNoise } from "../numeric-sequence-detector.js";
import {
  installRecentDlp,
  uninstallRecentDlp,
  scanRecentWindow,
  unlockChat,
  drainRecentDlpEvents,
  getRecentDlpStatus,
  getRecentDlpDiagnostics,
  buildRecentDlpEnableInjection,
  checkAndApplyRecentWindowAtSend,
  buildRecentDlpCheckAtSendInjection,
  readRecentMessages,
  setExcludedMessageIds,
  mergeExcludedMessageIds,
  normalizeWaExclusionMessageId
} from "../recent-message-dlp.js";

const L1_RECENT_POLICIES = [{ id: "test_l1_recent", level: "LEVEL_1_LOCK_CHAT", threshold: 9 }];
const L3_RECENT_POLICIES = [{ id: "test_l3_recent", level: "LEVEL_3_ALERT_ONLY", threshold: 9 }];

function installWithL1Policies(opts?: Parameters<typeof installRecentDlp>[0]) {
  return installRecentDlp({ ...opts, recentPolicies: L1_RECENT_POLICIES });
}

/** 发送时触发：历史已达阈值时再发任意内容也会命中；或用 tipping compose 凑满阈值。 */
function lockViaSend(compose = "ok") {
  return checkAndApplyRecentWindowAtSend(compose);
}

function resetStore(): void {
  (window as unknown as { __hxRecentDlp?: unknown }).__hxRecentDlp = undefined;
}

function buildChatFixture(messages: string[]): { compose: HTMLElement; sendBtn: HTMLElement } {
  const rows = messages
    .map((t) => `<div data-testid="msg-container" class="message-out"><span class="copyable-text">${t}</span></div>`)
    .join("");
  document.body.innerHTML = `
    <div id="main">
      <div data-testid="conversation-panel-messages">${rows}</div>
      <footer>
        <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
        <button data-testid="send" aria-label="Send">send</button>
      </footer>
    </div>`;
  return {
    compose: document.querySelector('[data-testid="conversation-compose-box-input"]') as HTMLElement,
    sendBtn: document.querySelector('[data-testid="send"]') as HTMLElement
  };
}

/** 带 WA data-id 的出站气泡（解锁豁免依赖平台 message id）。 */
function buildChatFixtureWithIds(messages: string[]): { compose: HTMLElement; sendBtn: HTMLElement } {
  const rows = messages
    .map(
      (t, i) =>
        `<div data-testid="msg-container" class="message-out" data-id="true_chat@c.us_EX${i}"><span class="copyable-text">${t}</span></div>`
    )
    .join("");
  document.body.innerHTML = `
    <div id="main">
      <div data-testid="conversation-panel-messages">${rows}</div>
      <footer>
        <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
        <button data-testid="send" aria-label="Send">send</button>
      </footer>
    </div>`;
  return {
    compose: document.querySelector('[data-testid="conversation-compose-box-input"]') as HTMLElement,
    sendBtn: document.querySelector('[data-testid="send"]') as HTMLElement
  };
}

beforeEach(() => {
  resetStore();
  document.body.innerHTML = "";
});
afterEach(() => {
  uninstallRecentDlp();
  resetStore();
  document.body.innerHTML = "";
});

describe("M3.10.1 detectNumericRisk", () => {
  it("10 continuous arabic digits → risk (PHONE_LIKE)", () => {
    const d = detectNumericRisk("call me 1234567890 ok");
    expect(d.risk_detected).toBe(true);
    expect(d.risk_types).toContain("PHONE_LIKE_SEQUENCE");
  });
  it("+60 12 345 6789 (formatted) → risk", () => {
    const d = detectNumericRisk("+60 12 345 6789");
    expect(d.risk_detected).toBe(true);
    expect(d.arabic_digit_count).toBeGreaterThanOrEqual(9);
  });
  it("9 english number words → risk (DIGIT_WORD)", () => {
    const d = detectNumericRisk("one two three four five six seven eight nine");
    expect(d.risk_detected).toBe(true);
    expect(d.risk_types).toContain("DIGIT_WORD_SEQUENCE");
    expect(d.english_digit_word_count).toBe(9);
  });
  it("mixed 1 two 3 four 5 six 7 eight 9 → risk (MIXED), 9 units", () => {
    const d = detectNumericRisk("1 two 3 four 5 six 7 eight 9");
    expect(d.digit_unit_count).toBe(9);
    expect(d.risk_detected).toBe(true);
    expect(d.risk_types).toContain("MIXED_DIGIT_SEQUENCE");
  });
  it("8 units → NOT risk", () => {
    const d = detectNumericRisk("one two three four five six seven eight");
    expect(d.digit_unit_count).toBe(8);
    expect(d.risk_detected).toBe(false);
  });
  it("8 arabic digits → NOT risk", () => {
    expect(detectNumericRisk("12345678").risk_detected).toBe(false);
  });
  it("plain text → NOT risk", () => {
    expect(detectNumericRisk("see you tomorrow near the cafe").risk_detected).toBe(false);
  });
  it("strips clock times and call durations before counting digits", () => {
    expect(stripRecentDlpTimeNoise("中午12:00")).toBe("");
    expect(stripRecentDlpTimeNoise("下午4:22")).toBe("");
    expect(stripRecentDlpTimeNoise("34秒")).toBe("");
    expect(detectNumericRisk("tail-outic-play-arrow-filled0:051×default-contact-refreshedptt-status").digit_unit_count).toBe(0);
    expect(detectNumericRisk("中午12:00").digit_unit_count).toBe(0);
  });
  it("still counts digits disguised as English 'N minutes' (split-number evasion)", () => {
    expect(detectNumericRisk("Wait for me 3 minutes").digit_unit_count).toBe(1);
    expect(detectNumericRisk("Wait for me 13 minutes").digit_unit_count).toBe(2);
    expect(detectNumericRisk("Wait for me 5298 minutes").digit_unit_count).toBe(4);
    const agg = aggregateRecentRisk([
      "Wait for me 3 minutes",
      "Wait for me 13 minutes",
      "Wait for me 43 minutes",
      "Wait for me 481 minutes",
      "Wait for me 5298 minutes"
    ]);
    expect(agg.digit_unit_count).toBe(12);
    expect(agg.risk_detected).toBe(true);
    expect(agg.reason_code).toBe("split_across_recent_10");
  });
  it("still strips short Chinese duration noise but keeps long digit+分钟", () => {
    expect(detectNumericRisk("语音 3分钟").digit_unit_count).toBe(0);
    expect(detectNumericRisk("请等 5298分钟").digit_unit_count).toBe(4);
  });
  it("does NOT match number words inside other words (money/someone)", () => {
    const d = detectNumericRisk("money for someone tonight please");
    expect(d.english_digit_word_count).toBe(0);
  });
  it("result carries NO plaintext / digits; hash is non-reversible", () => {
    const d = detectNumericRisk("phone 1234567890 now");
    const json = JSON.stringify(d);
    expect(json).not.toContain("1234567890");
    expect(d.hash).not.toContain("1234567890");
  });
});

describe("M3.10.2 aggregateRecentRisk (recent-10 window)", () => {
  it("split across 3 messages (3+3+3 words) → SPLIT trigger", () => {
    const agg = aggregateRecentRisk(["one two three", "four five six", "seven eight nine"]);
    expect(agg.risk_detected).toBe(true);
    expect(agg.risk_types).toContain("SPLIT_NUMERIC_SEQUENCE_LAST_10");
    expect(agg.digit_unit_count).toBe(9);
  });
  it("single message with 10 digits → single-message trigger (not split)", () => {
    const agg = aggregateRecentRisk(["hi", "code 1234567890", "ok"]);
    expect(agg.risk_detected).toBe(true);
    expect(agg.reason_code).toBe("single_message_numeric");
  });
  it("aggregate 8 units across messages → NOT risk", () => {
    const agg = aggregateRecentRisk(["one two", "three four", "five six", "seven eight"]);
    expect(agg.digit_unit_count).toBe(8);
    expect(agg.risk_detected).toBe(false);
  });
  it("configurable threshold: 8 units triggers when threshold is 8", () => {
    const msgs = ["one two", "three four", "five six", "seven eight"];
    expect(aggregateRecentRisk(msgs).risk_detected).toBe(false);
    const agg = aggregateRecentRisk(msgs, { threshold: 8, windowSize: 10 });
    expect(agg.risk_detected).toBe(true);
    expect(agg.digit_unit_count).toBe(8);
  });
  it("only scans the recent window (older risky messages dropped)", () => {
    const msgs = ["1234567890"]; // 1 risky
    for (let i = 0; i < 12; i++) msgs.push("hello there"); // pushed out of last-10
    const agg = aggregateRecentRisk(msgs);
    expect(agg.risk_detected).toBe(false);
  });
  it("aggregate result has no plaintext", () => {
    const agg = aggregateRecentRisk(["pay 1234567890"]);
    expect(JSON.stringify(agg)).not.toContain("1234567890");
  });
});

describe("M3.10.3/4 chat lock + interaction guards", () => {
  it("does NOT auto-lock on install; locks at send when history + compose tip threshold", () => {
    buildChatFixture(["hi", "my number is 1234567890", "thanks"]);
    const status = installWithL1Policies() as Record<string, unknown>;
    expect(status.locked).toBe(false);
    const r = lockViaSend("ok");
    expect(r.hit).toBe(true);
    expect(r.blocked).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(true);
    expect(getRecentDlpStatus().lock_count).toBe(1);
    expect(document.querySelector("[data-hx-lock-ui]")).toBeTruthy();
  });

  it("8 prior digit units + 1 in compose → lock and block at send", () => {
    buildChatFixture(["1", "1", "1", "1", "1", "1", "1", "1"]);
    installWithL1Policies();
    expect(getRecentDlpStatus().locked).toBe(false);
    const miss = checkAndApplyRecentWindowAtSend("hi");
    expect(miss.hit).toBe(false);
    expect(miss.blocked).toBe(false);
    const hit = checkAndApplyRecentWindowAtSend("2");
    expect(hit.hit).toBe(true);
    expect(hit.blocked).toBe(true);
    expect(hit.digit_unit_count).toBe(9);
    expect(getRecentDlpStatus().locked).toBe(true);
  });

  it("does NOT lock a clean conversation even at send", () => {
    buildChatFixture(["hello", "how are you", "see you soon"]);
    installWithL1Policies();
    const r = lockViaSend("ok");
    expect(r.hit).toBe(false);
    expect(getRecentDlpStatus().locked).toBe(false);
  });

  it("blocks input / Enter / paste in the footer when locked", () => {
    const fx = buildChatFixture(["seed 1234567890"]);
    installWithL1Policies();
    lockViaSend("ok");
    const enter = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
    fx.compose.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    fx.compose.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    expect(getRecentDlpStatus().blocked_input_count).toBeGreaterThanOrEqual(1);
    expect(getRecentDlpStatus().blocked_paste_count).toBeGreaterThanOrEqual(1);
  });

  it("blocks the send button click when locked", () => {
    const fx = buildChatFixture(["seed 1234567890"]);
    installWithL1Policies();
    lockViaSend("ok");
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    fx.sendBtn.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(getRecentDlpStatus().blocked_click_count).toBeGreaterThanOrEqual(1);
  });

  it("blocks copy when locked", () => {
    buildChatFixture(["seed 1234567890"]);
    installWithL1Policies();
    lockViaSend("ok");
    const copy = new Event("copy", { bubbles: true, cancelable: true });
    document.querySelector('[data-testid="msg-container"]')!.dispatchEvent(copy);
    expect(copy.defaultPrevented).toBe(true);
    expect(getRecentDlpStatus().blocked_copy_count).toBeGreaterThanOrEqual(1);
  });
});

describe("M3.10.5/6 audit metadata + dedup", () => {
  it("alert trigger_text includes prior messages and blocked compose", () => {
    buildChatFixture(["aaa", "my number 1234567890", "bbb"]);
    installWithL1Policies();
    lockViaSend("blocked-draft-x");
    const events = drainRecentDlpEvents();
    expect(events.length).toBeGreaterThanOrEqual(1);
    const ev = events[0];
    expect(ev.locked).toBe(true);
    expect(ev.trigger_text).toContain("[已发送");
    expect(ev.trigger_text).toContain("1234567890");
    expect(ev.trigger_text).toContain("[阻止发送] blocked-draft-x");
    expect(ev.no_chat_text_logged).toBe(false);
    expect(ev.no_sensitive_value_logged).toBe(true);
    expect(ev.risk_types.length).toBeGreaterThanOrEqual(1);
  });

  it("lock event carries pending_exclusion_message_ids for digit outgoing bubbles", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" class="message-out" data-id="true_chat@c.us_A1"><span class="copyable-text">111</span></div>
          <div data-testid="msg-container" class="message-out" data-id="true_chat@c.us_A2"><span class="copyable-text">222</span></div>
          <div data-testid="msg-container" class="message-out" data-id="true_chat@c.us_A3"><span class="copyable-text">333</span></div>
        </div>
        <footer>
          <div contenteditable="true" data-testid="conversation-compose-box-input"></div>
          <button data-testid="compose-btn-send"></button>
        </footer>
      </div>`;
    installWithL1Policies({ ctx: { account_env_id: "env_test" } });
    lockViaSend("ok");
    const events = drainRecentDlpEvents();
    expect(events.length).toBeGreaterThanOrEqual(1);
    const pending = events[0].pending_exclusion_message_ids || [];
    expect(pending.length).toBeGreaterThanOrEqual(3);
    expect(pending).toEqual(expect.arrayContaining(["A1", "A2", "A3"]));
  });

  it("does NOT re-alert on the same risk window (dedup) when send retried", () => {
    buildChatFixture(["my number 1234567890"]);
    installWithL1Policies();
    lockViaSend("ok");
    expect(getRecentDlpStatus().alert_count).toBe(1);
    lockViaSend("ok");
    const st = getRecentDlpStatus();
    expect(st.alert_count).toBe(1);
    expect(st.dedup_skipped_count).toBeGreaterThanOrEqual(1);
  });

  it("DOM scan alone does not lock or alert (send_time_only)", () => {
    buildChatFixture(["my number 1234567890"]);
    installWithL1Policies();
    const scan = scanRecentWindow();
    expect(scan.suppress_reason).toBe("send_time_only");
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(getRecentDlpStatus().alert_count).toBe(0);
  });
});

describe("M3.10.6 unlock policy", () => {
  it("Agent cannot unlock", () => {
    buildChatFixture(["seed 1234567890"]);
    installWithL1Policies();
    lockViaSend("ok");
    const r = unlockChat({ role: "Agent" }) as Record<string, unknown>;
    expect(r.unlocked).toBe(false);
    expect(r.reason_code).toBe("role_not_allowed");
    expect(getRecentDlpStatus().locked).toBe(true);
  });

  it("Admin unlock acknowledges the risk + stays unlocked even though the risky message remains (no re-lock loop)", () => {
    buildChatFixture(["seed 1234567890"]);
    installWithL1Policies();
    lockViaSend("ok");
    expect(getRecentDlpStatus().locked).toBe(true);
    const r = unlockChat({ role: "Admin" }) as Record<string, unknown>;
    expect(r.unlocked).toBe(true);
    expect(r.acknowledged_risk).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(false);
    // observer rescans the SAME (still-present) risky message → must NOT re-lock (the bug being fixed)
    scanRecentWindow();
    scanRecentWindow();
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(document.querySelector("[data-hx-lock-ui]")).toBeFalsy();
  });

  it("Admin unlock remains stable after a clean outgoing message and dynamic header text change", () => {
    document.body.innerHTML = `
      <div id="main">
        <header><span dir="auto">Test Chat online</span></header>
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" class="message-out"><span class="copyable-text">seed 1234567890</span></div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    lockViaSend("ok");
    expect(getRecentDlpStatus().locked).toBe(true);
    const r = unlockChat({ role: "Admin" }) as Record<string, unknown>;
    expect(r.unlocked).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(false);

    document.querySelector("#main header")!.textContent = "Test Chat typing...";
    document.querySelector('[data-testid="conversation-panel-messages"]')!.insertAdjacentHTML(
      "beforeend",
      '<div data-testid="msg-container" class="message-out"><span class="copyable-text">hello clean follow up</span></div>'
    );
    scanRecentWindow();
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(document.querySelector("[data-hx-lock-ui]")).toBeFalsy();
  });

  it("Admin unlock remains stable when clean messages slide the recent window without adding new risky messages", () => {
    buildChatFixture([
      "one two three four",
      "clean a",
      "clean b",
      "clean c",
      "clean d",
      "five six seven eight nine",
      "clean e",
      "clean f",
      "clean g",
      "1 two 3 four 5"
    ]);
    installWithL1Policies();
    lockViaSend("ok");
    expect(getRecentDlpStatus().locked).toBe(true);
    const beforeUnlock = getRecentDlpDiagnostics();
    expect((beforeUnlock.last_scan as { digit_unit_count: number }).digit_unit_count).toBeGreaterThanOrEqual(9);
    unlockChat({ role: "Admin" });
    expect(getRecentDlpStatus().locked).toBe(false);
    // 解锁后含数字气泡已豁免，窗口内有效数字单元归零；纯文字滑动不得重锁。
    expect(readRecentMessages().every((m) => detectNumericRisk(m).digit_unit_count === 0)).toBe(true);

    document.querySelector('[data-testid="conversation-panel-messages"]')!.insertAdjacentHTML(
      "beforeend",
      '<div data-testid="msg-container" class="message-out"><span class="copyable-text">plain follow up</span></div>'
    );
    scanRecentWindow();
    const afterClean = getRecentDlpDiagnostics();
    expect((afterClean.last_scan as { digit_unit_count: number }).digit_unit_count).toBe(0);
    expect(getRecentDlpStatus().locked).toBe(false);
  });

  it("a NEW / different risk after an unlock still re-locks at send", () => {
    buildChatFixture(["seed 1234567890"]);
    installWithL1Policies();
    lockViaSend("ok");
    unlockChat({ role: "Admin" });
    expect(getRecentDlpStatus().locked).toBe(false);
    document.querySelector('[data-testid="conversation-panel-messages"]')!.insertAdjacentHTML(
      "beforeend",
      '<div data-testid="msg-container" class="message-out"><span class="selectable-text"><span>another 98765432109 here</span></span></div>'
    );
    const r = lockViaSend("next");
    expect(r.hit).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(true);
  });

  it("re-locks after admin unlock when a new digit sequence reaches threshold at send", () => {
    buildChatFixture(["123", "1234", "123", "1"]);
    installWithL1Policies();
    lockViaSend("ok");
    expect(getRecentDlpStatus().locked).toBe(true);
    unlockChat({ role: "Admin" });
    expect(getRecentDlpStatus().locked).toBe(false);
    // 旧数字气泡已豁免；需新的数字序列（或草稿≥阈值）才重锁。
    document.querySelector('[data-testid="conversation-panel-messages"]')!.insertAdjacentHTML(
      "beforeend",
      [
        '<div data-testid="msg-container" class="message-out"><span class="selectable-text"><span>987</span></span></div>',
        '<div data-testid="msg-container" class="message-out"><span class="selectable-text"><span>6543</span></span></div>',
        '<div data-testid="msg-container" class="message-out"><span class="selectable-text"><span>21</span></span></div>'
      ].join("")
    );
    const r = checkAndApplyRecentWindowAtSend("0");
    expect(r.hit).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(true);
  });

  it("unlock requests/results are recorded as audit events (no plaintext)", () => {
    buildChatFixture(["seed 1234567890"]);
    installWithL1Policies();
    lockViaSend("ok");
    drainRecentDlpEvents();
    unlockChat({ role: "Admin" });
    const events = drainRecentDlpEvents();
    expect(events.some((e) => e.action_type === "RECENT_MESSAGE_DLP_UNLOCK_REQUESTED")).toBe(true);
    expect(JSON.stringify(events)).not.toContain("1234567890");
  });
});

describe("M3.10 message-id exclusions after Admin unlock", () => {
  it("normalizeWaExclusionMessageId strips WA MsgKey prefix", () => {
    expect(normalizeWaExclusionMessageId("true_120363@g.us_3EB0C11795AB3048BEFB27")).toBe(
      "3EB0C11795AB3048BEFB27"
    );
    expect(normalizeWaExclusionMessageId("false_chat@c.us_IN1")).toBe("IN1");
    expect(normalizeWaExclusionMessageId("3EB0SHORT")).toBe("3EB0SHORT");
    expect(normalizeWaExclusionMessageId("hxfp:abc")).toBe("hxfp:abc");
  });

  it("unlock snapshots only digit-bearing data-id bubbles (plain text stays in window)", () => {
    buildChatFixtureWithIds(["hello", "world", "123", "1234", "123", "1"]);
    installWithL1Policies({ ctx: { account_env_id: "env_wa_ex", conversation_fingerprint_hash: "conv_wa_ex" } });
    expect(lockViaSend("ok").hit).toBe(true);
    const r = unlockChat({ role: "Admin" }) as Record<string, unknown>;
    expect(r.unlocked).toBe(true);
    // 归一化为短 msgid，避免 true_/false_ MsgKey 与后端短 id 对不上
    expect(r.excluded_message_ids).toEqual(["EX2", "EX3", "EX4", "EX5"]);
    expect(readRecentMessages()).toEqual(["hello", "world"]);
    expect(checkAndApplyRecentWindowAtSend("ok").hit).toBe(false);
    expect(getRecentDlpStatus().locked).toBe(false);
  });

  it("excluded id set caps at 50 and drops oldest (LRU)", () => {
    installWithL1Policies();
    let kept: string[] = [];
    for (let i = 0; i < 55; i++) {
      kept = mergeExcludedMessageIds([`id_${i}`]);
    }
    expect(kept).toHaveLength(50);
    expect(kept[0]).toBe("id_5");
    expect(kept[49]).toBe("id_54");
    expect(getRecentDlpStatus().excluded_message_id_count).toBe(50);
  });

  it("draft alone at/above threshold re-locks after unlock (draft never exempted)", () => {
    buildChatFixtureWithIds(["1234567890"]);
    installWithL1Policies({ ctx: { account_env_id: "env_wa_ex2", conversation_fingerprint_hash: "conv_wa_ex2" } });
    expect(lockViaSend("ok").hit).toBe(true);
    unlockChat({ role: "Admin" });
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(readRecentMessages()).toEqual([]);
    const again = checkAndApplyRecentWindowAtSend("9876543210");
    expect(again.hit).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(true);
  });

  it("setExcludedMessageIds restores server-synced exemptions", () => {
    buildChatFixtureWithIds(["1234567890", "hello"]);
    installWithL1Policies();
    setExcludedMessageIds(["true_chat@c.us_EX0"]);
    expect(readRecentMessages()).toEqual(["hello"]);
    expect(checkAndApplyRecentWindowAtSend("ok").hit).toBe(false);
  });

  it("short backend exclusion ids match full MsgKey in DOM (re-login path)", () => {
    // 复现：阈值 9 → 三条 123 上锁 → 解锁存短 id → 重登注入短 id → 再发 123 不应锁
    buildChatFixtureWithIds(["123", "123", "123"]);
    installWithL1Policies({
      ctx: { account_env_id: "env_short_id", conversation_fingerprint_hash: "conv_short_id" }
    });
    expect(lockViaSend("ok").hit).toBe(true);
    unlockChat({ role: "Admin" });
    expect(getRecentDlpStatus().locked).toBe(false);
    // 模拟后端 / 本地缓存只存短 msgid（真实 WA 常见）
    setExcludedMessageIds(["EX0", "EX1", "EX2"]);
    expect(readRecentMessages()).toEqual([]);
    const again = checkAndApplyRecentWindowAtSend("123");
    expect(again.hit).toBe(false);
    expect(getRecentDlpStatus().locked).toBe(false);
  });

  it("reads data-id from descendant when msg-container itself has none", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" class="message-out">
            <div data-id="true_chat@c.us_NESTED1"><span class="copyable-text">123</span></div>
          </div>
          <div data-testid="msg-container" class="message-out">
            <div data-id="true_chat@c.us_NESTED2"><span class="copyable-text">1234</span></div>
          </div>
          <div data-testid="msg-container" class="message-out">
            <div data-id="true_chat@c.us_NESTED3"><span class="copyable-text">123</span></div>
          </div>
          <div data-testid="msg-container" class="message-out">
            <div data-id="true_chat@c.us_NESTED4"><span class="copyable-text">1</span></div>
          </div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send">send</button>
        </footer>
      </div>`;
    installWithL1Policies({ ctx: { account_env_id: "env_nested", conversation_fingerprint_hash: "conv_nested" } });
    expect(lockViaSend("ok").hit).toBe(true);
    const r = unlockChat({ role: "Admin" }) as Record<string, unknown>;
    expect(r.unlocked).toBe(true);
    expect(r.excluded_message_ids).toEqual(["NESTED1", "NESTED2", "NESTED3", "NESTED4"]);
    expect(checkAndApplyRecentWindowAtSend("ok").hit).toBe(false);
  });

  it("new identical text after unlock still counts (only unlocked message ids are exempt)", () => {
    buildChatFixtureWithIds(["123", "123", "123"]);
    installWithL1Policies({
      ctx: { account_env_id: "env_id_only", conversation_fingerprint_hash: "conv_id_only" }
    });
    expect(lockViaSend("ok").hit).toBe(true);
    unlockChat({ role: "Admin" });
    expect(readRecentMessages()).toEqual([]);
    // 三条历史已按 message id 豁免；草稿 123 单独不够阈值
    expect(checkAndApplyRecentWindowAtSend("123").hit).toBe(false);
    // 模拟新发出的三条 123（新 data-id），应再次累计触阈
    buildChatFixtureWithIds(["123", "123", "123", "123", "123", "123"]);
    // EX0..EX2 已豁免；EX3..EX5 为新消息
    setExcludedMessageIds(["EX0", "EX1", "EX2"]);
    expect(readRecentMessages()).toEqual(["123", "123", "123"]);
    expect(checkAndApplyRecentWindowAtSend("ok").hit).toBe(true);
  });

  it("falls back to text fingerprint when digit bubble has no platform data-id", () => {
    // 勾号识别出站，但无 data-id（现行 DOM 偶发）
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" class="message-out">
            <span class="copyable-text">123</span><span data-icon="msg-dblcheck"></span>
          </div>
          <div data-testid="msg-container" class="message-out">
            <span class="copyable-text">1234</span><span data-icon="msg-dblcheck"></span>
          </div>
          <div data-testid="msg-container" class="message-out">
            <span class="copyable-text">123</span><span data-icon="msg-dblcheck"></span>
          </div>
          <div data-testid="msg-container" class="message-out">
            <span class="copyable-text">1</span><span data-icon="msg-dblcheck"></span>
          </div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send">send</button>
        </footer>
      </div>`;
    installWithL1Policies({ ctx: { account_env_id: "env_fp", conversation_fingerprint_hash: "conv_fp" } });
    expect(lockViaSend("ok").hit).toBe(true);
    const r = unlockChat({ role: "Admin" }) as Record<string, unknown>;
    expect(r.unlocked).toBe(true);
    const ids = r.excluded_message_ids as string[];
    expect(ids).toHaveLength(3); // 两条相同 "123" 共用同一指纹
    expect(ids.every((id) => id.startsWith("hxfp:"))).toBe(true);
    expect(Number(r.exclusion_digit_without_platform_id)).toBeGreaterThan(0);
    expect(checkAndApplyRecentWindowAtSend("ok").hit).toBe(false);
  });
});

describe("M3.10 reads message body only (timestamps must NOT inflate digit count)", () => {
  // realistic WhatsApp-ish row: body text in .selectable-text + a separate time meta
  function buildRealisticChat(bodies: string[]): void {
    const rows = bodies
      .map(
        (t) =>
          `<div data-testid="msg-container" class="message-out"><div class="copyable-text"><span class="selectable-text"><span>${t}</span></span></div><div data-testid="msg-meta"><span>15:45</span></div></div>`
      )
      .join("");
    document.body.innerHTML = `
      <div id="main">
        <header><span dir="auto" title="Test Chat">Test Chat</span></header>
        <div data-testid="conversation-panel-messages">${rows}</div>
        <footer><div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div><button data-testid="send">send</button></footer>
      </div>`;
  }

  it("10 normal messages each showing a 15:45 timestamp do NOT lock", () => {
    buildRealisticChat(Array.from({ length: 10 }, () => "hello there how are you"));
    installWithL1Policies();
    // whole-row innerText would include "15:45" x10 = 40 digits → would falsely lock; body-only must not
    expect(getRecentDlpStatus().locked).toBe(false);
  });

  it("still locks at send when an actual long number is in the message body", () => {
    buildRealisticChat(["hi", "my number is 1234567890", "thanks"]);
    installWithL1Policies();
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(lockViaSend("ok").hit).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(true);
  });

  it("quoted reply: ignores contact name digits and quoted body; only counts send body", () => {
    // 引用块里名字「100哥 刘」与被引用文案先出现；本人发送正文在后。旧逻辑会先命中名字里的 100。
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" class="message-out" data-id="true_out_quote_1">
            <div data-testid="quoted-message" class="quoted-mention">
              <span class="selectable-text">100哥 刘</span>
              <span class="selectable-text">That's really kind of you 1234567890</span>
            </div>
            <div class="copyable-text">
              <span class="selectable-text"><span>Hahaha</span></span>
            </div>
            <div data-testid="msg-meta"><span>11:14</span></div>
          </div>
          <div data-testid="msg-container" class="message-out" data-id="true_out_plain_1">
            <div class="copyable-text">
              <span class="selectable-text"><span>哈哈哈哈</span></span>
            </div>
          </div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    expect(readRecentMessages()).toEqual(["Hahaha", "哈哈哈哈"]);
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(lockViaSend("ok").hit).toBe(false);
    const diag = getRecentDlpDiagnostics();
    expect((diag.per_message_digit_units as number[]).every((n) => n === 0)).toBe(true);
  });

  it("diagnostics report per-message digit units from body text (timestamp excluded)", () => {
    buildRealisticChat(["hello there", "see you soon"]);
    installWithL1Policies();
    const diag = getRecentDlpDiagnostics();
    expect(diag.recent_messages_read).toBe(2);
    // body has no digits → each message contributes 0 units (timestamp 15:45 excluded)
    expect((diag.per_message_digit_units as number[]).every((n) => n === 0)).toBe(true);
  });

  it("WhatsApp call/system logs with embedded times do NOT lock", () => {
    const msgs = [
      "语音通话",
      "已在其他设备上接听",
      "中午12:00",
      "语音通话",
      "34秒",
      "下午12:30",
      "你已删除这条消息",
      "下午4:22",
      "点开大图后可翻译"
    ];
    buildRealisticChat(msgs);
    installWithL1Policies();
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(aggregateRecentRisk(msgs).risk_detected).toBe(false);
  });

  it("voice note chrome (duration, playback speed, translate button) does NOT lock", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" class="message-out" data-id="true_chat@c.us_T1">
            <span class="copyable-text">123</span>
          </div>
          <div data-testid="msg-container" class="message-out" data-id="true_chat@c.us_V1">
            <div data-testid="audio-player">
              <span data-icon="tail-out"></span>
              <span data-icon="ic-play-arrow-filled"></span>
              <span>0:05</span>
              <span>1×</span>
              <span data-icon="default-contact-refreshed"></span>
              <span data-testid="ptt-status"></span>
            </div>
            <button data-hx-media-translate-button="audio">点击翻译语音</button>
          </div>
          <div data-testid="msg-container" class="message-out" data-id="true_chat@c.us_V2">
            <div data-testid="audio-player"><span>0:03</span><span>1×</span></div>
            <button data-hx-media-translate-button="audio">点击翻译语音</button>
          </div>
          <div data-testid="msg-container" class="message-out" data-id="true_chat@c.us_V3">
            <div data-testid="audio-player"><span>0:01</span><span>1×</span></div>
            <button data-hx-media-translate-button="audio">点击翻译语音</button>
          </div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    const scan = scanRecentWindow();
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(scan.digit_unit_count).toBe(3);
    expect(getRecentDlpDiagnostics().recent_messages_read).toBe(1);
  });
});

describe("M3.10 diagnostics", () => {
  it("reports message rows found + last scan (no plaintext)", () => {
    buildChatFixture(["hi", "1234567890", "bye"]);
    installWithL1Policies();
    const diag = getRecentDlpDiagnostics();
    expect(diag.message_rows_found).toBe(3);
    expect(JSON.stringify(diag)).not.toContain("1234567890");
  });
});

describe("M3.10 RECENT_10_WINDOW policy levels", () => {
  it("LEVEL_3_ALERT_ONLY: records alert without locking session at send", () => {
    buildChatFixture(["my number 1234567890"]);
    installRecentDlp({ recentPolicies: L3_RECENT_POLICIES });
    const r = checkAndApplyRecentWindowAtSend("ok");
    expect(r.hit).toBe(true);
    expect(r.blocked).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(document.querySelector("[data-hx-lock-ui]")).toBeFalsy();
    const events = drainRecentDlpEvents();
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].action_type).toBe("RECENT_MESSAGE_DLP_ALERT_ONLY");
    expect(events[0].locked).toBe(false);
    expect(events[0].policy_rule_ids).toContain("test_l3_recent");
    expect(events[0].policy_levels).toContain("LEVEL_3_ALERT_ONLY");
    expect(events[0].trigger_text).toContain("1234567890");
    expect(events[0].trigger_text).toContain("[阻止发送]");
  });

  it("without policies: risk detected but no lock and no alert event", () => {
    buildChatFixture(["my number 1234567890"]);
    installRecentDlp();
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(getRecentDlpStatus().alert_count).toBe(0);
    expect(drainRecentDlpEvents()).toHaveLength(0);
  });
});

describe("RECENT_10_WINDOW outgoing-only window", () => {
  it("incoming digit messages do not lock", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" class="message-in"><span class="copyable-text">1234567890</span></div>
          <div data-testid="msg-container" class="message-in"><span class="copyable-text">98765432109</span></div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    const scan = scanRecentWindow();
    expect(scan.risk_detected).toBe(false);
    expect(scan.digit_unit_count).toBe(0);
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(getRecentDlpDiagnostics().recent_messages_read).toBe(0);
  });

  it("ignores incoming digits when counting the outgoing window", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" class="message-in"><span class="copyable-text">1234567890</span></div>
          <div data-testid="msg-container" class="message-out"><span class="copyable-text">ok</span></div>
          <div data-testid="msg-container" class="message-out"><span class="copyable-text">hi</span></div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    const scan = scanRecentWindow();
    expect(scan.risk_detected).toBe(false);
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(getRecentDlpDiagnostics().recent_messages_read).toBe(2);
  });

  it("locks from split outgoing digits even when incoming messages are mixed in", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" class="message-in"><span class="copyable-text">ignore 999999999</span></div>
          <div data-testid="msg-container" class="message-out"><span class="copyable-text">123</span></div>
          <div data-testid="msg-container" class="message-in"><span class="copyable-text">hello</span></div>
          <div data-testid="msg-container" class="message-out"><span class="copyable-text">1234</span></div>
          <div data-testid="msg-container" class="message-out"><span class="copyable-text">123</span></div>
          <div data-testid="msg-container" class="message-out"><span class="copyable-text">1</span></div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(lockViaSend("ok").hit).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(true);
    expect(scanRecentWindow().digit_unit_count).toBe(11);
  });

  it("treats data-id true_ as outgoing when message-out class is absent", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-id="false_chat@c.us_IN1" data-testid="msg-container"><span class="copyable-text">999999999</span></div>
          <div data-id="true_chat@c.us_OUT1" data-testid="msg-container"><span class="copyable-text">123</span></div>
          <div data-id="true_chat@c.us_OUT2" data-testid="msg-container"><span class="copyable-text">1234</span></div>
          <div data-id="true_chat@c.us_OUT3" data-testid="msg-container"><span class="copyable-text">123</span></div>
          <div data-id="true_chat@c.us_OUT4" data-testid="msg-container"><span class="copyable-text">1</span></div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    expect(getRecentDlpDiagnostics().recent_messages_read).toBe(4);
    expect(getRecentDlpDiagnostics().outgoing_rows_found).toBe(4);
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(lockViaSend("ok").hit).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(true);
    expect(scanRecentWindow().digit_unit_count).toBe(11);
  });

  it("treats status-dblcheck icons as outgoing without message-out class", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container"><span class="copyable-text">1234567890</span><span data-icon="status-dblcheck"></span></div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    expect(getRecentDlpDiagnostics().recent_messages_read).toBe(1);
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(lockViaSend("ok").hit).toBe(true);
    expect(getRecentDlpStatus().locked).toBe(true);
  });

  it("does not count data-id false_ digit bubbles as outgoing", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-id="false_chat@c.us_IN1" data-testid="msg-container"><span class="copyable-text">1234567890</span></div>
          <div data-id="false_chat@c.us_IN2" data-testid="msg-container"><span class="copyable-text">9876543210</span></div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    expect(getRecentDlpDiagnostics().recent_messages_read).toBe(0);
    expect(getRecentDlpStatus().locked).toBe(false);
  });
});

describe("RECENT_10_WINDOW vs takeover mask", () => {
  it("does not lock when takeover overlay contains long digit timestamps", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" data-id="true_chat@c.us_A1"><span class="copyable-text">hello</span></div>
          <div data-testid="msg-container" data-id="true_chat@c.us_A2"><span class="copyable-text">thanks</span></div>
        </div>
        <div id="hx-takeover-mask-overlay" data-hx-ui="1">
          <div class="hx-takeover-card">
            <p class="hx-takeover-sub">开始时间：2026/08/19 11:20:45</p>
          </div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    const scan = scanRecentWindow();
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(scan.suppress_reason).toBe("takeover_mask_active");
    expect(scan.digit_unit_count).toBeLessThan(9);
    expect(getRecentDlpDiagnostics().recent_messages_read).toBe(2);
  });

  it("ignores fake msg-container inside takeover overlay", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="conversation-panel-messages">
          <div data-testid="msg-container" data-id="true_chat@c.us_A1"><span class="copyable-text">ok</span></div>
        </div>
        <div id="hx-takeover-mask-overlay" data-hx-ui="1">
          <div data-testid="msg-container" data-id="true_fake@c.us_X" class="message-out">
            <span class="copyable-text">12345678901234567890</span>
          </div>
        </div>
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
      </div>`;
    installWithL1Policies();
    expect(getRecentDlpDiagnostics().recent_messages_read).toBe(1);
    expect(getRecentDlpStatus().locked).toBe(false);
    expect(scanRecentWindow().digit_unit_count).toBe(0);
  });
});

describe("M3.10 injection bundle", () => {
  it("self-contained enable injection includes unlock acknowledgement helpers", () => {
    const code = buildRecentDlpEnableInjection();
    expect(code).toContain("var isWaOutgoingMessage=");
    expect(code).toContain("var listWaOutgoingMessageRows=");
    expect(code).toContain("var isSubsetOf=");
    expect(code).toContain("var getWaMessageRowStats=");
    expect(code).toContain("var isAcknowledgedRisk=");
    expect(code).toContain("var evaluateRecentWindowPolicies=");
    expect(code).toContain("var readWaBubbleDataId=");
    expect(code).toContain("var normalizeWaExclusionMessageId=");
    expect(code).toContain("var isExcludedOutgoingId=");
    expect(code).toContain("var syntheticWaExclusionId=");
    expect(code).toContain("var exclusionIdForWaOutgoing=");
    expect(code).toContain("var isWaTakeoverTargetMaskActive=");
    expect(code).toContain("var isWaRecentDlpExcludedElement=");
    expect(code).toContain("var checkAndApplyRecentWindowAtSend=");
    expect(code).toContain("var bindRecentDlpSendHook=");
    expect(code).toContain("var collectRecentDlpSendTriggerText=");
    expect(code).toContain("var snapshotRecentOutgoingMessageIds=");
    expect(code).toContain("var mergeExcludedMessageIds=");
    expect(code).toContain("var setExcludedMessageIds=");
    expect(code).toContain("querySelector(\"[data-id]\")");
  });

  it("check-at-send injection evaluates with fresh defs (not page hook only)", () => {
    const code = buildRecentDlpCheckAtSendInjection("12");
    expect(code).toContain("checkAndApplyRecentWindowAtSend");
    expect(code).toContain("\"12\"");
    expect(code).toContain("check_error");
  });

  it("check-at-send injection merges exclusions before hook when provided", () => {
    const code = buildRecentDlpCheckAtSendInjection("123", ["EX0", "EX1"]);
    expect(code).toContain("mergeExcludedMessageIds");
    expect(code).toContain("EX0");
    expect(code).toContain("__hxRecentDlpCheckAtSend");
  });
});
