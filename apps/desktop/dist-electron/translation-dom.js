"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildTranslationDomStatusInjection = exports.buildRestoreTranslationInjection = exports.buildApplyTranslationResultsInjection = exports.buildCollectTranslationTargetsInjection = void 0;
const redaction_1 = require("./redaction");
function stableHash(input) {
    let h = 5381;
    for (let i = 0; i < input.length; i++)
        h = ((h << 5) + h + input.charCodeAt(i)) >>> 0;
    return ("00000000" + h.toString(16)).slice(-8);
}
function isEmojiOnlyText(value) {
    const compact = value.replace(/\s+/g, "");
    if (!compact)
        return false;
    const withoutEmoji = compact.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\uFE0F\u200D]/gu, "");
    return withoutEmoji.length === 0;
}
function mediaKindForBubble(bubble) {
    if (bubble.querySelector('[data-testid="image-thumb"], img[src^="blob:"], [data-testid="media-content"]'))
        return "image";
    if (bubble.querySelector('audio, [data-testid="audio-player"], [data-icon="audio-play"], [aria-label*="Voice"], [aria-label*="语音"]'))
        return "audio";
    return null;
}
function ensureMediaTranslationButton(bubble) {
    const kind = mediaKindForBubble(bubble);
    if (!kind)
        return false;
    if (bubble.querySelector("[data-hx-media-translate-button]"))
        return true;
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("data-hx-media-translate-button", kind);
    button.setAttribute("data-hx-media-kind", kind);
    button.style.display = "inline-flex";
    button.style.alignItems = "center";
    button.style.gap = "6px";
    button.style.marginTop = "8px";
    button.style.padding = "8px 12px";
    button.style.border = "0";
    button.style.borderRadius = "6px";
    button.style.background = "#2563eb";
    button.style.color = "#fff";
    button.style.font = "600 14px/1.2 system-ui,-apple-system,sans-serif";
    button.textContent = kind === "image" ? "点击翻译图片" : "点击翻译语音";
    button.addEventListener("click", () => {
        bubble.setAttribute("data-hx-media-translation-requested", kind);
    });
    const mount = bubble.querySelector(".copyable-text") || bubble.querySelector('[data-testid="image-thumb"], [data-testid="audio-player"]')?.parentElement || bubble;
    mount.appendChild(button);
    return true;
}
function targetDriver(opts, redactFn) {
    const main = document.querySelector("#main");
    const out = {
        requested: 0,
        skipped: 0,
        targets: [],
        scope_main_only: true,
        pane_side_touched: false,
        no_chat_text_logged: true,
        no_dom_html_logged: true
    };
    if (!main)
        return out;
    const conversationHash = "conv_hash_" + stableHash((main.getAttribute("data-id") || main.getAttribute("aria-label") || "main").slice(0, 64));
    const nodes = main.querySelectorAll('[data-testid="msg-container"]');
    for (let i = 0; i < nodes.length && out.targets.length < opts.limit; i++) {
        const bubble = nodes[i];
        const state = bubble.getAttribute("data-hx-translation-state");
        const manualRetryRequested = bubble.getAttribute("data-hx-retranslate-requested") === "1";
        if (state && !manualRetryRequested) {
            out.skipped++;
            continue;
        }
        if (bubble.closest("#pane-side") || bubble.closest("header") || bubble.closest("footer")) {
            out.skipped++;
            continue;
        }
        const locked = !!bubble.closest("[data-hx-chat-locked], [data-hx-recentdlp-locked]") || bubble.getAttribute("data-hx-locked") === "1";
        const hasMediaButton = ensureMediaTranslationButton(bubble);
        if (manualRetryRequested) {
            bubble.querySelectorAll("[data-hx-translation-divider],[data-hx-translated],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence]").forEach((n) => n.remove());
        }
        const quoteSelectors = '[data-testid="quoted-message"],[data-testid="quoted-mention"],.quoted-mention,[aria-label*="Quoted"],[aria-label*="引用"]';
        const visibleText = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();
        const firstReadable = (root) => {
            const readableSelector = "span.selectable-text,.selectable-text,[dir='auto'],[dir='ltr'],[dir='rtl'],span,div";
            const candidates = Array.from(root.querySelectorAll(readableSelector));
            const readableLeaves = [];
            for (const candidate of candidates) {
                if (candidate.closest("[data-hx-translated],[data-hx-translation-divider],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence]"))
                    continue;
                const text = visibleText(candidate);
                if (!text)
                    continue;
                const hasReadableChild = Array.from(candidate.querySelectorAll(readableSelector)).some((child) => child !== candidate && !!visibleText(child));
                if (!hasReadableChild)
                    readableLeaves.push(candidate);
            }
            readableLeaves.sort((a, b) => visibleText(b).length - visibleText(a).length);
            if (readableLeaves[0])
                return readableLeaves[0];
            return visibleText(root) ? root : null;
        };
        const segments = [];
        const quoteRoots = Array.from(bubble.querySelectorAll(quoteSelectors));
        for (const quoteRoot of quoteRoots) {
            const quoteText = firstReadable(quoteRoot);
            const quote = visibleText(quoteText);
            if (quoteText && quote && !isEmojiOnlyText(quote) && !segments.some((s) => s.mountContainer === quoteRoot)) {
                segments.push({ kind: "quote", textContainer: quoteText, mountContainer: quoteRoot });
            }
        }
        const bodyCandidates = [
            ...Array.from(bubble.querySelectorAll(".copyable-text span.selectable-text,span.selectable-text,.selectable-text,[dir='auto'],[dir='ltr'],[dir='rtl']")),
            ...Array.from(bubble.querySelectorAll(".copyable-text"))
        ];
        for (const candidate of bodyCandidates) {
            if (candidate.closest(quoteSelectors))
                continue;
            if (candidate.querySelector(quoteSelectors))
                continue;
            if (candidate.closest("[data-hx-translated],[data-hx-translation-divider],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence]"))
                continue;
            const text = visibleText(candidate);
            if (text && !isEmojiOnlyText(text)) {
                segments.push({ kind: "body", textContainer: candidate, mountContainer: candidate });
                break;
            }
        }
        if (!segments.length || locked) {
            if (!hasMediaButton)
                out.skipped++;
            continue;
        }
        for (let segmentIndex = 0; segmentIndex < segments.length && out.targets.length < opts.limit; segmentIndex++) {
            const segment = segments[segmentIndex];
            const redacted = redactFn(segment.textContainer.textContent || "");
            if (isEmojiOnlyText(redacted.redacted)) {
                out.skipped++;
                continue;
            }
            const fp = "msg_hash_" + stableHash((bubble.getAttribute("data-id") || redacted.redacted + ":" + i) + ":" + segment.kind + ":" + segmentIndex);
            const trace = "trace_" + fp + "_" + stableHash(opts.targetLang + ":" + (opts.sourceLang || "auto") + ":" + segment.kind);
            segment.mountContainer.setAttribute("data-hx-translation-trace-id", trace);
            segment.mountContainer.setAttribute("data-hx-translation-segment", segment.kind);
            bubble.setAttribute("data-hx-message-fingerprint", fp);
            bubble.setAttribute("data-hx-translation-state", "pending");
            out.targets.push({
                trace_id: trace,
                redacted_text: redacted.redacted,
                target_lang: opts.targetLang,
                source_lang: opts.sourceLang,
                conversation_fingerprint_hash: conversationHash,
                message_fingerprint_hash: fp,
                redacted_char_count: redacted.redacted.length,
                unsafe: false,
                locked,
                segment: segment.kind
            });
            out.requested++;
        }
        if (manualRetryRequested)
            bubble.removeAttribute("data-hx-retranslate-requested");
    }
    out.pane_side_touched = document.querySelectorAll("#pane-side [data-hx-translation-state]").length > 0;
    return out;
}
function removeExistingTranslation(container) {
    container.querySelectorAll("[data-hx-translation-divider],[data-hx-translated],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence]").forEach((n) => n.remove());
}
function appendTranslationDivider(container) {
    const divider = document.createElement("span");
    divider.setAttribute("data-hx-translation-divider", "");
    divider.style.display = "block";
    divider.style.height = "0";
    divider.style.borderTop = "1px solid rgba(255, 255, 255, 0.38)";
    divider.style.margin = "7px 0 6px";
    divider.style.opacity = "0.85";
    container.appendChild(divider);
}
function isUserReadingHistory(main) {
    const panel = (main.querySelector('[data-testid="conversation-panel-messages"]') || main);
    if (!panel || !panel.clientHeight)
        return false;
    const distanceFromBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight;
    return distanceFromBottom > Math.max(180, panel.clientHeight * 0.3);
}
function scrollMainToLatestMessage(main) {
    if (main.getAttribute("data-hx-translation-auto-scroll-done") === "1")
        return false;
    main.setAttribute("data-hx-translation-auto-scroll-done", "1");
    if (isUserReadingHistory(main))
        return false;
    const latest = Array.from(main.querySelectorAll('[data-testid="msg-container"]')).pop();
    if (!latest)
        return false;
    const candidates = [
        main.querySelector('[data-testid="conversation-panel-messages"]'),
        latest.parentElement,
        main
    ].filter((node, index, all) => !!node && all.indexOf(node) === index);
    for (const node of candidates) {
        try {
            if (typeof node.scrollTo === "function")
                node.scrollTo({ top: node.scrollHeight, behavior: "auto" });
            else
                node.scrollTop = node.scrollHeight;
            node.scrollTop = node.scrollHeight;
        }
        catch {
            /* Ignore non-scrollable WhatsApp internals. */
        }
    }
    try {
        if (typeof latest.scrollIntoView === "function")
            latest.scrollIntoView({ block: "end", inline: "nearest" });
    }
    catch {
        /* scrollIntoView is best-effort only. */
    }
    return true;
}
function applyDriver(results) {
    const main = document.querySelector("#main");
    const out = {
        applied: 0,
        failed: 0,
        skipped: 0,
        idempotent: true,
        scrolled_to_latest: false,
        no_overlay_translation: true,
        no_chat_text_logged: true,
        no_dom_html_logged: true
    };
    if (!main)
        return out;
    for (const result of results) {
        const container = Array.from(main.querySelectorAll("[data-hx-translation-trace-id]"))
            .find((node) => node.getAttribute("data-hx-translation-trace-id") === result.trace_id);
        const bubble = container?.closest('[data-testid="msg-container"]');
        if (!bubble || !container) {
            out.skipped++;
            continue;
        }
        const isQuoteSegment = container.getAttribute("data-hx-translation-segment") === "quote";
        removeExistingTranslation(container);
        const mk = (attr, text, css) => {
            const el = document.createElement("span");
            el.setAttribute(attr, "");
            el.style.display = "block";
            if (css)
                Object.assign(el.style, css);
            el.textContent = text;
            return el;
        };
        appendTranslationDivider(container);
        if (result.ok && result.translated_text) {
            if (result.low_confidence_language && !isQuoteSegment) {
                container.appendChild(mk("data-hx-language-low-confidence", "语言检测不确定，已使用 auto；可手动选择源语言", { color: "#eab308" }));
            }
            container.appendChild(mk("data-hx-translated", result.translated_text, {
                color: "#1fd18e",
                clear: isQuoteSegment ? "both" : "",
                marginTop: isQuoteSegment ? "5px" : "",
                whiteSpace: "normal",
                overflowWrap: "anywhere"
            }));
            bubble.setAttribute("data-hx-translation-state", "translated");
            bubble.setAttribute("data-hx-provider-status", result.fallback_used ? "fallback" : "ok");
            out.applied++;
        }
        else {
            const safe = result.error_safe_message || "翻译失败，可重试";
            container.appendChild(mk("data-hx-translation-failure", `${safe} · ${result.error_code || "UNKNOWN_ERROR"} · retry ${result.retry_count || 0}`, { color: "#f59e0b" }));
            bubble.setAttribute("data-hx-translation-state", "failed");
            bubble.setAttribute("data-hx-provider-status", "failed");
            out.failed++;
        }
        if (isQuoteSegment)
            continue;
        const controls = document.createElement("span");
        controls.setAttribute("data-hx-translation-controls", "");
        controls.style.display = "inline-flex";
        controls.style.gap = "6px";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.setAttribute("data-hx-retranslate-button", "");
        retry.textContent = "重新翻译";
        retry.addEventListener("click", () => bubble.setAttribute("data-hx-retranslate-requested", "1"));
        const restore = document.createElement("button");
        restore.type = "button";
        restore.setAttribute("data-hx-translation-restore-button", "");
        restore.textContent = "恢复原展示";
        restore.addEventListener("click", () => {
            removeExistingTranslation(container);
            bubble.removeAttribute("data-hx-translation-state");
            bubble.removeAttribute("data-hx-provider-status");
        });
        const status = document.createElement("button");
        status.type = "button";
        status.setAttribute("data-hx-translation-status-button", "");
        status.textContent = "查看安全状态";
        status.addEventListener("click", () => bubble.setAttribute("data-hx-safety-status-viewed", "1"));
        const copy = document.createElement("button");
        copy.type = "button";
        copy.setAttribute("data-hx-copy-translation-button", "");
        copy.textContent = "复制译文";
        copy.addEventListener("click", () => {
            const text = container.querySelector("[data-hx-translated]")?.textContent || "";
            const card = text.match(/(?:\d[ -]?){13,19}/)?.[0]?.replace(/\D/g, "") || "";
            const unsafe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\+?\d[\d\s().-]{8,}\d|0x[a-fA-F0-9]{40}|\b[a-z]{3,10}(?:\s+[a-z]{3,10}){11,}\b/i.test(text) || card.length >= 13;
            if (!text || unsafe) {
                bubble.setAttribute("data-hx-copy-blocked", "1");
                return;
            }
            void navigator.clipboard?.writeText(text);
            bubble.setAttribute("data-hx-copy-translation-ok", "1");
        });
        controls.appendChild(retry);
        controls.appendChild(restore);
        controls.appendChild(status);
        controls.appendChild(copy);
        container.appendChild(controls);
    }
    if (out.applied > 0 || out.failed > 0)
        out.scrolled_to_latest = scrollMainToLatestMessage(main);
    out.no_overlay_translation = Array.from(document.querySelectorAll("[data-hx-translation-divider],[data-hx-translated],[data-hx-translation-failure],[data-hx-translation-controls]")).every((node) => {
        const el = node;
        const style = getComputedStyle(el);
        return style.position !== "absolute" && style.position !== "fixed" && !!el.closest('[data-testid="msg-container"]') && !!el.closest("#main");
    });
    return out;
}
function restoreDriver() {
    const main = document.querySelector("#main");
    if (!main)
        return { restored: 0, no_chat_text_logged: true, no_dom_html_logged: true };
    let restored = 0;
    main.querySelectorAll("[data-hx-translation-state]").forEach((bubble) => {
        bubble.querySelectorAll("[data-hx-translation-trace-id]").forEach((node) => {
            removeExistingTranslation(node);
            node.removeAttribute("data-hx-translation-trace-id");
            node.removeAttribute("data-hx-translation-segment");
        });
        bubble.removeAttribute("data-hx-translation-state");
        bubble.removeAttribute("data-hx-provider-status");
        bubble.removeAttribute("data-hx-retranslate-requested");
        restored++;
    });
    return { restored, no_chat_text_logged: true, no_dom_html_logged: true };
}
function statusDriver() {
    const main = document.querySelector("#main");
    const all = main ? main.querySelectorAll("[data-hx-translation-state]") : [];
    const failed = main ? main.querySelectorAll('[data-hx-translation-state="failed"]') : [];
    const translated = main ? main.querySelectorAll('[data-hx-translation-state="translated"]') : [];
    const low = main ? main.querySelectorAll("[data-hx-language-low-confidence]") : [];
    const pane = document.querySelectorAll("#pane-side [data-hx-translation-state]");
    return {
        active: all.length,
        translated: translated.length,
        failed: failed.length,
        low_confidence_count: low.length,
        pane_side_touched: pane.length > 0,
        no_chat_text_logged: true,
        no_dom_html_logged: true
    };
}
const buildCollectTranslationTargetsInjection = (targetLang, sourceLang = "auto", limit = 20) => "(function(){var redactText=" + redaction_1.redactText.toString() + ";var stableHash=" + stableHash.toString() + ";var isEmojiOnlyText=" + isEmojiOnlyText.toString() + ";var mediaKindForBubble=" + mediaKindForBubble.toString() + ";var ensureMediaTranslationButton=" + ensureMediaTranslationButton.toString() + ";return (" + targetDriver.toString() + ")(" + JSON.stringify({ targetLang, sourceLang, limit }) + ",redactText);})()";
exports.buildCollectTranslationTargetsInjection = buildCollectTranslationTargetsInjection;
const buildApplyTranslationResultsInjection = (results) => "(function(){var removeExistingTranslation=" + removeExistingTranslation.toString() + ";var appendTranslationDivider=" + appendTranslationDivider.toString() + ";var isUserReadingHistory=" + isUserReadingHistory.toString() + ";var scrollMainToLatestMessage=" + scrollMainToLatestMessage.toString() + ";return (" + applyDriver.toString() + ")(" + JSON.stringify(results) + ");})()";
exports.buildApplyTranslationResultsInjection = buildApplyTranslationResultsInjection;
const buildRestoreTranslationInjection = () => "(function(){var removeExistingTranslation=" + removeExistingTranslation.toString() + ";return (" + restoreDriver.toString() + ")();})()";
exports.buildRestoreTranslationInjection = buildRestoreTranslationInjection;
const buildTranslationDomStatusInjection = () => "(" + statusDriver.toString() + ")()";
exports.buildTranslationDomStatusInjection = buildTranslationDomStatusInjection;
