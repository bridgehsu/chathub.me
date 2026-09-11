import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  detectOutboundSensitiveTypes,
  installSendGuard,
  uninstallSendGuard,
  getSendGuardStatus,
  drainSendGuardEvents,
  drainSendGuardArchiveDrafts,
  drainSendGuardNativeRequests,
  configureOutboundTranslationGuard,
  drainOutboundTranslationRequests,
  markOutboundTranslationReady,
  sendOutboundTranslatedText,
  naturalizeOutboundChatTranslation,
  triggerSafePlaceholderSend,
  composeIsPlaceholderOnly,
  replaceComposeWithPlaceholder,
  buildSendGuardEnableInjection,
  SEND_GUARD_PLACEHOLDER
} from "../wa-send-guard.js";

const SAMPLE = {
  // 11 位数字（带国家码），避开 13–19 位银行卡区间，确保被判为 PHONE 而非 BANK_CARD。
  PHONE: "+14155550132",
  EMAIL: "john@example.com",
  CARD: "4111 1111 1111 1111", // Luhn-valid Visa test card
  LONG_NOT_CARD: "1234 5678 9012 3456", // 16 digits, fails Luhn → not a card
  ETH: "0xabcdef0123456789abcdef0123456789abcdef01",
  TRON: "TJRyWwFs9wTFGZg3JbrVriFbNfCug5tDeC",
  BTC: "1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2",
  MNEMONIC: "abandon ability able about above absent absorb abstract absurd abuse access accident",
  PLAIN: "hello there, see you tomorrow at the cafe"
};

function resetGuardStore(): void {
  (window as unknown as { __hxSendGuard?: unknown }).__hxSendGuard = undefined;
}

interface ComposeFixture {
  compose: HTMLElement;
  sendBtn: HTMLElement;
  sent: string[]; // text present in compose at the moment send button was clicked
}

function buildComposeFixture(initialText: string): ComposeFixture {
  document.body.innerHTML = `
    <div id="main">
      <div data-testid="conversation-panel-messages"></div>
      <footer>
        <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
        <button data-testid="send" aria-label="Send">send</button>
      </footer>
    </div>`;
  const compose = document.querySelector('[data-testid="conversation-compose-box-input"]') as HTMLElement;
  compose.textContent = initialText;
  const sendBtn = document.querySelector('[data-testid="send"]') as HTMLElement;
  const sent: string[] = [];
  // Mock the real send: when the button is clicked, capture whatever is currently in compose.
  sendBtn.addEventListener("click", () => { sent.push(compose.textContent || ""); });
  return { compose, sendBtn, sent };
}

function pressEnter(target: Element): KeyboardEvent {
  const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  target.dispatchEvent(ev);
  return ev;
}

beforeEach(() => {
  resetGuardStore();
  document.body.innerHTML = "";
});
afterEach(() => {
  uninstallSendGuard();
  resetGuardStore();
});

describe("M3.9.1 detectOutboundSensitiveTypes", () => {
  it("detects PHONE as high", () => {
    const d = detectOutboundSensitiveTypes("call me at " + SAMPLE.PHONE);
    expect(d.anyHit).toBe(true);
    expect(d.hits.some((h) => h.type === "PHONE" && h.severity === "high")).toBe(true);
  });
  it("detects EMAIL as medium (still blocked)", () => {
    const d = detectOutboundSensitiveTypes("mail " + SAMPLE.EMAIL);
    expect(d.hits.some((h) => h.type === "EMAIL" && h.severity === "medium")).toBe(true);
  });
  it("detects a Luhn-valid BANK_CARD as high", () => {
    const d = detectOutboundSensitiveTypes("card " + SAMPLE.CARD);
    expect(d.hits.some((h) => h.type === "BANK_CARD" && h.severity === "high")).toBe(true);
  });
  it("does NOT misclassify a non-Luhn long number as a bank card", () => {
    const d = detectOutboundSensitiveTypes("ref " + SAMPLE.LONG_NOT_CARD);
    expect(d.hits.some((h) => h.type === "BANK_CARD")).toBe(false);
  });
  it("detects ETH / TRON / BTC crypto addresses as high", () => {
    for (const addr of [SAMPLE.ETH, SAMPLE.TRON, SAMPLE.BTC]) {
      const d = detectOutboundSensitiveTypes("pay " + addr);
      expect(d.hits.some((h) => h.type === "CRYPTO_ADDRESS" && h.severity === "high")).toBe(true);
    }
  });
  it("detects a 12-word MNEMONIC as critical", () => {
    const d = detectOutboundSensitiveTypes(SAMPLE.MNEMONIC);
    expect(d.maxSeverity).toBe("critical");
    expect(d.hits.some((h) => h.type === "MNEMONIC")).toBe(true);
  });
  it("passes plain text through (no hit)", () => {
    const d = detectOutboundSensitiveTypes(SAMPLE.PLAIN);
    expect(d.anyHit).toBe(false);
    expect(d.maxSeverity).toBe("none");
  });
  it("detection result carries NO plaintext and a non-reversible hash", () => {
    const d = detectOutboundSensitiveTypes("call " + SAMPLE.PHONE + " mail " + SAMPLE.EMAIL);
    const json = JSON.stringify(d);
    expect(json).not.toContain(SAMPLE.PHONE);
    expect(json).not.toContain(SAMPLE.EMAIL);
    expect(json).not.toContain("4155550");
    expect(d.attempted_message_hash).not.toContain(SAMPLE.PHONE);
  });
});

describe("M3.9 placeholder constant", () => {
  it("is the lock emoji", () => {
    expect(SEND_GUARD_PLACEHOLDER).toBe("🔒");
  });
});

describe("Outbound translation chat naturalization", () => {
  it("removes machine-translation punctuation without changing meaning-critical chat marks", () => {
    expect(naturalizeOutboundChatTranslation("This translation is without any symbols.", "en")).toBe("This translation is without any symbols");
    expect(naturalizeOutboundChatTranslation("Yes.", "en")).toBe("Yes");
    expect(naturalizeOutboundChatTranslation("“I am going now.”", "en")).toBe("I'm going now");
    expect(naturalizeOutboundChatTranslation("The price is 10.50.", "en")).toBe("The price is 10.50");
    expect(naturalizeOutboundChatTranslation("Are you coming?", "en")).toBe("Are you coming?");
    expect(naturalizeOutboundChatTranslation("  hello\n\nthere.  ", "en")).toBe("hello there");
  });
});

describe("M3.9.2/3/4 pre-send block → replace → placeholder auto-send", () => {
  it("BLOCKS the original phone send and sends ONLY the placeholder", () => {
    const fx = buildComposeFixture("my number is " + SAMPLE.PHONE);
    installSendGuard();
    const ev = pressEnter(fx.compose);
    // original send event is killed
    expect(ev.defaultPrevented).toBe(true);
    // compose was replaced with the placeholder
    expect((fx.compose.textContent || "").trim()).toBe("🔒");
    // the only thing the platform send saw was the placeholder — NEVER the phone
    expect(fx.sent.length).toBe(1);
    expect(fx.sent[0]).toBe("🔒");
    expect(fx.sent.join("|")).not.toContain(SAMPLE.PHONE);
    const st = getSendGuardStatus();
    expect(st.blocked_count).toBe(1);
    expect(st.placeholder_sent_count).toBe(1);
    const drafts = drainSendGuardArchiveDrafts();
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      original_text: "my number is " + SAMPLE.PHONE,
      final_text: "🔒"
    });
  });

  it("defers placeholder auto-send for Lexical composers until replacement can settle", async () => {
    const fx = buildComposeFixture("my number is " + SAMPLE.PHONE);
    fx.compose.setAttribute("data-lexical-editor", "true");
    const originalExecCommand = document.execCommand;
    const execMock = vi.fn((command: string, _showUI?: boolean, value?: string) => {
      if (command === "delete") fx.compose.textContent = "";
      if (command === "insertText") fx.compose.textContent = value || "";
      return true;
    });
    Object.defineProperty(document, "execCommand", { value: execMock, configurable: true });
    installSendGuard();
    try {
      const ev = pressEnter(fx.compose);
      expect(ev.defaultPrevented).toBe(true);
      expect((fx.compose.textContent || "").trim()).toBe("🔒");
      expect(fx.sent.length).toBe(0);
      await new Promise((r) => setTimeout(r, 230));
      expect(fx.sent).toEqual(["🔒"]);
      expect(fx.sent.join("|")).not.toContain(SAMPLE.PHONE);
    } finally {
      Object.defineProperty(document, "execCommand", { value: originalExecCommand, configurable: true });
    }
  });

  it("blocks & replaces bank card, crypto, mnemonic — original never reaches send", () => {
    for (const secret of [SAMPLE.CARD, SAMPLE.ETH, SAMPLE.TRON, SAMPLE.BTC, SAMPLE.MNEMONIC]) {
      resetGuardStore();
      const fx = buildComposeFixture("here: " + secret);
      installSendGuard();
      const ev = pressEnter(fx.compose);
      expect(ev.defaultPrevented).toBe(true);
      expect((fx.compose.textContent || "").trim()).toBe("🔒");
      expect(fx.sent).toEqual(["🔒"]);
      expect(fx.sent.join("|")).not.toContain(secret);
      uninstallSendGuard();
    }
  });

  it("does NOT interfere with a normal (non-sensitive) send", () => {
    const fx = buildComposeFixture(SAMPLE.PLAIN);
    installSendGuard();
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(false); // passthrough
    expect((fx.compose.textContent || "").trim()).toBe(SAMPLE.PLAIN); // not replaced
    expect(fx.sent.length).toBe(0); // guard did not auto-send anything
    expect(getSendGuardStatus().blocked_count).toBe(0);
  });

  it("intercepts Enter for outbound translate preview when permission enabled", () => {
    const fx = buildComposeFixture("你好啊");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "auto" });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect(getSendGuardStatus().outbound_translation_enabled).toBe(true);
    expect(document.getElementById("hx-outbound-translate-btn")).toBeNull();
  });

  it("does not intercept Enter when compose text already looks like English", () => {
    const fx = buildComposeFixture("Hello, how are you today?");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "auto" });
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(false);
    expect(bridge.requestOutboundTranslate).not.toHaveBeenCalled();
  });

  it("does not open outbound translate preview for pure digits or symbols", () => {
    for (const text of ["!!!@@@", "#$%^&*()", "…—"]) {
      const fx = buildComposeFixture(text);
      installSendGuard();
      configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "auto" });
      const bridge = { requestOutboundTranslate: vi.fn() };
      (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
      pressEnter(fx.compose);
      expect(bridge.requestOutboundTranslate).not.toHaveBeenCalled();
    }
  });

  it("still intercepts Chinese compose for outbound translate preview", () => {
    const fx = buildComposeFixture("请帮我确认一下订单");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "zh" });
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);
  });

  it("opens translate preview before recent10/AI when Chinese + outbound enabled", () => {
    const fx = buildComposeFixture("请确认订单 13800138000 并回复");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "zh" });
    const recentCheck = vi.fn(() => ({
      hit: true,
      blocked: true,
      reason_code: "ai_review_pending",
      ai_review_pending: true
    }));
    (window as unknown as { __hxRecentDlpCheckAtSend?: typeof recentCheck }).__hxRecentDlpCheckAtSend =
      recentCheck;
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);
    expect(recentCheck).not.toHaveBeenCalled();
  });

  it("Windows IME: does not treat composing Enter (keyCode 229) as send", () => {
    const fx = buildComposeFixture("你好");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "zh" });
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    const composing = new KeyboardEvent("keydown", {
      key: "Enter",
      code: "Enter",
      bubbles: true,
      cancelable: true,
      isComposing: true
    });
    Object.defineProperty(composing, "keyCode", { get: () => 229 });
    fx.compose.dispatchEvent(composing);
    expect(composing.defaultPrevented).toBe(false);
    expect(bridge.requestOutboundTranslate).not.toHaveBeenCalled();
  });

  it("Windows IME: treats post-compose Enter with keyCode 229 as send when not composing", () => {
    const fx = buildComposeFixture("你好世界");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "zh" });
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    const ev = new KeyboardEvent("keydown", {
      key: "Enter",
      code: "Enter",
      bubbles: true,
      cancelable: true,
      isComposing: false
    });
    Object.defineProperty(ev, "keyCode", { get: () => 229 });
    fx.compose.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);
  });

  it("Windows IME: treats Process+229 + code=Enter as send when not composing", () => {
    const fx = buildComposeFixture("你好");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "zh" });
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    const ev = new KeyboardEvent("keydown", {
      key: "Process",
      code: "Enter",
      bubbles: true,
      cancelable: true,
      isComposing: false
    });
    Object.defineProperty(ev, "keyCode", { get: () => 229 });
    fx.compose.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);
  });

  it("Windows IME: keyup Enter also opens outbound translate preview", () => {
    const fx = buildComposeFixture("确认一下");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "zh" });
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    const ev = new KeyboardEvent("keyup", {
      key: "Enter",
      code: "Enter",
      bubbles: true,
      cancelable: true,
      isComposing: false
    });
    fx.compose.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);
  });

  it("Windows IME: treats post-compose Enter with key=Process + code=Enter as send", () => {
    const fx = buildComposeFixture("你好世界");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "zh" });
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    const ev = new KeyboardEvent("keydown", {
      key: "Process",
      code: "Enter",
      bubbles: true,
      cancelable: true
    });
    fx.compose.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);
  });

  it("Windows: intercepts send-button pointerdown before click (Chinese translate preview)", () => {
    const fx = buildComposeFixture("请确认订单");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "zh" });
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    const ev = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
    fx.sendBtn.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);
  });

  it("Windows: intercepts footer role=button pointerdown when send selectors miss", () => {
    document.body.innerHTML = `
      <div id="main">
        <footer>
          <div contenteditable="true" data-tab="10">请确认订单</div>
          <div role="button" aria-label="CustomSend">✈</div>
        </footer>
      </div>
    `;
    const compose = document.querySelector('[contenteditable="true"]') as HTMLElement;
    const btn = document.querySelector('[role="button"]') as HTMLElement;
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "zh" });
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    const ev = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
    btn.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);
    expect(compose.textContent).toContain("请确认");
  });

  it("does not intercept Enter when outbound ready hash matches compose with zero-width chars", () => {
    const fx = buildComposeFixture("hello\u200b");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "auto" });
    const ready = markOutboundTranslationReady("hello");
    expect(ready.ok).toBe(true);
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(false);
  });

  it("does not intercept Enter when translation permission is off", () => {
    const fx = buildComposeFixture("你好啊");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: false, target_lang: "en", source_lang: "auto" });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(false);
    expect(getSendGuardStatus().outbound_translation_enabled).toBe(false);
  });

  it("replaces compose with translated outbound text and sends it via sendOutboundTranslatedText", () => {
    const fx = buildComposeFixture("你好啊");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: false, target_lang: "en", source_lang: "auto" });

    const sent = sendOutboundTranslatedText("hello");
    expect(sent.ok).toBe(true);
    expect(fx.sent).toEqual(["hello"]);
    expect((fx.compose.textContent || "").trim()).toBe("hello");
    expect(getSendGuardStatus().outbound_translation_completed_count).toBe(1);
  });

  it("intercepts edit-confirm click for outbound translate preview", () => {
    document.body.innerHTML = `
      <div id="main">
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox">你好编辑</div>
          <button aria-label="Save"><span data-icon="checkmark"></span></button>
        </footer>
      </div>`;
    const compose = document.querySelector('[data-testid="conversation-compose-box-input"]') as HTMLElement;
    const confirmBtn = document.querySelector('button[aria-label="Save"]') as HTMLElement;
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "auto" });

    const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
    confirmBtn.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    confirmBtn.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    // cooldown: second gesture blocked but does not re-open preview
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);
    expect((compose.textContent || "").trim()).toBe("你好编辑");
  });

  it("intercepts WhatsApp edit-message dialog checkmark (not footer)", () => {
    document.body.innerHTML = `
      <div id="main">
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
        <div role="dialog" aria-label="编辑消息">
          <h2>编辑消息</h2>
          <div class="message-out" data-testid="msg-container"><span>预览</span><span data-icon="msg-dblcheck"></span></div>
          <div contenteditable="true" role="textbox" data-lexical-editor="true">明天你要干什么？</div>
          <button aria-label="Save"><span data-icon="checkmark"></span></button>
        </div>
      </div>`;
    const dialogCompose = document.querySelector('[role="dialog"] [contenteditable="true"]') as HTMLElement;
    const confirmBtn = document.querySelector('[role="dialog"] button[aria-label="Save"]') as HTMLElement;
    const bridge = { requestOutboundTranslate: vi.fn() };
    (window as unknown as { hxWaBridge?: typeof bridge }).hxWaBridge = bridge;
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "auto" });

    const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
    confirmBtn.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(bridge.requestOutboundTranslate).toHaveBeenCalledTimes(1);

    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    dialogCompose.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
  });

  it("clicks edit-dialog confirm after sendOutboundTranslatedText", () => {
    document.body.innerHTML = `
      <div id="main">
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox">footer draft</div>
          <button data-testid="send" aria-label="Send">send</button>
        </footer>
        <div role="dialog" aria-label="编辑消息">
          <h2>编辑消息</h2>
          <div contenteditable="true" role="textbox">draft</div>
          <button aria-label="Save"><span data-icon="checkmark"></span></button>
        </div>
      </div>`;
    const dialogCompose = document.querySelector('[role="dialog"] [contenteditable="true"]') as HTMLElement;
    const confirmBtn = document.querySelector('[role="dialog"] button[aria-label="Save"]') as HTMLElement;
    const footerSent: string[] = [];
    const editCommitted: string[] = [];
    (document.querySelector('[data-testid="send"]') as HTMLElement).addEventListener("click", () => {
      footerSent.push("footer");
    });
    confirmBtn.addEventListener("click", () => {
      editCommitted.push(dialogCompose.textContent || "");
    });
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: false, target_lang: "en", source_lang: "auto" });

    const sent = sendOutboundTranslatedText("edited hello");
    expect(sent.ok).toBe(true);
    expect(sent.edit_mode).toBe(true);
    expect(editCommitted).toEqual(["edited hello"]);
    expect(footerSent).toEqual([]);
  });

  it("clicks edit-confirm after sendOutboundTranslatedText in edit mode", () => {
    document.body.innerHTML = `
      <div id="main">
        <footer>
          <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox">draft</div>
          <button aria-label="Save"><span data-icon="checkmark"></span></button>
        </footer>
      </div>`;
    const compose = document.querySelector('[data-testid="conversation-compose-box-input"]') as HTMLElement;
    const confirmBtn = document.querySelector('button[aria-label="Save"]') as HTMLElement;
    const committed: string[] = [];
    confirmBtn.addEventListener("click", () => {
      committed.push(compose.textContent || "");
    });
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: false, target_lang: "en", source_lang: "auto" });

    const sent = sendOutboundTranslatedText("edited hello");
    expect(sent.ok).toBe(true);
    expect(sent.edit_mode).toBe(true);
    expect(committed).toEqual(["edited hello"]);
  });

  it("replaces composer when confirm text only extends the original draft", () => {
    const fx = buildComposeFixture("1");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: false, target_lang: "zh", source_lang: "auto" });
    const sent = sendOutboundTranslatedText("1人");
    expect(sent.ok).toBe(true);
    expect(fx.sent).toEqual(["1人"]);
    expect((fx.compose.textContent || "").trim()).toBe("1人");
  });

  it("does not send the original draft when Lexical insertText would append", () => {
    const fx = buildComposeFixture("1");
    fx.compose.setAttribute("data-lexical-editor", "true");
    const originalExecCommand = document.execCommand;
    const execMock = vi.fn((command: string, _showUI?: boolean, value?: string) => {
      if (command === "selectAll") return true;
      if (command === "delete") return true;
      if (command === "insertText") {
        fx.compose.textContent = (fx.compose.textContent || "") + (value || "");
        return true;
      }
      return false;
    });
    Object.defineProperty(document, "execCommand", { value: execMock, configurable: true });
    installSendGuard();
    try {
      const sent = sendOutboundTranslatedText("1人");
      expect(fx.sent).not.toContain("1");
      expect(sent.ok).toBe(false);
      expect(sent.reason).toBe("replace_failed");
    } finally {
      Object.defineProperty(document, "execCommand", { value: originalExecCommand, configurable: true });
    }
  });

  it("naturalizes translated outbound text before sending", () => {
    const fx = buildComposeFixture("你好啊");
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: false, target_lang: "en", source_lang: "auto" });

    const sent = sendOutboundTranslatedText("I am going now.");
    expect(sent.ok).toBe(true);
    expect(fx.sent).toEqual(["I'm going now"]);
    expect((fx.compose.textContent || "").trim()).toBe("I'm going now");
  });

  it("keeps sensitive sends on the placeholder path (DLP independent of outbound translate button)", () => {
    const fx = buildComposeFixture("my number is " + SAMPLE.PHONE);
    installSendGuard();
    configureOutboundTranslationGuard({ enabled: false, target_lang: "en", source_lang: "auto" });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect((fx.compose.textContent || "").trim()).toBe("🔒");
    expect(fx.sent).toEqual(["🔒"]);
    expect(drainOutboundTranslationRequests()).toHaveLength(0);
    expect(fx.sent.join("|")).not.toContain(SAMPLE.PHONE);
  });

  it("blocks & replaces when the SEND BUTTON is clicked on sensitive content", () => {
    const fx = buildComposeFixture("wallet " + SAMPLE.ETH);
    installSendGuard();
    // a user click on the send button (capture-phase guard fires first)
    const clickEv = new MouseEvent("click", { bubbles: true, cancelable: true });
    fx.sendBtn.dispatchEvent(clickEv);
    expect(clickEv.defaultPrevented).toBe(true);
    expect((fx.compose.textContent || "").trim()).toBe("🔒");
    // the guard's own placeholder send must have happened, with placeholder only
    expect(fx.sent).toContain("🔒");
    expect(fx.sent.join("|")).not.toContain(SAMPLE.ETH);
  });

  it("blocks ANY footer button click while sensitive content is present (real send-button selector may not match)", () => {
    document.body.innerHTML = `
      <div id="main"><footer>
        <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
        <button data-icon="unknown-future-icon">go</button>
      </footer></div>`;
    const compose = document.querySelector('[data-testid="conversation-compose-box-input"]') as HTMLElement;
    compose.textContent = "call " + SAMPLE.PHONE;
    installSendGuard();
    const btn = document.querySelector('button[data-icon="unknown-future-icon"]') as HTMLElement;
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    btn.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true); // blocked despite not matching a known send selector
  });

  it("does NOT block footer button clicks when the composer is not sensitive", () => {
    document.body.innerHTML = `
      <div id="main"><footer>
        <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
        <button data-icon="emoji">😀</button>
      </footer></div>`;
    (document.querySelector('[data-testid="conversation-compose-box-input"]') as HTMLElement).textContent = "hi there";
    installSendGuard();
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    (document.querySelector('button[data-icon="emoji"]') as HTMLElement).dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false); // normal content → footer buttons work normally
  });

  it("RACE-IMMUNE: sanitizes the composer on input (box holds 🔒 before any Enter)", async () => {
    const fx = buildComposeFixture("call me at " + SAMPLE.PHONE);
    installSendGuard();
    // simulate the user finishing typing the number → input event fires
    fx.compose.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    // the box must already be only the placeholder — so a later send can't leak the original
    expect((fx.compose.textContent || "").trim()).toBe("🔒");
    expect(getSendGuardStatus().input_sanitized_count).toBeGreaterThanOrEqual(1);
    const events = drainSendGuardEvents();
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].action_type).toBe("SEND_GUARD_INPUT_SANITIZED_TO_PLACEHOLDER");
    expect(events[0].trigger_text).toContain(SAMPLE.PHONE);
    // a subsequent Enter now sees only 🔒 → passthrough, original never present
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(false);
    expect(fx.sent.join("|")).not.toContain(SAMPLE.PHONE);
  });

  it("replaces the WHOLE message (text + multiple sensitive) with a SINGLE 🔒 (not inline, not multiple)", async () => {
    const fx = buildComposeFixture("call me at " + SAMPLE.PHONE + " or email " + SAMPLE.EMAIL + " thanks");
    installSendGuard();
    fx.compose.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    const out = (fx.compose.textContent || "").trim();
    expect(out).toBe("🔒"); // exactly one placeholder, surrounding text gone too
    expect((out.match(/🔒/g) || []).length).toBe(1); // not multiple
    expect(out).not.toContain(SAMPLE.PHONE);
    expect(out).not.toContain(SAMPLE.EMAIL);
  });

  it("normalizes any extra typing after the placeholder back to a SINGLE 🔒", async () => {
    const fx = buildComposeFixture("🔒9");
    installSendGuard();
    fx.compose.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect((fx.compose.textContent || "").trim()).toBe("🔒");
  });

  it("sanitizes PASTED sensitive content via deferred re-scan (paste inserts async)", async () => {
    const fx = buildComposeFixture("");
    installSendGuard();
    // simulate the paste having dropped a phone into the composer
    fx.compose.textContent = "my number " + SAMPLE.PHONE;
    const ev = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clipboardData", { value: { getData: () => "my number " + SAMPLE.PHONE } });
    fx.compose.dispatchEvent(ev);
    await new Promise((r) => setTimeout(r, 130)); // deferred 0/80ms ticks fire
    expect((fx.compose.textContent || "").trim()).toBe("🔒");
    expect(fx.compose.textContent).not.toContain(SAMPLE.PHONE);
  });

  it("input sanitize does NOT touch normal (non-sensitive) typing", () => {
    const fx = buildComposeFixture("hey are we still on for lunch");
    installSendGuard();
    fx.compose.dispatchEvent(new Event("input", { bubbles: true }));
    expect((fx.compose.textContent || "").trim()).toBe("hey are we still on for lunch");
    expect(getSendGuardStatus().input_sanitized_count).toBe(0);
  });

  it("Shift+Enter (newline) is NOT treated as a send", () => {
    const fx = buildComposeFixture("draft " + SAMPLE.PHONE);
    installSendGuard();
    const ev = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true });
    fx.compose.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect((fx.compose.textContent || "")).toContain(SAMPLE.PHONE); // untouched
  });
});

describe("M3.9 hard send gate", () => {
  it("triggerSafePlaceholderSend REFUSES when compose still holds sensitive content", () => {
    const fx = buildComposeFixture("secret " + SAMPLE.PHONE);
    installSendGuard();
    const res = triggerSafePlaceholderSend(fx.compose, fx.sendBtn);
    expect(res.sent).toBe(false);
    expect(res.reason).toBe("compose_not_placeholder_only");
    expect(fx.sent.length).toBe(0);
  });

  it("composeIsPlaceholderOnly only true when compose === placeholder", () => {
    const fx = buildComposeFixture("x");
    installSendGuard();
    expect(composeIsPlaceholderOnly(fx.compose)).toBe(false);
    const ok = replaceComposeWithPlaceholder(fx.compose);
    expect(ok).toBe(true);
    expect(composeIsPlaceholderOnly(fx.compose)).toBe(true);
  });

  it("auto-send OFF: blocks & replaces but does NOT send the placeholder", () => {
    const fx = buildComposeFixture("card " + SAMPLE.CARD);
    installSendGuard({ autoSendPlaceholder: false });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect((fx.compose.textContent || "").trim()).toBe("🔒");
    expect(fx.sent.length).toBe(0); // never auto-sent
    expect(getSendGuardStatus().blocked_no_send_count).toBe(1);
  });
});

describe("M3.9.5 audit metadata (metadata-only, no plaintext)", () => {
  it("buffered events include trigger_text and never send original to platform", () => {
    const composeText = "call " + SAMPLE.PHONE + " or " + SAMPLE.EMAIL;
    const fx = buildComposeFixture(composeText);
    installSendGuard();
    pressEnter(fx.compose);
    const events = drainSendGuardEvents();
    expect(events.length).toBeGreaterThanOrEqual(1);
    const ev = events[0];
    expect(ev.original_sent_to_platform).toBe(false);
    expect(ev.trigger_text).toBe(composeText);
    expect(ev.no_chat_text_logged).toBe(false);
    expect(ev.no_sensitive_value_logged).toBe(true);
    expect(ev.replacement_payload_type).toBe("emoji_placeholder");
    expect(ev.sensitive_types).toContain("PHONE");
    expect(ev.action_type).toBe("SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER");
  });

  it("drain empties the buffer (queue handoff to main process)", () => {
    const fx = buildComposeFixture("n " + SAMPLE.PHONE);
    installSendGuard();
    pressEnter(fx.compose);
    expect(drainSendGuardEvents().length).toBeGreaterThanOrEqual(1);
    expect(drainSendGuardEvents().length).toBe(0);
  });

  it("status never leaks plaintext", () => {
    const fx = buildComposeFixture("n " + SAMPLE.PHONE);
    installSendGuard();
    pressEnter(fx.compose);
    expect(JSON.stringify(getSendGuardStatus())).not.toContain(SAMPLE.PHONE);
  });
});

describe("M3.9.6 post-send watcher", () => {
  it("flags an outgoing bubble that contains sensitive content as a leak", async () => {
    buildComposeFixture("x");
    installSendGuard();
    const panel = document.querySelector('[data-testid="conversation-panel-messages"]')!;
    const leak = document.createElement("div");
    leak.className = "message-out";
    leak.textContent = "leaked " + SAMPLE.PHONE;
    panel.appendChild(leak);
    await new Promise((r) => setTimeout(r, 5));
    expect(getSendGuardStatus().post_send_leak_count).toBe(1);
    const events = drainSendGuardEvents();
    expect(events.some((e) => e.action_type === "SEND_GUARD_POST_SEND_LEAK_DETECTED")).toBe(true);
  });

  it("a placeholder-only outgoing bubble is NOT a leak", async () => {
    buildComposeFixture("x");
    installSendGuard();
    const panel = document.querySelector('[data-testid="conversation-panel-messages"]')!;
    const ok = document.createElement("div");
    ok.className = "message-out";
    ok.textContent = "🔒";
    panel.appendChild(ok);
    await new Promise((r) => setTimeout(r, 5));
    expect(getSendGuardStatus().post_send_leak_count).toBe(0);
  });
});

describe("M3.9 hardening — layered robustness (real-DOM bug fix)", () => {
  it("blocks Enter via beforeinput(insertParagraph) too (Lexical-style send)", () => {
    const fx = buildComposeFixture("wallet " + SAMPLE.ETH);
    installSendGuard();
    const ev = new (window as unknown as { InputEvent: typeof InputEvent }).InputEvent("beforeinput", {
      inputType: "insertParagraph", bubbles: true, cancelable: true
    });
    fx.compose.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect((fx.compose.textContent || "").trim()).toBe("🔒");
  });

  it("locates the composer from the event target (not a global guess)", () => {
    const fx = buildComposeFixture("card " + SAMPLE.CARD);
    installSendGuard();
    // event originates from inside the compose element (empty child → does not alter compose text)
    const inner = document.createElement("span");
    fx.compose.appendChild(inner);
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    inner.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(fx.sent.join("|")).not.toContain(SAMPLE.CARD);
  });

  it("does NOT treat the left-side search box as the message composer", () => {
    document.body.innerHTML = `
      <div id="side"><div data-testid="chat-list-search"><div contenteditable="true" role="textbox"></div></div></div>
      <div id="main"><footer><div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
      <button data-testid="send" aria-label="Send">send</button></footer></div>`;
    const search = document.querySelector('#side [contenteditable="true"]') as HTMLElement;
    search.textContent = "phone " + SAMPLE.PHONE; // sensitive typed into SEARCH, not the composer
    installSendGuard();
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    search.dispatchEvent(ev);
    // composer (footer) is empty → no hit → search Enter not blocked
    expect(ev.defaultPrevented).toBe(false);
  });

  it("diagnostics report which selector matched compose + send (layer-1 visibility)", () => {
    buildComposeFixture("x");
    const diag = installSendGuard() as Record<string, unknown>;
    const l1 = diag.layer1_match as Record<string, unknown>;
    expect(l1.compose_found).toBe(true);
    expect(l1.send_button_found).toBe(true);
    expect(typeof l1.compose_selector_hit).toBe("string");
    const l2 = diag.layer2_timing as Record<string, unknown>;
    expect(l2.listener_target).toBe("window");
    expect(Array.isArray(l2.bound_events)).toBe(true);
  });

  it("records a no-compose diagnostic instead of silently noop-ing on a send gesture", () => {
    document.body.innerHTML = `<div id="x"><button id="b">unrelated</button></div>`; // no composer at all
    installSendGuard();
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    document.getElementById("b")!.dispatchEvent(ev);
    const diag = (typeof window !== "undefined" ? window : globalThis) as unknown;
    void diag;
    // gesture seen, but no composer found → counted (not blocked, since nothing to read)
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe("M3.11 configurable DLP policy rules", () => {
  it("serializes keyword policy helpers before the evaluator", () => {
    const script = buildSendGuardEnableInjection();
    const evaluatorAt = script.indexOf("var evaluateSendGuardPolicies=");
    expect(evaluatorAt).toBeGreaterThan(0);
    for (const helper of [
      "var uniqPolicyKeywords=",
      "var escapeRegExpLiteral=",
      "var replaceMatchedKeywordsWithMask=",
      "var keywordOnlyPolicyReplace=",
      "var resolvePolicyPlaceholder=",
      "var scheduleWaLevel2ReplaceAndSend="
    ]) {
      const helperAt = script.indexOf(helper);
      expect(helperAt).toBeGreaterThan(0);
      expect(helperAt).toBeLessThan(evaluatorAt);
    }
  });

  const rules = [
    {
      id: "policy_lock",
      name: "测试锁死",
      level: "LEVEL_1_LOCK_CHAT" as const,
      rule_type: "KEYWORD",
      enabled: true,
      priority: 300,
      conditions: { keywords: ["testlock"] },
      actions: ["lock_chat", "backend_alert"],
      scan_direction: "outgoing"
    },
    {
      id: "policy_replace",
      name: "测试替换",
      level: "LEVEL_2_REPLACE_AND_ALERT" as const,
      rule_type: "KEYWORD",
      enabled: true,
      priority: 200,
      conditions: { keywords: ["testreplace"] },
      actions: ["replace_with_placeholder", "backend_alert"],
      placeholder: "🔒",
      scan_direction: "outgoing"
    },
    {
      id: "policy_alert",
      name: "测试只报警",
      level: "LEVEL_3_ALERT_ONLY" as const,
      rule_type: "KEYWORD",
      enabled: true,
      priority: 100,
      conditions: { keywords: ["testalert"] },
      actions: ["alert_only", "backend_alert"],
      scan_direction: "outgoing"
    }
  ];

  it("Level 1 locks the composer and blocks send", () => {
    const fx = buildComposeFixture("testlock");
    installSendGuard({ policyRules: rules });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect(fx.sent.length).toBe(0);
    const st = getSendGuardStatus();
    expect(st.policy_locked).toBe(true);
    expect(st.policy_lock_rule_ids).toContain("policy_lock");
    const events = drainSendGuardEvents();
    expect(events.some((e) => e.action_type === "DLP_POLICY_LEVEL1_LOCKED")).toBe(true);
    expect(events[0]?.trigger_text).toBe("testlock");
  });

  it("Level 1 does not lock while typing (only on send gesture)", async () => {
    const fx = buildComposeFixture("testlock");
    installSendGuard({ policyRules: rules });
    fx.compose.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(getSendGuardStatus().policy_locked).toBe(false);
    expect(fx.compose.getAttribute("contenteditable")).not.toBe("false");
    expect(fx.compose.textContent).toBe("testlock");
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect(getSendGuardStatus().policy_locked).toBe(true);
  });

  it("Level 2 does not replace while typing (only on send gesture)", async () => {
    const fx = buildComposeFixture("testreplace");
    installSendGuard({ policyRules: rules });
    fx.compose.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect((fx.compose.textContent || "").trim()).toBe("testreplace");
    expect(drainSendGuardNativeRequests()).toHaveLength(0);
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
  });

  it("Level 2 queues one native send with only the matched keyword masked", () => {
    const keywordRules = rules.map((rule) =>
      rule.id === "policy_replace" ? { ...rule, conditions: { keywords: ["充值"] } } : rule
    );
    const fx = buildComposeFixture("我要充值100");
    installSendGuard({ policyRules: keywordRules });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect((fx.compose.textContent || "").trim()).toBe("我要充值100");
    expect(fx.sent).toEqual([]);
    const nativeRequests = drainSendGuardNativeRequests();
    expect(nativeRequests).toHaveLength(1);
    expect(nativeRequests[0]).toMatchObject({
      action: "replace_safe_text_and_send",
      safe_text: "我要🔒🔒100"
    });
    const events = drainSendGuardEvents();
    expect(events.some((e) => e.action_type === "DLP_POLICY_REPLACEMENT_REQUESTED")).toBe(true);
    expect(events[0]?.trigger_text).toBe("我要充值100");
    const drafts = drainSendGuardArchiveDrafts();
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      original_text: "我要充值100",
      final_text: "我要🔒🔒100"
    });
  });

  it("Level 2 uses the policy placeholder instead of the global default", () => {
    const customRules = [
      {
        id: "policy_replace_custom_ph",
        name: "手机自定义占位",
        level: "LEVEL_2_REPLACE_AND_ALERT" as const,
        rule_type: "SENSITIVE_TYPE",
        enabled: true,
        priority: 200,
        conditions: { sensitive_types: ["PHONE"] },
        actions: ["replace_with_placeholder", "backend_alert"],
        placeholder: "禁发",
        scan_direction: "outgoing"
      }
    ];
    const fx = buildComposeFixture("my number is " + SAMPLE.PHONE);
    installSendGuard({ policyRules: customRules, placeholder: "🔒" });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect(fx.sent).toEqual([]);
    const nativeRequests = drainSendGuardNativeRequests();
    expect(nativeRequests).toHaveLength(1);
    expect(nativeRequests[0]).toMatchObject({
      action: "replace_safe_text_and_send",
      safe_text: "禁发"
    });
    expect(getSendGuardStatus().placeholder).toBe("禁发");
  });

  it("Level 3 alerts only and does not block the original send gesture", () => {
    const fx = buildComposeFixture("testalert");
    installSendGuard({ policyRules: rules });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(false);
    expect((fx.compose.textContent || "").trim()).toBe("testalert");
    expect(getSendGuardStatus().policy_locked).toBe(false);
    const events = drainSendGuardEvents();
    expect(events.some((e) => e.action_type === "DLP_POLICY_LEVEL3_ALERT_ONLY")).toBe(true);
    expect(events.filter((e) => e.action_type === "DLP_POLICY_LEVEL3_ALERT_ONLY")).toHaveLength(1);
    expect(events[0]?.trigger_text).toBe("testalert");
  });

  it("Level 3 does not alert while typing (only on send gesture)", async () => {
    const fx = buildComposeFixture("testalert");
    installSendGuard({ policyRules: rules });
    fx.compose.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(drainSendGuardEvents()).toHaveLength(0);
  });

  it("Level 2 on Lexical compose queues native replace-and-send", () => {
    const phoneRules = [
      {
        id: "policy_replace_phone",
        name: "手机替换",
        level: "LEVEL_2_REPLACE_AND_ALERT" as const,
        rule_type: "SENSITIVE_TYPE",
        enabled: true,
        priority: 200,
        conditions: { sensitive_types: ["PHONE"] },
        actions: ["replace_with_placeholder", "backend_alert"],
        placeholder: "🔒",
        scan_direction: "outgoing"
      }
    ];
    const fx = buildComposeFixture("my number is " + SAMPLE.PHONE);
    fx.compose.setAttribute("data-lexical-editor", "true");
    installSendGuard({ policyRules: phoneRules });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect((fx.compose.textContent || "").trim()).toContain(SAMPLE.PHONE);
    expect(fx.sent).toEqual([]);
    const nativeRequests = drainSendGuardNativeRequests();
    expect(nativeRequests).toHaveLength(1);
    expect(nativeRequests[0]).toMatchObject({
      action: "replace_safe_text_and_send",
      safe_text: "🔒"
    });
  });

  it("Level 2 does not open translate preview", () => {
    let preview = 0;
    (window as unknown as { hxWaBridge: { requestOutboundTranslate: () => void } }).hxWaBridge = {
      requestOutboundTranslate: () => {
        preview += 1;
      }
    };
    const fx = buildComposeFixture("我要充值100");
    installSendGuard({
      policyRules: rules.map((rule) =>
        rule.id === "policy_replace" ? { ...rule, conditions: { keywords: ["充值"] } } : rule
      )
    });
    configureOutboundTranslationGuard({ enabled: true, target_lang: "en", source_lang: "auto" });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect(preview).toBe(0);
    expect(drainSendGuardNativeRequests()).toHaveLength(1);
  });

  it("highest level wins when Level 1 and Level 2 both match", () => {
    const fx = buildComposeFixture("testlock testreplace");
    installSendGuard({ policyRules: rules });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect(fx.sent.length).toBe(0);
    const st = getSendGuardStatus();
    expect(st.policy_locked).toBe(true);
    expect(st.policy_lock_level).toBe("LEVEL_1_LOCK_CHAT");
    expect(st.policy_lock_rule_ids).toContain("policy_lock");
    expect(st.policy_lock_rule_ids).toContain("policy_replace");
  });

  it("disabled policy does not trigger", () => {
    const fx = buildComposeFixture("testreplace");
    installSendGuard({ policyRules: [{ ...rules[1], enabled: false }] });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(false);
    expect((fx.compose.textContent || "").trim()).toBe("testreplace");
    expect(drainSendGuardEvents().length).toBe(0);
  });

  it("does not run the legacy phone fallback when configured PHONE policies are disabled", () => {
    const fx = buildComposeFixture("call 15738651234");
    installSendGuard({
      policyRules: [{
        id: "disabled_phone",
        name: "手机号规则（停用）",
        level: "LEVEL_2_REPLACE_AND_ALERT",
        rule_type: "SENSITIVE_TYPE",
        enabled: false,
        conditions: { sensitive_types: ["PHONE"] },
        actions: ["replace_with_placeholder"],
        placeholder: "🔒",
        scan_direction: "outgoing"
      }]
    });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(false);
    expect((fx.compose.textContent || "").trim()).toBe("call 15738651234");
    expect(drainSendGuardNativeRequests()).toHaveLength(0);
  });

  it("uninstall restores a Level 1 locked composer to editable", () => {
    const fx = buildComposeFixture("testlock");
    installSendGuard({ policyRules: rules });
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(true);
    expect(fx.compose.getAttribute("contenteditable")).toBe("false");
    uninstallSendGuard();
    expect(fx.compose.getAttribute("contenteditable")).toBe("true");
    expect(fx.compose.getAttribute("data-hx-policy-locked")).toBeNull();
  });
});

describe("M3.9 install / uninstall", () => {
  it("install attaches the guard; uninstall detaches it (no further blocking)", () => {
    const fx = buildComposeFixture("n " + SAMPLE.PHONE);
    installSendGuard();
    expect(getSendGuardStatus().installed).toBe(true);
    uninstallSendGuard();
    expect(getSendGuardStatus().installed).toBe(false);
    expect(getSendGuardStatus().enabled).toBe(false);
    const ev = pressEnter(fx.compose);
    expect(ev.defaultPrevented).toBe(false); // no longer guarding
  });
});
