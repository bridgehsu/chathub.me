"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildSurfaceSamplingInjection = buildSurfaceSamplingInjection;
const redaction_js_1 = require("./redaction.js");
function waSurfaceSampling(redactFn) {
    const SURFACES = [
        { type: "conversation_bubble", roots: ['#main [data-testid="conversation-panel-messages"]', "#main"] },
        { type: "chat_list", roots: ["#pane-side", '[data-testid="chat-list"]'] },
        { type: "header", roots: ["#main header"] },
        { type: "contact_profile", roots: ['[data-testid="drawer-right"]', '[data-testid="contact-info-drawer"]', 'section[data-testid*="contact" i]', 'div[data-testid*="contact-info" i]'] },
        { type: "group_profile", roots: ['[data-testid="group-info-drawer"]', 'div[data-testid*="group-info" i]', 'section[data-testid*="group" i]'] },
        { type: "group_member_list", roots: ['[data-testid*="participant" i]', 'div[data-testid*="member" i]', '[aria-label*="participant" i]'] },
        { type: "search_results", roots: ['[data-testid="search-results"]', 'div[data-testid*="search" i] [role="grid"]', '[aria-label*="Search results" i]'] },
        { type: "tooltip_or_popover", roots: ['[role="tooltip"]', '[role="menu"]', 'div[data-testid*="menu" i]', '[data-testid="popover"]'] }
    ];
    const isSkippable = (el) => {
        if (!el)
            return true;
        const tag = el.tagName ? el.tagName.toLowerCase() : "";
        if (["script", "style", "svg", "canvas", "noscript"].includes(tag))
            return true;
        if (el.closest("footer"))
            return true; // 输入区
        if (el.closest('[contenteditable="true"]'))
            return true; // 输入框
        if (el.closest('[data-testid="send"]') || el.closest('span[data-icon="send"]'))
            return true; // 发送按钮
        return false;
    };
    const sampleRoot = (root) => {
        let candidate = 0, sensitive = 0;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode: (n) => {
                const v = (n.nodeValue || "").trim();
                if (!v)
                    return NodeFilter.FILTER_REJECT;
                if (isSkippable(n.parentElement))
                    return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        let node;
        while ((node = walker.nextNode())) {
            candidate++;
            const v = node.nodeValue || "";
            try {
                if (redactFn(v).redacted !== v)
                    sensitive++;
            }
            catch { /* skip */ }
        }
        return { candidate, sensitive };
    };
    // 在一组容器（多 selector fallback）内统计文本节点候选/敏感数；按节点去重。仅计数，不存文本。
    const sampleWithin = (root, selectors) => {
        const seen = new Set();
        let candidate = 0, sensitive = 0, containerHits = 0;
        let hitSel = "";
        const hitSummary = {};
        for (const sel of selectors) {
            let nodes = [];
            try {
                nodes = Array.from(root.querySelectorAll(sel));
            }
            catch {
                hitSummary[sel] = -1;
                continue;
            }
            hitSummary[sel] = nodes.length;
            if (nodes.length && !hitSel)
                hitSel = sel;
            containerHits += nodes.length;
            for (const container of nodes) {
                const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
                    acceptNode: (n) => {
                        const v = (n.nodeValue || "").trim();
                        if (!v)
                            return NodeFilter.FILTER_REJECT;
                        if (isSkippable(n.parentElement))
                            return NodeFilter.FILTER_REJECT;
                        return NodeFilter.FILTER_ACCEPT;
                    }
                });
                let node;
                while ((node = walker.nextNode())) {
                    if (seen.has(node))
                        continue;
                    seen.add(node);
                    candidate++;
                    const v = node.nodeValue || "";
                    try {
                        if (redactFn(v).redacted !== v)
                            sensitive++;
                    }
                    catch { /* skip */ }
                }
            }
        }
        return { container_count: containerHits, candidate, sensitive, hit_selector: hitSel, selector_hit_summary: hitSummary };
    };
    // 聊天列表细分：把每行「联系人名/标题」与「消息预览(最后一条消息)」分开统计。
    const chatListBreakdown = (root) => {
        const TITLE_SELECTORS = ['[data-testid="cell-frame-title"]', 'span[dir="auto"][title]', 'div[role="gridcell"] span[title]'];
        const PREVIEW_SELECTORS = ['[data-testid="last-msg-status"]', '[data-testid="cell-frame-secondary"]', 'span[data-testid*="last-msg" i]', 'div[role="gridcell"] span[dir="ltr"]'];
        return {
            title: sampleWithin(root, TITLE_SELECTORS),
            message_preview: sampleWithin(root, PREVIEW_SELECTORS)
        };
    };
    const surfaces = [];
    const unavailable = [];
    for (const s of SURFACES) {
        let root = null;
        let hitSel = "";
        const hitSummary = {};
        for (const sel of s.roots) {
            let n = 0;
            try {
                n = document.querySelectorAll(sel).length;
            }
            catch {
                n = -1;
            }
            hitSummary[sel] = n;
            if (!root && n > 0) {
                root = document.querySelector(sel);
                hitSel = sel;
            }
        }
        if (!root) {
            unavailable.push(s.type);
            continue;
        }
        const counts = sampleRoot(root);
        const entry = {
            surface_type: s.type,
            root_selector_hit: true,
            root_selector: hitSel,
            candidate_text_node_count: counts.candidate,
            sensitive_candidate_count: counts.sensitive,
            selector_hit_summary: hitSummary,
            warnings: counts.candidate === 0 ? ["no_text_nodes"] : [],
            errors: [],
            no_dom_mutation_confirmed: true,
            no_chat_text_logged: true
        };
        if (s.type === "chat_list") {
            // 细分：联系人名 vs 消息预览（新消息预览未脱敏的证据）。仍仅计数。
            try {
                entry.breakdown = chatListBreakdown(root);
            }
            catch (e) {
                entry.breakdown_error = String(e);
            }
        }
        surfaces.push(entry);
    }
    const loaded = !!document.querySelector("#pane-side") || !!document.querySelector('[data-testid="chat-list"]');
    return {
        timestamp: new Date().toISOString(),
        url_host: location.host,
        whatsapp_loaded: loaded,
        active_conversation_detected: !!document.querySelector("#main"),
        surfaces,
        unavailable_surfaces: unavailable,
        skipped_surfaces: [],
        no_dom_mutation_confirmed: true,
        no_send_action_confirmed: true,
        no_chat_text_logged: true,
        evidence_scope: "json_only"
    };
}
function buildSurfaceSamplingInjection() {
    return "(function(){var redactText=" + redaction_js_1.redactText.toString() + ";return (" + waSurfaceSampling.toString() + ")(redactText);})()";
}
