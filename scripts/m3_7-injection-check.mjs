#!/usr/bin/env node
/*
 * M3.7.2 注入自包含校验：对"真正会被注入"的 dist-electron 编译产物（tsc CommonJS）
 * 构建注入字符串，在 jsdom 里 (0,eval) 执行，验证：
 *   - 无 ReferenceError（exports / namespace 别名齐全）
 *   - enable 就地脱敏 redacted>0、原文消失
 *   - restore 还原、remaining=0
 * 这是单测（vite SSR 改写引用名）无法覆盖的层面。
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// 从 apps/desktop 解析 jsdom（vitest 依赖，可能未提升到根）
const desktopRequire = createRequire(join(root, "apps/desktop/package.json"));
const { JSDOM } = desktopRequire("jsdom");
const require = createRequire(import.meta.url);
const scanner = require(join(root, "apps/desktop/dist-electron/wa-surface-scanner.js"));
const auto = require(join(root, "apps/desktop/dist-electron/wa-auto-redaction.js"));

const PHONE = "+8613812345678";
const EMAIL = "john@example.com";
const html = `<!DOCTYPE html><html><body>
  <div id="main">
    <header><span>Alice</span></header>
    <div data-testid="conversation-panel-messages">
      <div data-testid="msg-container"><span class="selectable-text"><span>call ${PHONE} mail ${EMAIL}</span></span></div>
    </div>
    <footer><div contenteditable="true">draft ${PHONE}</div><button data-testid="send">${PHONE}</button></footer>
  </div>
  <div id="pane-side"><div data-testid="cell-frame-title"><span>${PHONE}</span></div></div>
</body></html>`;

const dom = new JSDOM(html);
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.NodeFilter = dom.window.NodeFilter;
globalThis.Node = dom.window.Node;

const fails = [];
function check(name, cond) { if (!cond) fails.push(name); }

const run = (code) => (0, eval)(code);

const enableRes = run(scanner.buildEnableInjection(["conversation_bubble", "chat_list"]));
for (const s of enableRes.surfaces) check("surface_no_error:" + s.surface_type, !s.error);
const total = enableRes.surfaces.reduce((a, s) => a + (s.redacted_node_count || 0), 0);
check("redacted_gt_zero", total > 0);
check("phone_removed_from_bubble", !dom.window.document.querySelector('[data-testid="conversation-panel-messages"]').textContent.includes(PHONE));
check("phone_removed_pane_side", !dom.window.document.querySelector("#pane-side").textContent.includes(PHONE));
check("footer_phone_kept", dom.window.document.querySelector("footer").textContent.includes(PHONE));

const restoreRes = run(scanner.buildRestoreInjection());
check("restore_gt_zero", restoreRes.restored_node_count > 0);
check("remaining_zero", restoreRes.remaining_hx_redacted_nodes === 0);
check("phone_restored_pane_side", dom.window.document.querySelector("#pane-side").textContent.includes(PHONE));

// ---- M3.7.3: auto-redaction + observer path on the real artifact ----
const dom2 = new JSDOM(`<!DOCTYPE html><html><body>
  <div id="main"><header><span>Alice</span></header>
    <div data-testid="conversation-panel-messages">
      <div data-testid="msg-container"><span class="selectable-text"><span>hi ${PHONE}</span></span></div>
      <div data-testid="msg-container"><span class="selectable-text">
        <a href="tel:${PHONE}" title="${PHONE}" aria-label="Call ${PHONE}">${PHONE}</a>
        <a href="mailto:${EMAIL}" title="${EMAIL}">${EMAIL}</a>
      </span></div>
    </div>
    <footer><div contenteditable="true">draft ${PHONE}</div></footer>
  </div>
  <div id="pane-side"><div data-testid="cell-frame-title"><span title="${PHONE}">plain name</span></div></div>
</body></html>`);
globalThis.window = dom2.window;
globalThis.document = dom2.window.document;
globalThis.NodeFilter = dom2.window.NodeFilter;
globalThis.Node = dom2.window.Node;
globalThis.MutationObserver = dom2.window.MutationObserver;
// mock Clipboard API to verify the writeText guard (the phone-menu leak vector)
const clipWrites = [];
const navMock = { clipboard: { writeText: (t) => { clipWrites.push(String(t)); return Promise.resolve(); } } };
Object.defineProperty(globalThis, "navigator", { value: navMock, configurable: true });

const runAuto = (code) => (0, eval)(code);
const enableAuto = runAuto(auto.buildAutoEnableInjection({ debounceMs: 5, minIntervalMs: 5 }));
check("auto_enable_default_on", enableAuto.visible_privacy_redaction_default_on === true);
check("auto_enable_observer_started", enableAuto.observer_started === true);
check("auto_initial_redacted", enableAuto.initial.total_redacted > 0);
check("auto_initial_bubble_phone_gone", !dom2.window.document.querySelector('[data-testid="conversation-panel-messages"]').textContent.includes(PHONE));

// 模拟新消息到达 → observer 自动脱敏
const panel2 = dom2.window.document.querySelector('[data-testid="conversation-panel-messages"]');
const newMsg = dom2.window.document.createElement("div");
newMsg.setAttribute("data-testid", "msg-container");
newMsg.innerHTML = '<span class="selectable-text"><span>new ' + EMAIL + " ping</span></span>";
panel2.appendChild(newMsg);
await new Promise((r) => setTimeout(r, 60));
const statusAfter = runAuto(auto.buildAutoStatusInjection());
check("auto_new_message_redacted", !panel2.textContent.includes(EMAIL));
check("auto_status_running", statusAfter.observer_running === true);
check("auto_status_bubble_demo_off", statusAfter.bubble_translation_demo_enabled === false);

// M3.7.3a/c/d: attribute redaction + guards on the real artifact
const telLink = dom2.window.document.querySelector('a[data-hx-vr-link-disabled="true"], #main a[href="#hx-redacted"]');
check("auto_attr_tel_disabled", !!telLink && telLink.getAttribute("href") === "#hx-redacted");
const titleEl = dom2.window.document.querySelector('#pane-side [data-testid="cell-frame-title"] span');
check("auto_attr_title_redacted", !!titleEl && !(titleEl.getAttribute("title") || "").includes(PHONE));
check("auto_no_tel_href_with_original", !dom2.window.document.querySelector('a[href^="tel:"]'));
check("auto_copy_guard_installed", statusAfter.guards && statusAfter.guards.copy_guard_installed === true);
check("auto_click_guard_installed", statusAfter.guards && statusAfter.guards.click_guard_installed === true);
check("auto_attrs_redacted_gt_zero", statusAfter.total_redacted_attrs > 0);

// M3.8 clipboard guard — the decisive phone-menu copy-leak fix
check("clipboard_guard_installed", statusAfter.guards && statusAfter.guards.clipboard_guard_installed === true);
await globalThis.navigator.clipboard.writeText("Call " + PHONE); // simulate WhatsApp "copy phone number"
await globalThis.navigator.clipboard.writeText("plain harmless note");
check("clipboard_phone_redacted_not_original", clipWrites.length === 2 && !clipWrites[0].includes(PHONE));
check("clipboard_normal_passthrough", clipWrites[1] === "plain harmless note");

// M3.7.4 privacy gate on the real artifact
const gate = statusAfter.privacy_gate || {};
check("gate_enabled", gate.privacy_gate_enabled === true);
check("gate_observer_running", gate.gate_observer_running === true);
check("gate_event_guards_installed", gate.event_guards_installed === true);
check("gate_leak_prevented_gt_zero", gate.sensitive_leak_prevented_count > 0);
check("gate_new_message_ready", !!newMsg.getAttribute("data-hx-privacy-ready") || !newMsg.textContent.includes(EMAIL));

const disableAuto = runAuto(auto.buildAutoDisableInjection());
check("auto_disable_restored", disableAuto.restored_node_count > 0);
check("auto_disable_remaining_zero", disableAuto.remaining_hx_redacted_nodes === 0);
check("auto_disable_attrs_restored", disableAuto.restored_attr_count > 0);
check("auto_disable_remaining_attrs_zero", disableAuto.remaining_hx_redacted_attrs === 0);
check("auto_disable_guards_off", disableAuto.guards_active === false);
check("auto_disable_gate_cleared", disableAuto.remaining_privacy_pending === 0 && disableAuto.privacy_gate_enabled === false);
check("auto_disable_no_privacy_marks", dom2.window.document.querySelectorAll("[data-hx-privacy-pending],[data-hx-privacy-ready]").length === 0);
check("auto_disable_phone_restored", dom2.window.document.querySelector('[data-testid="conversation-panel-messages"]').textContent.includes(PHONE));
check("auto_disable_tel_href_restored", !!dom2.window.document.querySelector('a[href^="tel:"]'));

const out = {
  scanner_artifact: "dist-electron/wa-surface-scanner.js",
  auto_artifact: "dist-electron/wa-auto-redaction.js",
  m3_7_2: { enable_redacted_total: total, restore_restored: restoreRes.restored_node_count, remaining_after_restore: restoreRes.remaining_hx_redacted_nodes },
  m3_7_3: { initial_redacted: enableAuto.initial.total_redacted, observer_started: enableAuto.observer_started, disable_remaining: disableAuto.remaining_hx_redacted_nodes },
  pass: fails.length === 0,
  failed_checks: fails
};
console.log(JSON.stringify(out, null, 2));
if (fails.length) { console.error("[m3.7-injection-check] FAIL:", fails.join(", ")); process.exit(1); }
console.log("[m3.7-injection-check] PASS — scanner + auto-redaction artifacts are self-contained, observer auto-redacts, reversible.");
