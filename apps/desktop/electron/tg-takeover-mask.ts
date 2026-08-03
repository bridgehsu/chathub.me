/**
 * Telegram 会话级接管遮罩（Phase 3）。
 * conversation_id 与 presence/takeover 上报的 peer id 对齐。
 */
import type { TakeoverMaskTarget } from "./wa-takeover-mask.js";

export type { TakeoverMaskTarget };

export function buildTgTakeoverMaskApplyInjection(targets: TakeoverMaskTarget[]): string {
  const payload = JSON.stringify(targets);
  return `
(() => {
  const targets = ${payload};
  const w = window;
  const STORE = "__hxTgTakeoverMaskV1";
  const OVERLAY_ID = "hx-tg-takeover-mask-overlay";
  const BANNER_ID = "hx-tg-takeover-admin-banner";
  const STYLE_ID = "hx-tg-takeover-mask-style";
  const store = w[STORE] || (w[STORE] = { targets: [], installed: false, lastKey: "" });
  store.targets = Array.isArray(targets) ? targets : [];

  const esc = (v) => String(v || "").replace(/[<>&]/g, "");
  const ensureStyle = () => {
    let s = document.getElementById(STYLE_ID);
    if (!s) {
      s = document.createElement("style");
      s.id = STYLE_ID;
      s.setAttribute("data-hx-ui", "1");
      (document.head || document.documentElement).appendChild(s);
    }
    s.textContent =
      "#" + OVERLAY_ID + "{position:absolute;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:#0a0f18;pointer-events:auto;}" +
      "#" + OVERLAY_ID + " .hx-takeover-card{max-width:360px;margin:16px;padding:20px 22px;border-radius:12px;background:#111827;color:#f3f4f6;border:1px solid #374151;box-shadow:0 12px 40px rgba(0,0,0,.45);font:14px/1.5 system-ui,-apple-system,sans-serif;text-align:center;}" +
      "#" + OVERLAY_ID + " .hx-takeover-title{font-size:16px;font-weight:600;margin:0 0 8px;color:#fbbf24;}" +
      "#" + OVERLAY_ID + " .hx-takeover-sub{margin:0;color:#d1d5db;font-size:13px;}" +
      "#" + BANNER_ID + "{position:absolute;top:0;left:0;right:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;gap:8px;padding:8px 12px;background:#111827;color:#fde68a;border-bottom:1px solid #92400e;font:13px/1.4 system-ui,-apple-system,sans-serif;pointer-events:none;}";
  };
  const resolveActiveChatId = () => {
    const chat =
      document.querySelector(".chat.active")
      || document.querySelector("#column-center .chat")
      || document.querySelector(".chat");
    return (
      chat?.getAttribute("data-peer-id")
      || chat?.getAttribute("data-chat-id")
      || ""
    );
  };
  const lockComposer = (locked) => {
    const sels = [
      "#editable-message-text",
      ".input-message-input",
      ".input-message-container [contenteditable='true']",
      ".chat-input [contenteditable='true']",
      ".btn-send",
      "button.btn-send"
    ];
    sels.forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) => {
        try {
          if (locked) {
            el.setAttribute("contenteditable", "false");
            el.setAttribute("disabled", "true");
            el.setAttribute("aria-disabled", "true");
            el.style.pointerEvents = "none";
          } else {
            if (el.getAttribute("contenteditable") === "false") el.setAttribute("contenteditable", "true");
            el.removeAttribute("disabled");
            el.removeAttribute("aria-disabled");
            el.style.pointerEvents = "";
          }
        } catch (e) {}
      });
    });
  };
  const hostRoot = () =>
    document.querySelector("#column-center")
    || document.querySelector(".chat")
    || document.querySelector(".bubbles")?.parentElement
    || document.body;
  const clearUi = () => {
    document.getElementById(OVERLAY_ID)?.remove();
    document.getElementById(BANNER_ID)?.remove();
    lockComposer(false);
  };
  const matchTarget = () => {
    const activeId = resolveActiveChatId();
    if (!activeId) return null;
    for (let i = 0; i < store.targets.length; i++) {
      const t = store.targets[i];
      if (!t || !t.conversation_id) continue;
      if (String(t.conversation_id) === String(activeId)) return t;
    }
    return null;
  };
  const render = () => {
    ensureStyle();
    const hit = matchTarget();
    const key = hit
      ? (hit.role || "target") + "|" + hit.conversation_id + "|" + (hit.session_id || "")
      : "";
    if (key === store.lastKey) return;
    store.lastKey = key;
    clearUi();
    if (!hit) return;
    const root = hostRoot();
    if (!root) return;
    const pos = getComputedStyle(root).position;
    if (!pos || pos === "static") root.style.position = "relative";
    if (hit.role === "admin") {
      const banner = document.createElement("div");
      banner.id = BANNER_ID;
      banner.setAttribute("data-hx-ui", "1");
      banner.textContent =
        "接管中 · " + esc(hit.peer_name || hit.conversation_id) +
        (hit.target_username ? (" · 目标 " + esc(hit.target_username)) : "");
      root.appendChild(banner);
      return;
    }
    lockComposer(true);
    const overlay = document.createElement("div");
    overlay.id = OVERLAY_ID;
    overlay.setAttribute("data-hx-ui", "1");
    overlay.innerHTML =
      '<div class="hx-takeover-card">' +
      '<p class="hx-takeover-title">会话已被管理员接管</p>' +
      '<p class="hx-takeover-sub">当前对话暂不可操作' +
      (hit.by_username ? ("（" + esc(hit.by_username) + "）") : "") +
      "。结束后将自动恢复。</p></div>";
    const block = (e) => { try { e.preventDefault(); e.stopPropagation(); } catch (err) {} };
    ["pointerdown", "click", "keydown", "contextmenu"].forEach((ev) => {
      overlay.addEventListener(ev, block, true);
    });
    root.appendChild(overlay);
  };
  if (!store.installed) {
    store.installed = true;
    ["pointerdown", "click", "keydown"].forEach((ev) => {
      document.addEventListener(ev, () => { try { render(); } catch (e) {} }, true);
    });
    try {
      const mo = new MutationObserver(() => { try { render(); } catch (e) {} });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
    setInterval(() => { try { render(); } catch (e) {} }, 200);
  }
  render();
  return { ok: true, targets: store.targets.length, active: resolveActiveChatId() || null };
})()
`;
}

export function buildTgTakeoverMaskClearInjection(): string {
  return `
(() => {
  ["hx-tg-takeover-mask-overlay", "hx-tg-takeover-admin-banner"].forEach((id) => {
    document.getElementById(id)?.remove();
  });
  return { ok: true };
})()
`;
}
