"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GATE_ROOTS = exports.GATE_TIMEOUT_MS = exports.GATE_VERSION = exports.GATE_STYLE_ID = void 0;
exports.installPrivacyGateStyle = installPrivacyGateStyle;
exports.surfaceOf = surfaceOf;
exports.nodeHasSensitive = nodeHasSensitive;
exports.markPending = markPending;
exports.releaseReady = releaseReady;
exports.processPendingSurface = processPendingSurface;
exports.gateNode = gateNode;
exports.startPrivacyGateObserver = startPrivacyGateObserver;
exports.stopPrivacyGateObserver = stopPrivacyGateObserver;
exports.installGateEventGuards = installGateEventGuards;
exports.uninstallGateEventGuards = uninstallGateEventGuards;
exports.getPrivacyGateStatus = getPrivacyGateStatus;
exports.uninstallPrivacyGate = uninstallPrivacyGate;
exports.installPrivacyGate = installPrivacyGate;
const wa_visible_redaction_js_1 = require("./wa-visible-redaction.js");
/*
 * M3.7.4 Privacy Gate — 防未脱敏闪现（hide-until-redacted）。
 * 原 visible redaction 是"DOM 出现后再脱敏"，存在短暂未脱敏窗口。
 * 本模块：含敏感的新/变化节点一出现立即 data-hx-privacy-pending（CSS visibility:hidden），
 *         同一 observer tick 内同步脱敏 text+attr，确认无残留后 release（data-hx-privacy-ready）→ 才显示。
 *         超时(默认 800ms)未完成 → HX 安全占位，绝不裸露原文。
 * 红线：Gate 只在加载/变化期间防闪烁；最终展示仍是原 DOM 就地脱敏后的内容（不是遮罩伪脱敏）。
 *       只注入 <style> + 切换 data-hx-privacy-* 属性，不创建任何含原文的内容节点。
 */
exports.GATE_STYLE_ID = "hx-privacy-gate-style";
exports.GATE_VERSION = "m3.7.4";
exports.GATE_TIMEOUT_MS = 800;
exports.GATE_ROOTS = ["#main", "#pane-side", "body"];
// 尽早注入 CSS：pending 隐藏；timeout 显示 HX 安全占位（占位不含 WhatsApp 原文）。
function installPrivacyGateStyle() {
    if (typeof document === "undefined" || !document.head)
        return false;
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    if (document.getElementById(exports.GATE_STYLE_ID)) {
        store.gateEnabled = true;
        return true;
    }
    const style = document.createElement("style"); // 仅样式，非内容节点
    style.id = exports.GATE_STYLE_ID;
    style.textContent =
        '[data-hx-privacy-pending="true"]{visibility:hidden !important;}' +
            '[data-hx-privacy-timeout="true"]{visibility:visible !important;position:relative;min-height:1em;}' +
            '[data-hx-privacy-timeout="true"] *{visibility:hidden !important;}' +
            '[data-hx-privacy-timeout="true"]::after{content:"\\6B63\\5728\\4FDD\\62A4\\9690\\79C1\\5185\\5BB9\\2026";visibility:visible !important;color:#7c8aa0;font-size:12px;}';
    document.head.appendChild(style);
    store.gateEnabled = true;
    return true;
}
function surfaceOf(el) {
    if (el.closest("#main header"))
        return "header";
    if (el.closest("#pane-side"))
        return "chat_list";
    if (el.closest('[data-testid*="participant" i]'))
        return "group_member_list";
    if (el.closest('[data-testid="drawer-right"]'))
        return "contact_profile";
    if (el.closest('[role="tooltip"],[role="menu"],[data-testid="popover"]'))
        return "tooltip_or_popover";
    if (el.closest("#main"))
        return "conversation_bubble";
    return "conversation_bubble";
}
function nodeHasSensitive(el) {
    try {
        if ((0, wa_visible_redaction_js_1.findSensitiveTextNodes)(el).length > 0)
            return true;
        if ((0, wa_visible_redaction_js_1.findSensitiveAttrTargets)(el).length > 0)
            return true;
    }
    catch { /* */ }
    return false;
}
function markPending(el, surface) {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    el.setAttribute("data-hx-privacy-pending", "true");
    el.setAttribute("data-hx-privacy-surface", surface);
    el.setAttribute("data-hx-privacy-gate-version", exports.GATE_VERSION);
    el.removeAttribute("data-hx-privacy-ready");
    if (!store.gatePendingStart)
        store.gatePendingStart = new WeakMap();
    store.gatePendingStart.set(el, Date.now());
    // 超时兜底：仍 pending 则显示安全占位，绝不裸露原文
    if (!store.gateTimers)
        store.gateTimers = new WeakMap();
    const timer = setTimeout(() => {
        if (el.getAttribute("data-hx-privacy-pending") === "true") {
            el.setAttribute("data-hx-privacy-timeout", "true");
            store.gateTimeoutCount = (store.gateTimeoutCount || 0) + 1;
            store.gatePlaceholderCount = (store.gatePlaceholderCount || 0) + 1;
        }
    }, exports.GATE_TIMEOUT_MS);
    store.gateTimers.set(el, timer);
}
function releaseReady(el) {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    let dur = 0;
    if (store.gatePendingStart && store.gatePendingStart.has(el)) {
        dur = Date.now() - (store.gatePendingStart.get(el) || 0);
        store.gatePendingStart.delete(el);
    }
    if (store.gateTimers && store.gateTimers.has(el)) {
        clearTimeout(store.gateTimers.get(el));
        store.gateTimers.delete(el);
    }
    el.removeAttribute("data-hx-privacy-pending");
    el.removeAttribute("data-hx-privacy-timeout");
    el.setAttribute("data-hx-privacy-ready", "true");
    store.gateMaxPendingMs = Math.max(store.gateMaxPendingMs || 0, dur);
    store.gateReleased = (store.gateReleased || 0) + 1;
}
// 处理一个 pending 容器：就地脱敏 text+attr，确认无残留敏感后 release；残留/异常 → 保持隐藏 + reason。
function processPendingSurface(el, surface) {
    try {
        const nodes = (0, wa_visible_redaction_js_1.findSensitiveTextNodes)(el);
        for (const n of nodes)
            (0, wa_visible_redaction_js_1.redactTextNodeInPlace)(n, surface);
        (0, wa_visible_redaction_js_1.redactAttributesInSurface)(el, surface);
        const remainingText = (0, wa_visible_redaction_js_1.findSensitiveTextNodes)(el).length;
        const remainingAttr = (0, wa_visible_redaction_js_1.findSensitiveAttrTargets)(el).length;
        if (remainingText === 0 && remainingAttr === 0) {
            releaseReady(el);
            return { ready: true };
        }
        return { ready: false, reason: "sensitive_remaining" }; // 保持 pending(隐藏)，不裸露
    }
    catch (e) {
        return { ready: false, reason: String(e) };
    }
}
// 对一个新增/变化节点执行 gate：含敏感才隐藏→脱敏→显示（防闪现）。
function gateNode(el) {
    if (!el || el.nodeType !== 1)
        return false;
    if ((0, wa_visible_redaction_js_1.isSkippableParent)(el))
        return false;
    if (el.getAttribute && el.getAttribute("data-hx-privacy-ready") === "true")
        return false;
    if (!nodeHasSensitive(el))
        return false; // 非敏感不 gate，避免无谓闪烁
    const surface = surfaceOf(el);
    markPending(el, surface); // 先隐藏（在浏览器 paint 前）
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    store.gateLeakPrevented = (store.gateLeakPrevented || 0) + 1;
    processPendingSurface(el, surface); // 同步脱敏 + release
    return true;
}
// 立即(无 debounce) gate observer：新增节点一出现就 hide-until-redacted。
function startPrivacyGateObserver() {
    if (typeof MutationObserver === "undefined")
        return false;
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    if (store.gateObserver)
        return true;
    const targets = [];
    for (const s of exports.GATE_ROOTS) {
        const el = document.querySelector(s);
        if (el && targets.indexOf(el) < 0)
            targets.push(el);
    }
    if (!targets.length)
        return false;
    const obs = new MutationObserver((mutations) => {
        for (const m of mutations) {
            m.addedNodes.forEach((n) => {
                if (n.nodeType !== 1)
                    return;
                const el = n;
                try {
                    gateNode(el);
                    // 子树内的敏感容器也 gate（如新挂载的 drawer 内部）
                    if (el.querySelectorAll) {
                        const inner = el.querySelectorAll('[data-testid="msg-container"],[data-testid="cell-frame-container"],[role="tooltip"],[role="menu"]');
                        inner.forEach((c) => gateNode(c));
                    }
                }
                catch { /* 单节点失败不影响其它 */ }
            });
        }
    });
    for (const t of targets)
        obs.observe(t, { childList: true, subtree: true });
    store.gateObserver = obs;
    return true;
}
function stopPrivacyGateObserver() {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    if (store.gateObserver) {
        store.gateObserver.disconnect();
        store.gateObserver = null;
    }
}
// 事件级防护：在 pending surface 上阻止 hover tooltip / 右键菜单（防原文经交互泄露）。
function installGateEventGuards() {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    if (store.gateMouseHandler)
        return true;
    const block = (e) => {
        try {
            const t = e.target;
            if (t && t.closest && t.closest('[data-hx-privacy-pending="true"]')) {
                e.preventDefault();
                e.stopPropagation();
            }
        }
        catch { /* */ }
    };
    const mouse = block;
    const ctx = block;
    document.addEventListener("mouseover", mouse, true);
    document.addEventListener("pointerover", mouse, true);
    document.addEventListener("focusin", mouse, true);
    document.addEventListener("contextmenu", ctx, true);
    store.gateMouseHandler = mouse;
    store.gateContextHandler = ctx;
    return true;
}
function uninstallGateEventGuards() {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    if (store.gateMouseHandler) {
        document.removeEventListener("mouseover", store.gateMouseHandler, true);
        document.removeEventListener("pointerover", store.gateMouseHandler, true);
        document.removeEventListener("focusin", store.gateMouseHandler, true);
        store.gateMouseHandler = null;
    }
    if (store.gateContextHandler) {
        document.removeEventListener("contextmenu", store.gateContextHandler, true);
        store.gateContextHandler = null;
    }
}
function getPrivacyGateStatus() {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    return {
        privacy_gate_enabled: !!store.gateEnabled,
        gate_observer_running: !!store.gateObserver,
        pending_surface_count: document.querySelectorAll('[data-hx-privacy-pending="true"]').length,
        ready_surface_count: document.querySelectorAll('[data-hx-privacy-ready="true"]').length,
        max_pending_duration_ms: store.gateMaxPendingMs || 0,
        sensitive_leak_prevented_count: store.gateLeakPrevented || 0,
        pending_timeout_count: store.gateTimeoutCount || 0,
        safe_placeholder_used_count: store.gatePlaceholderCount || 0,
        event_guards_installed: !!store.gateMouseHandler
    };
}
// 关闭 Gate：停 observer、卸事件守卫、移除 style、清所有 data-hx-privacy-* 标记。
function uninstallPrivacyGate() {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    stopPrivacyGateObserver();
    uninstallGateEventGuards();
    const style = document.getElementById(exports.GATE_STYLE_ID);
    if (style && style.parentNode)
        style.parentNode.removeChild(style);
    let cleared = 0;
    document.querySelectorAll('[data-hx-privacy-pending],[data-hx-privacy-ready],[data-hx-privacy-timeout],[data-hx-privacy-surface]').forEach((el) => {
        el.removeAttribute("data-hx-privacy-pending");
        el.removeAttribute("data-hx-privacy-ready");
        el.removeAttribute("data-hx-privacy-timeout");
        el.removeAttribute("data-hx-privacy-surface");
        el.removeAttribute("data-hx-privacy-gate-version");
        cleared++;
    });
    store.gateEnabled = false;
    return cleared;
}
// 初次启用：注入样式 + 对已存在的敏感容器先 gate + 启动 observer + 事件守卫。
function installPrivacyGate() {
    installPrivacyGateStyle();
    // 对当前已存在的敏感 surface 容器先 gate（首屏防闪）
    let initial = 0;
    for (const sel of ['#main [data-testid="msg-container"]', '#pane-side [data-testid="cell-frame-container"]', '[data-testid="drawer-right"]', "#main header"]) {
        document.querySelectorAll(sel).forEach((el) => { if (gateNode(el))
            initial++; });
    }
    startPrivacyGateObserver();
    installGateEventGuards();
    return { installed: true, initial_gated: initial };
}
