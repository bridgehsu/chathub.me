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
            bubble.querySelectorAll("[data-hx-translation-divider],[data-hx-translated],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence],[data-hx-quote-translation-slot]").forEach((n) => n.remove());
        }
        const quoteSelectors = '[data-testid="quoted-message"],[data-testid="quoted-mention"],.quoted-mention,[aria-label*="Quoted"],[aria-label*="引用"]';
        const primaryQuoteSelector = '[data-testid="quoted-message"],[data-testid="quoted-mention"],.quoted-mention';
        const authorMetaSelectors = '[data-testid="author"],[data-testid="message-author"],[data-testid="msg-meta"],[data-testid="msg-meta-time"],time,[data-icon="msg-dblcheck"],[data-icon="msg-check"],[data-icon="msg-time"],[data-icon="status-dblcheck"]';
        const hxUiSelectors = "[data-hx-translated],[data-hx-translation-divider],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence],[data-hx-translation-same-lang],[data-hx-quote-translation-slot]";
        const visibleText = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();
        const isAuthorOrMeta = (el) => !!(el && el.closest(authorMetaSelectors));
        const isInsideQuote = (el) => !!(el && el.closest(quoteSelectors));
        /** 每个气泡只保留一个引用根，避免长引用 DOM 多节点导致译文挂三次 */
        const uniqueQuoteRoots = (bubbleEl) => {
            const preferred = Array.from(bubbleEl.querySelectorAll(primaryQuoteSelector));
            const fallback = preferred.length
                ? preferred
                : Array.from(bubbleEl.querySelectorAll(quoteSelectors));
            const outermost = fallback.filter((node) => !fallback.some((other) => other !== node && other.contains(node)));
            if (!outermost.length)
                return [];
            // WhatsApp 回复预览通常只有一层引用；取第一个最外层即可
            return [outermost[0]];
        };
        const readableLeavesIn = (root, opts) => {
            const readableSelector = "span.selectable-text,.selectable-text,[dir='auto'],[dir='ltr'],[dir='rtl']";
            const candidates = Array.from(root.querySelectorAll(readableSelector));
            const leaves = [];
            for (const candidate of candidates) {
                if (isAuthorOrMeta(candidate))
                    continue;
                if (opts?.excludeQuotes && isInsideQuote(candidate))
                    continue;
                if (candidate.closest(hxUiSelectors))
                    continue;
                const text = visibleText(candidate);
                if (!text)
                    continue;
                const hasReadableChild = Array.from(candidate.querySelectorAll(readableSelector)).some((child) => {
                    if (child === candidate)
                        return false;
                    if (opts?.excludeQuotes && isInsideQuote(child))
                        return false;
                    return !!visibleText(child);
                });
                if (!hasReadableChild)
                    leaves.push(candidate);
            }
            return leaves;
        };
        const firstReadable = (root, opts) => {
            const leaves = readableLeavesIn(root, opts).slice().sort((a, b) => visibleText(b).length - visibleText(a).length);
            if (leaves[0])
                return leaves[0];
            if (opts?.excludeQuotes)
                return null;
            return visibleText(root) ? root : null;
        };
        /** 拼出 copyable 内全部正文（排除引用/元数据），避免长文多段只取最长一段 */
        const collectBodyText = (root) => {
            const leaves = readableLeavesIn(root, { excludeQuotes: true });
            if (leaves.length) {
                const seen = new Set();
                const parts = [];
                for (const leaf of leaves) {
                    const t = visibleText(leaf);
                    if (!t || seen.has(t))
                        continue;
                    // 跳过被父叶覆盖的短碎片：若某叶是另一叶的后代则父已含全文
                    if (leaves.some((other) => other !== leaf && other.contains(leaf)))
                        continue;
                    seen.add(t);
                    parts.push(t);
                }
                if (parts.length)
                    return parts.join("\n");
            }
            // 回退：去掉引用子树后读全文
            const clone = root.cloneNode(true);
            clone.querySelectorAll(quoteSelectors).forEach((n) => n.remove());
            clone.querySelectorAll(authorMetaSelectors).forEach((n) => n.remove());
            clone.querySelectorAll(hxUiSelectors).forEach((n) => n.remove());
            return visibleText(clone);
        };
        const segments = [];
        for (const quoteRoot of uniqueQuoteRoots(bubble)) {
            const quoteLeaf = firstReadable(quoteRoot);
            const quote = visibleText(quoteLeaf);
            if (!quoteLeaf || !quote || isEmojiOnlyText(quote))
                continue;
            // 译文挂在引用块后方的独立 slot，避免塞进 WA 引用 flex/line-clamp 里出现「右侧+截断+正文前」三次
            let slot = quoteRoot.nextElementSibling;
            if (!slot || !slot.hasAttribute("data-hx-quote-translation-slot")) {
                slot = document.createElement("div");
                slot.setAttribute("data-hx-quote-translation-slot", "");
                Object.assign(slot.style, {
                    display: "block",
                    width: "100%",
                    flex: "0 0 auto",
                    clear: "both",
                    boxSizing: "border-box",
                    marginTop: "4px"
                });
                quoteRoot.insertAdjacentElement("afterend", slot);
            }
            // 清掉引用块内部误挂的旧译文（历史 bug / 重新翻译）
            quoteRoot.querySelectorAll(hxUiSelectors).forEach((n) => n.remove());
            segments.push({ kind: "quote", text: quote, mountContainer: slot });
        }
        // 正文只在 .copyable-text 内采集，且必须排除嵌套的引用块（否则会把引用长文当成回复正文）
        const copyableRoots = Array.from(bubble.querySelectorAll(".copyable-text"));
        let bestBody = null;
        for (const root of copyableRoots) {
            if (root.closest(quoteSelectors))
                continue;
            if (isAuthorOrMeta(root))
                continue;
            const text = collectBodyText(root);
            if (!text || isEmojiOnlyText(text))
                continue;
            if (!bestBody || text.length > bestBody.text.length) {
                bestBody = { text, mountContainer: root };
            }
        }
        if (bestBody) {
            segments.push({ kind: "body", text: bestBody.text, mountContainer: bestBody.mountContainer });
        }
        if (!segments.length || locked) {
            if (!hasMediaButton)
                out.skipped++;
            continue;
        }
        // 引用+正文必须同批采集：若只采到引用就标记 translated，正文会被永久跳过
        const remaining = opts.limit - out.targets.length;
        if (segments.length > remaining) {
            continue;
        }
        for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
            const segment = segments[segmentIndex];
            const redacted = redactFn(segment.text);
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
    // 只清当前挂载点的直接译文子节点；引用 slot 由引用 segment 管理，清正文时不得删掉
    Array.from(container.children).forEach((node) => {
        const el = node;
        if (el.matches("[data-hx-quote-translation-slot]"))
            return;
        if (el.matches("[data-hx-translation-divider],[data-hx-translated],[data-hx-translation-failure],[data-hx-translation-controls],[data-hx-language-low-confidence],[data-hx-translation-same-lang]")) {
            el.remove();
        }
    });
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
function showCopyToast(message, ms = 1000) {
    let toast = document.querySelector("[data-hx-copy-toast]");
    if (!toast) {
        toast = document.createElement("div");
        toast.setAttribute("data-hx-copy-toast", "");
        Object.assign(toast.style, {
            position: "fixed",
            left: "50%",
            bottom: "96px",
            transform: "translateX(-50%)",
            zIndex: "2147483646",
            background: "rgba(15, 23, 42, 0.92)",
            color: "#f8fafc",
            padding: "10px 16px",
            borderRadius: "8px",
            font: "14px/1.3 system-ui, -apple-system, sans-serif",
            pointerEvents: "none",
            opacity: "0",
            transition: "opacity 0.18s ease"
        });
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.opacity = "1";
    const prev = Number(toast.getAttribute("data-hx-timer") || "0");
    if (prev)
        window.clearTimeout(prev);
    const timer = window.setTimeout(() => {
        toast.style.opacity = "0";
        window.setTimeout(() => toast?.remove(), 200);
    }, ms);
    toast.setAttribute("data-hx-timer", String(timer));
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
        if (result.ok && result.skipped_same_language) {
            container.appendChild(mk("data-hx-translation-same-lang", "已是目标语言，未调用翻译", {
                color: "#94a3b8",
                fontSize: "12px",
                marginTop: isQuoteSegment ? "5px" : ""
            }));
            bubble.setAttribute("data-hx-translation-state", "skipped_same_lang");
            bubble.setAttribute("data-hx-provider-status", "same_language");
            out.applied++;
        }
        else if (result.ok && result.translated_text) {
            if (result.low_confidence_language && !isQuoteSegment) {
                container.appendChild(mk("data-hx-language-low-confidence", "语言检测不确定，已使用 auto；可手动选择源语言", { color: "#eab308" }));
            }
            container.appendChild(mk("data-hx-translated", result.translated_text, {
                color: "#1fd18e",
                clear: isQuoteSegment ? "both" : "",
                marginTop: isQuoteSegment ? "5px" : "",
                whiteSpace: "pre-wrap",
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
            bubble.querySelectorAll("[data-hx-translation-trace-id],[data-hx-quote-translation-slot]").forEach((node) => {
                if (node.hasAttribute("data-hx-quote-translation-slot") && !node.hasAttribute("data-hx-translation-trace-id")) {
                    node.remove();
                    return;
                }
                removeExistingTranslation(node);
                node.removeAttribute("data-hx-translation-trace-id");
                node.removeAttribute("data-hx-translation-segment");
                if (node.hasAttribute("data-hx-quote-translation-slot"))
                    node.remove();
            });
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
            const texts = Array.from(bubble.querySelectorAll("[data-hx-translated]"))
                .map((n) => (n.textContent || "").trim())
                .filter(Boolean);
            const text = texts.join("\n");
            const card = text.match(/(?:\d[ -]?){13,19}/)?.[0]?.replace(/\D/g, "") || "";
            const unsafe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\+?\d[\d\s().-]{8,}\d|0x[a-fA-F0-9]{40}|\b[a-z]{3,10}(?:\s+[a-z]{3,10}){11,}\b/i.test(text) || card.length >= 13;
            if (!text || unsafe) {
                bubble.setAttribute("data-hx-copy-blocked", "1");
                showCopyToast(unsafe ? "含敏感信息，未复制" : "暂无译文可复制", 1000);
                return;
            }
            void navigator.clipboard?.writeText(text);
            bubble.setAttribute("data-hx-copy-translation-ok", "1");
            showCopyToast("已复制译文", 1000);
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
        bubble.querySelectorAll("[data-hx-translation-trace-id],[data-hx-quote-translation-slot]").forEach((node) => {
            removeExistingTranslation(node);
            node.removeAttribute("data-hx-translation-trace-id");
            node.removeAttribute("data-hx-translation-segment");
            if (node.hasAttribute("data-hx-quote-translation-slot"))
                node.remove();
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
const buildApplyTranslationResultsInjection = (results) => "(function(){var removeExistingTranslation=" + removeExistingTranslation.toString() + ";var appendTranslationDivider=" + appendTranslationDivider.toString() + ";var isUserReadingHistory=" + isUserReadingHistory.toString() + ";var scrollMainToLatestMessage=" + scrollMainToLatestMessage.toString() + ";var showCopyToast=" + showCopyToast.toString() + ";return (" + applyDriver.toString() + ")(" + JSON.stringify(results) + ");})()";
exports.buildApplyTranslationResultsInjection = buildApplyTranslationResultsInjection;
const buildRestoreTranslationInjection = () => "(function(){var removeExistingTranslation=" + removeExistingTranslation.toString() + ";return (" + restoreDriver.toString() + ")();})()";
exports.buildRestoreTranslationInjection = buildRestoreTranslationInjection;
const buildTranslationDomStatusInjection = () => "(" + statusDriver.toString() + ")()";
exports.buildTranslationDomStatusInjection = buildTranslationDomStatusInjection;
