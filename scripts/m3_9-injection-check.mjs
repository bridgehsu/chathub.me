#!/usr/bin/env node
/*
 * M3.9 注入自包含校验：对"真正会被注入"的 dist-electron 编译产物（tsc CommonJS）
 * 构建注入字符串，在 jsdom 里 (0,eval) 执行，验证：
 *   - 无 ReferenceError（namespace 别名齐全）
 *   - 敏感 Enter → 原始发送事件被 preventDefault（原文绝不外发）
 *   - compose 被替换为占位符；自动发送的唯一负载是占位符（mock 发送只见 🔒，从不见原文）
 *   - 普通文本放行（不拦截、不替换、不自动发送）
 *   - drain 出的 metadata 不含原文
 * 这是单测（vitest 直跑 TS）无法覆盖的「编译产物 + 注入闭包」层面。
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const desktopRequire = createRequire(join(root, "apps/desktop/package.json"));
const { JSDOM } = desktopRequire("jsdom");
const require = createRequire(import.meta.url);
const sg = require(join(root, "apps/desktop/dist-electron/wa-send-guard.js"));

const PHONE = "+14155550132";
const ETH = "0xabcdef0123456789abcdef0123456789abcdef01";

const fails = [];
const check = (name, cond) => { if (!cond) fails.push(name); };

function mkDom(initialText) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <div id="main">
      <div data-testid="conversation-panel-messages"></div>
      <footer>
        <div data-testid="conversation-compose-box-input" contenteditable="true" role="textbox"></div>
        <button data-testid="send" aria-label="Send">send</button>
      </footer>
    </div>
  </body></html>`);
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.NodeFilter = dom.window.NodeFilter;
  globalThis.Node = dom.window.Node;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.MouseEvent = dom.window.MouseEvent;
  const compose = dom.window.document.querySelector('[data-testid="conversation-compose-box-input"]');
  compose.textContent = initialText;
  const sendBtn = dom.window.document.querySelector('[data-testid="send"]');
  const sent = [];
  sendBtn.addEventListener("click", () => sent.push(compose.textContent || ""));
  return { dom, compose, sendBtn, sent };
}

const run = (code) => (0, eval)(code);

// ---- sensitive Enter → block original, send only placeholder ----
{
  const { dom, compose, sent } = mkDom("my number " + PHONE);
  const enableRes = run(sg.buildSendGuardEnableInjection({}));
  check("enable_status_enabled", enableRes && enableRes.enabled === true);
  check("enable_mode_replace", enableRes && enableRes.mode === "replace_with_placeholder");
  const ev = new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  compose.dispatchEvent(ev);
  check("phone_original_blocked", ev.defaultPrevented === true);
  check("compose_replaced_with_placeholder", (compose.textContent || "").trim() === "🔒");
  check("placeholder_sent_only", sent.length === 1 && sent[0] === "🔒");
  check("original_never_sent", !sent.join("|").includes(PHONE));
  const status = run(sg.buildSendGuardStatusInjection());
  check("status_blocked_count", status.blocked_count === 1);
  check("status_placeholder_sent_count", status.placeholder_sent_count === 1);
  const events = run(sg.buildSendGuardDrainInjection());
  check("drain_has_event", Array.isArray(events) && events.length >= 1);
  check("drain_no_plaintext", !JSON.stringify(events).includes(PHONE) && !JSON.stringify(events).includes("4155550"));
  check("drain_action_type", events.some((e) => e.action_type === "SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER"));
  check("drain_original_not_sent_flag", events.every((e) => e.original_sent_to_platform === false));
  run(sg.buildSendGuardDisableInjection());
}

// ---- crypto via send-button click ----
{
  const { dom, compose, sendBtn, sent } = mkDom("wallet " + ETH);
  run(sg.buildSendGuardEnableInjection({}));
  const clickEv = new dom.window.MouseEvent("click", { bubbles: true, cancelable: true });
  sendBtn.dispatchEvent(clickEv);
  check("crypto_click_blocked", clickEv.defaultPrevented === true);
  check("crypto_compose_replaced", (compose.textContent || "").trim() === "🔒");
  check("crypto_placeholder_sent", sent.includes("🔒") && !sent.join("|").includes(ETH));
  run(sg.buildSendGuardDisableInjection());
}

// ---- normal text passthrough ----
{
  const { dom, compose, sent } = mkDom("see you tomorrow at the cafe");
  run(sg.buildSendGuardEnableInjection({}));
  const ev = new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  compose.dispatchEvent(ev);
  check("normal_not_blocked", ev.defaultPrevented === false);
  check("normal_not_replaced", (compose.textContent || "").includes("cafe"));
  check("normal_not_autosent", sent.length === 0);
  run(sg.buildSendGuardDisableInjection());
}

const out = {
  artifact: "dist-electron/wa-send-guard.js",
  pass: fails.length === 0,
  failed_checks: fails
};
console.log(JSON.stringify(out, null, 2));
if (fails.length) { console.error("[m3.9-injection-check] FAIL:", fails.join(", ")); process.exit(1); }
console.log("[m3.9-injection-check] PASS — send guard injection is self-contained; original blocked, placeholder-only sent.");
