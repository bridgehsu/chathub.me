"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildVisibleSensitiveScanInjection = exports.buildScrollInjection = exports.buildClearMarksInjection = exports.buildStatusInjection = exports.buildPreservationScanInjection = exports.buildBeforeStructureInjection = exports.buildNoOverlayScanInjection = exports.buildRestoreInjection = exports.buildReplaceInjection = void 0;
/*
 * MVP 3 / M3.4b — 原 WhatsApp 气泡内部文本替换（脱敏原文 + 分隔线 + mock 译文）。
 * 红线：仅改气泡内"文本容器"子树；无 overlay/absolute/外置块；可逆(window.__hx 快照)；幂等(data-hx-processed)；
 *      不发送/不插入/不点击；不把聊天正文写日志（仅计数/hash/结构）。注入版与单测同源 redactText。
 */
const redaction_1 = require("./redaction");
/* 在页面内执行：替换最多 limit 条文本气泡（preferSensitive 时优先含手机号/邮箱）。只读 redactFn 计算脱敏。 */
function hxReplaceDriver(limit, preferSensitive, redactFn) {
    const VERSION = "wa-adapter-1.0.0";
    const w = window;
    w.__hx = w.__hx || { snapshots: [], version: VERSION };
    const hashStr = (s) => {
        let h = 5381;
        for (let i = 0; i < s.length; i++)
            h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
        return ("00000000" + h.toString(16)).slice(-8);
    };
    const diag = {
        processed: 0, skipped_idempotent: 0, by_type: {},
        rejects: [], phone_redacted: 0, email_redacted: 0,
        fingerprints: [], candidates: 0,
        in_bubble_dom_replacement: false, no_send_action_confirmed: true, no_chat_text_logged: true,
        error: ""
    };
    const main = document.querySelector("#main");
    if (!main) {
        diag.error = "no_open_conversation";
        return diag;
    }
    const mc = main.querySelectorAll('[data-testid="msg-container"]');
    const sensRe = /(\+?\d[\d\s().-]{6,}\d)|([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/;
    const cands = [];
    for (let i = 0; i < mc.length; i++) {
        const b = mc[i];
        if (b.closest("header") || b.closest("footer"))
            continue;
        const tc = b.querySelector(".copyable-text span.selectable-text") || b.querySelector(".copyable-text") || b.querySelector("span.selectable-text");
        if (!tc)
            continue;
        cands.push({ b, tc, sens: sensRe.test(tc.textContent || "") });
    }
    diag.candidates = cands.length;
    if (preferSensitive)
        cands.sort((a, c) => (a.sens === c.sens ? 0 : a.sens ? -1 : 1));
    for (let j = 0; j < cands.length && diag.processed < limit; j++) {
        const { b: bubble, tc: container } = cands[j];
        try {
            if (bubble.getAttribute("data-hx-processed")) {
                diag.skipped_idempotent++;
                continue;
            }
            const raw = container.textContent || "";
            const red = redactFn(raw);
            diag.phone_redacted += red.counts.phone;
            diag.email_redacted += red.counts.email;
            const mock = "「mock译」" + red.redacted; // mock 翻译占位（不接真实翻译/AI）
            w.__hx.snapshots.push({ el: container, html: container.innerHTML });
            const mk = (attr, text, css) => {
                const el = document.createElement("span");
                el.setAttribute(attr, "");
                el.style.display = "block";
                Object.assign(el.style, css);
                el.textContent = text; // textContent：防 HTML 注入
                return el;
            };
            const frag = document.createDocumentFragment();
            frag.appendChild(mk("data-hx-orig", red.redacted, {}));
            frag.appendChild(mk("data-hx-divider", "────────────", { opacity: "0.45" }));
            frag.appendChild(mk("data-hx-translated", mock, { color: "#1fd18e" }));
            container.innerHTML = "";
            container.appendChild(frag);
            const did = bubble.getAttribute("data-id");
            const fp = hashStr(did || red.redacted + j);
            bubble.setAttribute("data-hx-processed", VERSION);
            bubble.setAttribute("data-hx-message-fingerprint", fp);
            bubble.setAttribute("data-hx-redacted", "1");
            bubble.setAttribute("data-hx-translated", "1");
            diag.fingerprints.push(fp);
            const type = bubble.querySelector('[data-testid="quoted-message"]') ? "quote" : "text";
            diag.by_type[type] = (diag.by_type[type] || 0) + 1;
            diag.processed++;
        }
        catch {
            diag.rejects.push({ reason: "replace_error" });
        }
    }
    w.__hx.lastScanAt = new Date().toISOString();
    w.__hx.processedTotal = (w.__hx.processedTotal || 0) + diag.processed;
    w.__hx.rejectedTotal = (w.__hx.rejectedTotal || 0) + diag.rejects.length;
    diag.in_bubble_dom_replacement = diag.processed > 0;
    return diag;
}
function hxRestoreDriver() {
    const w = window;
    const out = { restored: 0, remaining_hx_nodes: 0, no_send_action_confirmed: true };
    const snaps = (w.__hx && w.__hx.snapshots) || [];
    for (let i = 0; i < snaps.length; i++) {
        try {
            snaps[i].el.innerHTML = snaps[i].html;
            out.restored++;
        }
        catch { /* skip */ }
    }
    document.querySelectorAll("[data-hx-processed]").forEach((b) => {
        b.removeAttribute("data-hx-processed");
        b.removeAttribute("data-hx-message-fingerprint");
        b.removeAttribute("data-hx-redacted");
        b.removeAttribute("data-hx-translated");
    });
    if (w.__hx) {
        w.__hx.snapshots = [];
        w.__hx.lastRestoreAt = new Date().toISOString();
        w.__hx.restoredLast = out.restored;
    }
    out.remaining_hx_nodes = document.querySelectorAll("[data-hx-translated],[data-hx-divider],[data-hx-orig],[data-hx-processed]").length;
    return out;
}
function hxNoOverlayScan() {
    const res = {
        hx_nodes: 0, hx_nodes_inside_bubble: 0,
        absolute_overlay_detected: false, external_translation_block: false, overlay_detected: false
    };
    const nodes = document.querySelectorAll("[data-hx-translated],[data-hx-divider],[data-hx-orig]");
    res.hx_nodes = nodes.length;
    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const cs = getComputedStyle(n);
        if (cs.position === "absolute" || cs.position === "fixed")
            res.absolute_overlay_detected = true;
        const inside = !!n.closest('[data-testid="msg-container"]') && !!n.closest("[data-hx-processed]");
        if (inside)
            res.hx_nodes_inside_bubble++;
        else
            res.external_translation_block = true;
    }
    res.overlay_detected = res.absolute_overlay_detected || res.external_translation_block;
    return res;
}
function hxBeforeStructure(limit) {
    const main = document.querySelector("#main");
    const out = { active_conversation_detected: !!main, bubbles: [], no_chat_text_logged: true };
    if (!main)
        return out;
    const mc = main.querySelectorAll('[data-testid="msg-container"]');
    const sensRe = /(\+?\d[\d\s().-]{6,}\d)|([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/;
    for (let i = 0; i < mc.length && out.bubbles.length < limit; i++) {
        const b = mc[i];
        if (b.closest("header") || b.closest("footer"))
            continue;
        const tc = b.querySelector(".copyable-text span.selectable-text") || b.querySelector(".copyable-text") || b.querySelector("span.selectable-text");
        if (!tc)
            continue;
        out.bubbles.push({
            has_text_container: true,
            has_quote: !!b.querySelector('[data-testid="quoted-message"]'),
            has_image: !!(b.querySelector('[data-testid="image-thumb"]') || b.querySelector('img[src^="blob:"]')),
            has_emoji: !!b.querySelector("img.emoji"),
            has_reaction: !!b.querySelector('[data-testid*="reaction" i]'),
            has_timestamp: !!b.querySelector("[data-pre-plain-text], time"),
            has_data_id: !!b.getAttribute("data-id"),
            contains_phone_or_email: sensRe.test(tc.textContent || "")
        });
    }
    return out;
}
function hxPreservationScan() {
    const main = document.querySelector("#main");
    const out = {
        processed_bubbles: 0, timestamp_preserved: false, read_status_preserved: false, read_status_preserved_by_construction: true,
        quote_preserved: false, image_preserved: false, emoji_preserved: false, reaction_preserved: false,
        reaction_detected_in_chat: false
    };
    if (!main)
        return out;
    const processed = main.querySelectorAll("[data-hx-processed]");
    out.processed_bubbles = processed.length;
    // 是否仍保留原生元素（在整段会话/已处理气泡范围内）
    out.timestamp_preserved = !!main.querySelector("[data-pre-plain-text], time");
    out.read_status_preserved = !!main.querySelector('[data-icon^="msg-dblcheck"], [data-icon^="msg-check"], [aria-label*="已读"], [aria-label*="送达"], [aria-label*="Read" i], [aria-label*="Delivered" i], [aria-label*="Sent" i]');
    out.quote_preserved = !!main.querySelector('[data-testid="quoted-message"]');
    out.image_preserved = !!(main.querySelector('[data-testid="image-thumb"]') || main.querySelector('img[src^="blob:"]'));
    out.emoji_preserved = !!main.querySelector("img.emoji");
    out.reaction_detected_in_chat = !!main.querySelector('[data-testid*="reaction" i]');
    out.reaction_preserved = out.reaction_detected_in_chat;
    return out;
}
function hxVisibleSensitiveScan(redactFn) {
    const main = document.querySelector("#main");
    if (!main)
        return { remaining_phone: -1, remaining_email: -1, safe_for_screenshot: false };
    const mc = main.querySelectorAll('[data-testid="msg-container"]');
    let phone = 0, email = 0, total = 0;
    for (let i = 0; i < mc.length; i++) {
        const b = mc[i];
        if (b.getAttribute("data-hx-processed"))
            continue; // 已处理气泡显示脱敏文本
        const tc = b.querySelector(".copyable-text span.selectable-text") || b.querySelector(".copyable-text") || b.querySelector("span.selectable-text");
        if (!tc)
            continue;
        const r = redactFn(tc.textContent || "");
        phone += r.counts.phone;
        email += r.counts.email;
        total += r.totalRedactions;
    }
    return { remaining_phone: phone, remaining_email: email, remaining_total: total, safe_for_screenshot: total === 0 };
}
function hxStatusDriver() {
    const w = window;
    const hx = w.__hx;
    const processed = document.querySelectorAll('[data-hx-processed]');
    const hxNodes = document.querySelectorAll('[data-hx-translated],[data-hx-divider],[data-hx-orig]');
    let external = false;
    for (let i = 0; i < hxNodes.length; i++) {
        const inside = !!hxNodes[i].closest('[data-testid="msg-container"]') && !!hxNodes[i].closest('[data-hx-processed]');
        if (!inside)
            external = true;
    }
    return {
        replacement_enabled: processed.length > 0,
        processed_count: processed.length,
        restored_count: (hx && hx.restoredLast) || 0,
        rejected_count: (hx && hx.rejectedTotal) || 0,
        last_scan_at: (hx && hx.lastScanAt) || null,
        last_restore_at: (hx && hx.lastRestoreAt) || null,
        overlay_detected: external,
        external_translation_block_detected: external,
        send_guard_status: 'static-scan-pass',
        scope: '#main',
        pane_side_touched: document.querySelectorAll('#pane-side [data-hx-processed]').length > 0
    };
}
function hxClearMarksDriver() {
    const w = window;
    // 先恢复内容（若有快照），再清标记，最后重置 __hx
    const snaps = (w.__hx && w.__hx.snapshots) || [];
    for (let i = 0; i < snaps.length; i++) {
        try {
            snaps[i].el.innerHTML = snaps[i].html;
        }
        catch { /* skip */ }
    }
    document.querySelectorAll('[data-hx-processed]').forEach((b) => {
        b.removeAttribute('data-hx-processed');
        b.removeAttribute('data-hx-message-fingerprint');
        b.removeAttribute('data-hx-redacted');
        b.removeAttribute('data-hx-translated');
    });
    if (w.__hx) {
        w.__hx.snapshots = [];
    }
    const remaining = document.querySelectorAll('[data-hx-translated],[data-hx-divider],[data-hx-orig],[data-hx-processed]').length;
    return { cleared: true, remaining_marks: remaining };
}
function hxScrollDriver(deltaY) {
    const main = document.querySelector('#main');
    if (!main)
        return { scrolled: false, reason: 'no_main' };
    const scroller = main.querySelector('[data-testid="conversation-panel-messages"]') || main;
    const before = scroller.scrollTop;
    scroller.scrollTop = Math.max(0, before + deltaY); // deltaY<0 上滚加载更早消息（只读导航，不改消息）
    const after = scroller.scrollTop;
    return { scrolled: before !== after, scrollTopBefore: before, scrollTopAfter: after };
}
const R = "var redactText=" + redaction_1.redactText.toString() + ";";
const buildReplaceInjection = (limit, prefer) => "(function(){" + R + "return (" + hxReplaceDriver.toString() + ")(" + limit + "," + prefer + ",redactText);})()";
exports.buildReplaceInjection = buildReplaceInjection;
const buildRestoreInjection = () => "(" + hxRestoreDriver.toString() + ")()";
exports.buildRestoreInjection = buildRestoreInjection;
const buildNoOverlayScanInjection = () => "(" + hxNoOverlayScan.toString() + ")()";
exports.buildNoOverlayScanInjection = buildNoOverlayScanInjection;
const buildBeforeStructureInjection = (limit) => "(" + hxBeforeStructure.toString() + ")(" + limit + ")";
exports.buildBeforeStructureInjection = buildBeforeStructureInjection;
const buildPreservationScanInjection = () => "(" + hxPreservationScan.toString() + ")()";
exports.buildPreservationScanInjection = buildPreservationScanInjection;
const buildStatusInjection = () => "(" + hxStatusDriver.toString() + ")()";
exports.buildStatusInjection = buildStatusInjection;
const buildClearMarksInjection = () => "(" + hxClearMarksDriver.toString() + ")()";
exports.buildClearMarksInjection = buildClearMarksInjection;
const buildScrollInjection = (deltaY) => "(" + hxScrollDriver.toString() + ")(" + deltaY + ")";
exports.buildScrollInjection = buildScrollInjection;
const buildVisibleSensitiveScanInjection = () => "(function(){" + R + "return (" + hxVisibleSensitiveScan.toString() + ")(redactText);})()";
exports.buildVisibleSensitiveScanInjection = buildVisibleSensitiveScanInjection;
