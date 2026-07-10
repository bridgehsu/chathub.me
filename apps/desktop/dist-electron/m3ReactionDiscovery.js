"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.waReactionDiscovery = waReactionDiscovery;
exports.buildReactionDiscoveryInjection = buildReactionDiscoveryInjection;
function waReactionDiscovery(doc = document) {
    const main = doc.querySelector("#main");
    const result = {
        active_conversation_detected: !!main, probes: {}, emoji_in_main_count: 0,
        reaction_like_signatures: [], suggested_selectors: [], reaction_detected: false,
        reason: "", no_dom_mutation_confirmed: true, no_send_action_confirmed: true, no_chat_text_logged: true
    };
    if (!main) {
        result.reason = "no_open_conversation";
        return result;
    }
    const probes = [
        '[data-testid*="reaction" i]', '[data-testid*="react" i]',
        '[aria-label*="reaction" i]', '[aria-label*="react" i]', '[aria-label*="回应"]',
        '[class*="reaction" i]', "button img.emoji", '[role="button"] img.emoji',
        '[data-testid="msg-reaction"]', '[data-testid="reactions"]'
    ];
    probes.forEach((s) => { let n = 0; try {
        n = main.querySelectorAll(s).length;
    }
    catch {
        n = -1;
    } result.probes[s] = n; });
    const emojis = main.querySelectorAll("img.emoji, img[data-plain-text]");
    result.emoji_in_main_count = emojis.length;
    const sigOf = (el, nearDigit) => {
        const cls = (el.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean);
        const aria = el.getAttribute("aria-label") || "";
        return {
            tag: el.tagName.toLowerCase(), role: el.getAttribute("role") || "", testid: el.getAttribute("data-testid") || "",
            classTokens: cls.length, classSample: cls.slice(0, 4),
            hasAriaLabel: !!aria, ariaReact: /react|reaction|回应/i.test(aria), nearDigit
        };
    };
    const seen = {};
    const sigs = [];
    for (let i = 0; i < emojis.length && sigs.length < 8; i++) {
        let node = emojis[i];
        for (let d = 0; d < 4 && node; d++) {
            node = node.parentElement;
            if (!node)
                break;
            const testid = node.getAttribute("data-testid") || "";
            const aria = node.getAttribute("aria-label") || "";
            const role = node.getAttribute("role") || "";
            const nearDigit = /\d/.test((node.textContent || "").slice(0, 12)); // 仅判断是否有计数数字，不存文本
            if (/react/i.test(testid) || /react|reaction|回应/i.test(aria) || (role === "button" && node.querySelector("img.emoji"))) {
                const s = sigOf(node, nearDigit);
                const key = s.tag + "|" + s.role + "|" + s.testid + "|" + s.classSample.join(",");
                if (!seen[key]) {
                    seen[key] = 1;
                    sigs.push(s);
                }
                break;
            }
        }
    }
    result.reaction_like_signatures = sigs;
    const suggested = [];
    Object.keys(result.probes).forEach((s) => { if (result.probes[s] > 0)
        suggested.push(s); });
    sigs.forEach((s) => { if (s.testid)
        suggested.push('[data-testid="' + s.testid + '"]'); });
    result.suggested_selectors = suggested.filter((v, i, a) => a.indexOf(v) === i);
    result.reaction_detected = result.suggested_selectors.length > 0 || sigs.length > 0;
    result.reason = result.reaction_detected ? "candidates_found" : "no_reaction_markup_found";
    return result;
}
function buildReactionDiscoveryInjection() {
    return "(" + waReactionDiscovery.toString() + ")(document)";
}
