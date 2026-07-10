"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureRecentDlpStore = ensureRecentDlpStore;
exports.readRecentMessages = readRecentMessages;
exports.drainRecentDlpEvents = drainRecentDlpEvents;
exports.scanRecentWindow = scanRecentWindow;
exports.unlockChat = unlockChat;
exports.startRecentDlpObserver = startRecentDlpObserver;
exports.stopRecentDlpObserver = stopRecentDlpObserver;
exports.installRecentDlp = installRecentDlp;
exports.uninstallRecentDlp = uninstallRecentDlp;
exports.getRecentDlpStatus = getRecentDlpStatus;
exports.getRecentDlpDiagnostics = getRecentDlpDiagnostics;
exports.buildRecentDlpEnableInjection = buildRecentDlpEnableInjection;
exports.buildRecentDlpDisableInjection = buildRecentDlpDisableInjection;
exports.buildRecentDlpStatusInjection = buildRecentDlpStatusInjection;
exports.buildRecentDlpDiagInjection = buildRecentDlpDiagInjection;
exports.buildRecentDlpScanInjection = buildRecentDlpScanInjection;
exports.buildRecentDlpDrainInjection = buildRecentDlpDrainInjection;
exports.buildRecentDlpUnlockInjection = buildRecentDlpUnlockInjection;
const wa_visible_redaction_js_1 = require("./wa-visible-redaction.js");
const numeric_sequence_detector_js_1 = require("./numeric-sequence-detector.js");
/** 锁定守卫监听的事件（window 捕获）。 */
const LOCK_GUARD_EVENTS = ["keydown", "keypress", "beforeinput", "input", "paste", "copy", "pointerdown", "mousedown", "click"];
/** 发送按钮 selector（仅用于「锁定时阻断点击」，本模块从不点击发送）。 */
const SEND_BLOCK_SELECTORS = '[data-testid="send"],span[data-icon="send"],span[data-icon="wds-ic-send-filled"],button[aria-label*="Send" i],button[aria-label*="发送"]';
function ensureRecentDlpStore() {
    const w = window;
    if (!w.__hxRecentDlp) {
        w.__hxRecentDlp = {
            installed: false,
            enabled: false,
            version: "m3.10.0",
            locked: false,
            autoLock: true,
            ctx: {},
            lastRiskHash: null,
            lastAlertHash: null,
            lockRiskTypes: [],
            lockReason: null,
            events: [],
            pendingAlertCount: 0,
            lockCount: 0,
            alertCount: 0,
            dedupSkippedCount: 0,
            blockedInput: 0,
            blockedPaste: 0,
            blockedCopy: 0,
            blockedClick: 0,
            guardHandler: null,
            boundEvents: [],
            observer: null,
            observerTimer: null,
            overlayEl: null,
            lastScan: null,
            acknowledgedRisks: [],
            acknowledgedRiskScopes: []
        };
    }
    return w.__hxRecentDlp;
}
/**
 * 提取单条消息「正文文本」，排除时间戳 / 已读状态等 meta（修复：整条 innerText 含时间戳
 * 数字会让最近10条恒触发，看起来「不是检测对话内容」）。只取消息正文文本节点。
 */
function messageTextOf(row) {
    try {
        const t = row.querySelector('span.selectable-text, [data-testid="msg-text"], .copyable-text span.selectable-text, .copyable-text span[dir="ltr"], .copyable-text span[dir="rtl"], .copyable-text span[dir="auto"]');
        if (t) {
            const h = t;
            return (h.innerText != null ? h.innerText : t.textContent) || "";
        }
    }
    catch {
        /* */
    }
    // 兜底：仅当定位不到正文元素时才用整行文本（可能含时间，尽量不走到这里）。
    const hr = row;
    return (hr.innerText != null ? hr.innerText : row.textContent) || "";
}
/** 读取最近 N 条 #main 会话消息**正文**（仅内存，绝不写日志）。非左侧聊天列表。 */
function readRecentMessages() {
    let rows = [];
    try {
        rows = Array.prototype.slice.call(document.querySelectorAll('#main [data-testid="msg-container"]'));
        if (!rows.length)
            rows = Array.prototype.slice.call(document.querySelectorAll('#main div[role="row"]'));
        if (!rows.length)
            rows = Array.prototype.slice.call(document.querySelectorAll("#main .message-in, #main .message-out"));
    }
    catch {
        rows = [];
    }
    const last = rows.slice(-numeric_sequence_detector_js_1.RECENT_WINDOW_SIZE);
    const out = [];
    for (const el of last) {
        const txt = messageTextOf(el);
        if (txt && txt.trim())
            out.push(txt); // 跳过媒体/无正文行
    }
    return out;
}
/** 当前会话 key（仅 hash，不存原文）：用于把 Admin 解锁确认绑定到具体会话。 */
function currentConversationKey() {
    try {
        const store = ensureRecentDlpStore();
        const ctxHash = store.ctx && store.ctx.conversation_fingerprint_hash;
        if (ctxHash)
            return (0, wa_visible_redaction_js_1.hashStr)("conv|ctx|" + ctxHash);
    }
    catch {
        /* */
    }
    let title = "";
    try {
        const hdr = document.querySelector('#main header [data-testid="conversation-info-header-chat-title"][title]') ||
            document.querySelector('#main header span[dir="auto"][title]');
        if (hdr)
            title = (hdr.getAttribute && hdr.getAttribute("title")) || "";
    }
    catch {
        title = "";
    }
    const stableFallback = typeof location !== "undefined" && location.pathname ? location.pathname : "wa";
    return (0, wa_visible_redaction_js_1.hashStr)("conv|" + (title || stableFallback));
}
function riskTypeLabels(types) {
    const map = {
        PHONE_LIKE_SEQUENCE: "手机号疑似",
        DIGIT_WORD_SEQUENCE: "数字词疑似",
        MIXED_DIGIT_SEQUENCE: "混合数字疑似",
        SPLIT_NUMERIC_SEQUENCE_LAST_10: "拆分号码疑似",
        NUMERIC_SEQUENCE: "数字序列疑似"
    };
    const out = [];
    for (const t of types) {
        const label = map[t] || "数字序列疑似";
        if (out.indexOf(label) < 0)
            out.push(label);
    }
    return out;
}
function actionTypeFor(agg) {
    if (agg.risk_types.indexOf("SPLIT_NUMERIC_SEQUENCE_LAST_10") >= 0)
        return "RECENT_MESSAGE_DLP_SPLIT_SEQUENCE_DETECTED";
    if (agg.risk_types.indexOf("MIXED_DIGIT_SEQUENCE") >= 0)
        return "RECENT_MESSAGE_DLP_MIXED_SEQUENCE_DETECTED";
    if (agg.risk_types.indexOf("DIGIT_WORD_SEQUENCE") >= 0)
        return "RECENT_MESSAGE_DLP_NUMERIC_WORD_DETECTED";
    return "RECENT_MESSAGE_DLP_LOCKED";
}
function buildRecentDlpMetadata(agg, actionType, store) {
    const ctx = store.ctx || {};
    const convHash = ctx.conversation_fingerprint_hash ||
        (0, wa_visible_redaction_js_1.hashStr)(typeof location !== "undefined" && location.pathname ? location.pathname : "wa");
    return {
        platform: "whatsapp",
        tenant_id: ctx.tenant_id || "unknown",
        user_id: ctx.user_id || "unknown",
        role: ctx.role || "Agent",
        account_env_id: ctx.account_env_id || "unknown",
        conversation_fingerprint_hash: convHash,
        recent_window_size: agg.recent_window_size,
        risk_types: agg.risk_types,
        digit_unit_count: agg.digit_unit_count,
        arabic_digit_count: agg.arabic_digit_count,
        english_digit_word_count: agg.english_digit_word_count,
        mixed_digit_count: agg.mixed_digit_count,
        message_count_involved: agg.message_count_involved,
        message_fingerprint_hashes: agg.message_fingerprint_hashes,
        severity: agg.severity,
        locked: true,
        action_type: actionType,
        reason_code: agg.reason_code,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true,
        timestamp: new Date().toISOString()
    };
}
function recordDlpEvent(store, meta) {
    if (!store.events)
        store.events = [];
    store.events.push(meta);
    if (store.events.length > 500)
        store.events.shift();
    store.pendingAlertCount = (store.pendingAlertCount || 0) + 1;
    store.alertCount = (store.alertCount || 0) + 1;
}
function drainRecentDlpEvents() {
    const store = ensureRecentDlpStore();
    const out = store.events ? store.events.slice() : [];
    store.events = [];
    return out;
}
/* ----------------------- 锁定守卫（locked 时阻断交互；从不发送/点发送/插字） ----------------------- */
function recentDlpGuardHandler(e) {
    const store = ensureRecentDlpStore();
    if (!store.locked)
        return;
    const t = e.target;
    // 允许与 HX 锁定层自身交互
    if (t && t.closest && t.closest("[data-hx-lock-ui]"))
        return;
    const stop = () => {
        e.preventDefault();
        if (typeof e.stopImmediatePropagation === "function") {
            e.stopImmediatePropagation();
        }
        else {
            e.stopPropagation();
        }
    };
    if (e.type === "copy") {
        stop();
        store.blockedCopy = (store.blockedCopy || 0) + 1;
        return;
    }
    if (e.type === "click" || e.type === "pointerdown" || e.type === "mousedown") {
        let onSend = null;
        let onLink = null;
        try {
            onSend = t && t.closest ? t.closest(SEND_BLOCK_SELECTORS) : null;
            onLink = t && t.closest ? t.closest('a[href^="tel:"],a[href^="mailto:"]') : null;
        }
        catch {
            onSend = null;
            onLink = null;
        }
        if (onSend || onLink) {
            stop();
            store.blockedClick = (store.blockedClick || 0) + 1;
        }
        return;
    }
    // keydown / keypress / beforeinput / input / paste —— 仅阻断输入区 / 可编辑元素
    const inFooter = t && t.closest ? t.closest("footer") : null;
    const editable = t && t.closest ? t.closest('[contenteditable="true"]') : null;
    if (inFooter || editable) {
        stop();
        if (e.type === "paste")
            store.blockedPaste = (store.blockedPaste || 0) + 1;
        else
            store.blockedInput = (store.blockedInput || 0) + 1;
    }
}
function installLockGuards() {
    const store = ensureRecentDlpStore();
    if (store.guardHandler)
        return;
    const handler = (e) => recentDlpGuardHandler(e);
    for (const ev of LOCK_GUARD_EVENTS)
        window.addEventListener(ev, handler, true);
    store.guardHandler = handler;
    store.boundEvents = LOCK_GUARD_EVENTS.slice();
}
function uninstallLockGuards() {
    const store = ensureRecentDlpStore();
    if (store.guardHandler) {
        for (const ev of store.boundEvents || [])
            window.removeEventListener(ev, store.guardHandler, true);
        store.guardHandler = null;
        store.boundEvents = [];
    }
}
/* ----------------------- HX 安全锁定层（非翻译/脱敏 overlay；不显示原文） ----------------------- */
function hideLockOverlay() {
    const store = ensureRecentDlpStore();
    if (store.overlayEl) {
        try {
            if (store.overlayEl.parentNode)
                store.overlayEl.parentNode.removeChild(store.overlayEl);
        }
        catch {
            /* */
        }
        store.overlayEl = null;
    }
}
function showLockOverlay(agg) {
    const store = ensureRecentDlpStore();
    hideLockOverlay();
    if (!document.body)
        return;
    const el = document.createElement("div");
    el.setAttribute("data-hx-lock-ui", "1");
    el.setAttribute("role", "alert");
    el.style.cssText =
        "position:fixed;left:0;right:0;bottom:0;z-index:2147483646;background:#2a0d12;color:#ffd7d7;padding:14px 18px;font:13px/1.5 system-ui,-apple-system,sans-serif;border-top:2px solid #ff5470;box-shadow:0 -4px 20px rgba(0,0,0,.4)";
    const title = document.createElement("div");
    title.style.cssText = "font-weight:600;font-size:14px;margin-bottom:4px";
    title.textContent = "🔒 当前会话已被安全锁定";
    const body = document.createElement("div");
    body.textContent = "最近 10 条消息中检测到疑似敏感数字序列。为防止手机号、银行卡号、加密地址等敏感信息外泄，已暂停该会话的输入和发送。";
    const meta = document.createElement("div");
    meta.style.cssText = "margin-top:6px;opacity:.85;font-size:12px";
    meta.textContent =
        "命中类型：" +
            riskTypeLabels(agg.risk_types).join(" / ") +
            "　处理结果：已锁定　后台报警：" +
            ((store.pendingAlertCount || 0) > 0 ? "待同步" : "已同步") +
            "　解锁方式：联系 Manager / Admin";
    el.appendChild(title);
    el.appendChild(body);
    el.appendChild(meta);
    document.body.appendChild(el);
    store.overlayEl = el;
}
/* ----------------------- 扫描 / 锁定 / 解锁 ----------------------- */
function ackKeyFor(riskHash) {
    return currentConversationKey() + "|" + riskHash;
}
function isSubsetOf(xs, ys) {
    for (const x of xs || []) {
        if ((ys || []).indexOf(x) < 0)
            return false;
    }
    return true;
}
function isAcknowledgedRisk(agg) {
    const store = ensureRecentDlpStore();
    const convKey = currentConversationKey();
    if (store.acknowledgedRisks && store.acknowledgedRisks.indexOf(ackKeyFor(agg.risk_hash)) >= 0)
        return true;
    const scopes = store.acknowledgedRiskScopes || [];
    for (const scope of scopes) {
        if (scope.conv_key === convKey && isSubsetOf(agg.message_fingerprint_hashes || [], scope.message_fingerprint_hashes || [])) {
            return true;
        }
    }
    return false;
}
function lockChat(agg) {
    const store = ensureRecentDlpStore();
    // 若该会话的该风险/风险消息集合已被 Admin 解锁确认 → 不再自动重锁。
    if (isAcknowledgedRisk(agg)) {
        return;
    }
    const wasLocked = store.locked;
    store.locked = true;
    store.lockRiskTypes = agg.risk_types;
    store.lockReason = agg.reason_code;
    installLockGuards();
    showLockOverlay(agg);
    if (!wasLocked)
        store.lockCount = (store.lockCount || 0) + 1;
    // dedup：同 risk_hash 不重复报警
    if (store.lastAlertHash === agg.risk_hash) {
        store.dedupSkippedCount = (store.dedupSkippedCount || 0) + 1;
        return;
    }
    store.lastAlertHash = agg.risk_hash;
    recordDlpEvent(store, buildRecentDlpMetadata(agg, actionTypeFor(agg), store));
}
function scanRecentWindow() {
    const store = ensureRecentDlpStore();
    const msgs = readRecentMessages();
    const agg = (0, numeric_sequence_detector_js_1.aggregateRecentRisk)(msgs);
    store.lastRiskHash = agg.risk_hash;
    store.lastScan = {
        risk_detected: agg.risk_detected,
        risk_types: agg.risk_types,
        digit_unit_count: agg.digit_unit_count,
        message_count_involved: agg.message_count_involved
    };
    if (agg.risk_detected && store.autoLock)
        lockChat(agg);
    return {
        risk_detected: agg.risk_detected,
        risk_types: agg.risk_types,
        digit_unit_count: agg.digit_unit_count,
        message_count_involved: agg.message_count_involved,
        severity: agg.severity,
        locked: store.locked,
        risk_hash: agg.risk_hash,
        reason_code: agg.reason_code,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true
    };
}
/**
 * 解锁（RBAC）：Agent 不可；Admin 可。
 * 关键修复：风险消息属聊天历史无法删除，旧逻辑「风险仍在则拒绝」导致永远解不开 + observer 立刻重锁。
 * 新逻辑：Admin 解锁 = **确认（acknowledge）当前会话+当前风险**，observer 不再对同一风险自动重锁；
 *        但若出现**不同/升级的风险**（risk_hash 变化）仍会重新锁定。审计仍记录，不删报警。
 */
function unlockChat(opts) {
    const store = ensureRecentDlpStore();
    const role = (opts && opts.role) || (store.ctx && store.ctx.role) || "Agent";
    const reqAgg = (0, numeric_sequence_detector_js_1.aggregateRecentRisk)(readRecentMessages());
    recordDlpEvent(store, buildRecentDlpMetadata(reqAgg, "RECENT_MESSAGE_DLP_UNLOCK_REQUESTED", store));
    if (role !== "Admin") {
        return { unlocked: false, reason_code: "role_not_allowed", role, no_chat_text_logged: true };
    }
    // Admin 解锁：确认当前风险（绑定到具体会话），抑制 observer 对同一风险重锁
    if (reqAgg.risk_detected) {
        if (!store.acknowledgedRisks)
            store.acknowledgedRisks = [];
        const k = ackKeyFor(reqAgg.risk_hash);
        if (store.acknowledgedRisks.indexOf(k) < 0)
            store.acknowledgedRisks.push(k);
        if (!store.acknowledgedRiskScopes)
            store.acknowledgedRiskScopes = [];
        store.acknowledgedRiskScopes.push({
            conv_key: currentConversationKey(),
            message_fingerprint_hashes: reqAgg.message_fingerprint_hashes || []
        });
        if (store.acknowledgedRiskScopes.length > 100)
            store.acknowledgedRiskScopes.shift();
    }
    store.locked = false;
    store.lockRiskTypes = [];
    store.lockReason = null;
    uninstallLockGuards();
    hideLockOverlay();
    recordDlpEvent(store, buildRecentDlpMetadata(reqAgg, "RECENT_MESSAGE_DLP_UNLOCKED", store));
    return {
        unlocked: true,
        reason_code: reqAgg.risk_detected ? "admin_unlocked_acknowledged_risk" : "admin_unlocked",
        role,
        acknowledged_risk: reqAgg.risk_detected,
        no_chat_text_logged: true
    };
}
/* ----------------------- Observer 自动检测 ----------------------- */
function startRecentDlpObserver() {
    const store = ensureRecentDlpStore();
    if (store.observer)
        return true;
    if (typeof MutationObserver === "undefined")
        return false;
    const main = document.querySelector("#main") || document.body;
    if (!main)
        return false;
    const obs = new MutationObserver(() => {
        if (store.observerTimer)
            return; // debounce
        store.observerTimer = setTimeout(() => {
            store.observerTimer = null;
            try {
                if (store.enabled)
                    scanRecentWindow();
            }
            catch {
                /* observer 不抛错、不记录原文 */
            }
        }, 250);
    });
    obs.observe(main, { childList: true, subtree: true, characterData: true });
    store.observer = obs;
    return true;
}
function stopRecentDlpObserver() {
    const store = ensureRecentDlpStore();
    if (store.observer) {
        try {
            store.observer.disconnect();
        }
        catch {
            /* */
        }
        store.observer = null;
    }
    if (store.observerTimer) {
        try {
            clearTimeout(store.observerTimer);
        }
        catch {
            /* */
        }
        store.observerTimer = null;
    }
}
/* ----------------------- 安装 / 卸载 / 状态 / 诊断 ----------------------- */
function installRecentDlp(opts) {
    const store = ensureRecentDlpStore();
    store.autoLock = !opts || opts.autoLock !== false;
    store.ctx = (opts && opts.ctx) || store.ctx || {};
    store.enabled = true;
    store.installed = true;
    startRecentDlpObserver();
    scanRecentWindow(); // 进入即扫一次当前会话
    return getRecentDlpStatus();
}
function uninstallRecentDlp() {
    const store = ensureRecentDlpStore();
    store.enabled = false;
    store.installed = false;
    store.locked = false;
    stopRecentDlpObserver();
    uninstallLockGuards();
    hideLockOverlay();
    return getRecentDlpStatus();
}
function getRecentDlpStatus() {
    const store = ensureRecentDlpStore();
    return {
        enabled: !!store.enabled,
        installed: !!store.installed,
        version: store.version,
        locked: !!store.locked,
        auto_lock: !!store.autoLock,
        lock_risk_types: store.lockRiskTypes || [],
        lock_reason: store.lockReason || null,
        recent_window_size: numeric_sequence_detector_js_1.RECENT_WINDOW_SIZE,
        lock_count: store.lockCount || 0,
        alert_count: store.alertCount || 0,
        dedup_skipped_count: store.dedupSkippedCount || 0,
        blocked_input_count: store.blockedInput || 0,
        blocked_paste_count: store.blockedPaste || 0,
        blocked_copy_count: store.blockedCopy || 0,
        blocked_click_count: store.blockedClick || 0,
        pending_alert_count: store.pendingAlertCount || 0,
        buffered_event_count: store.events ? store.events.length : 0,
        backend_alert_status: (store.pendingAlertCount || 0) > 0 ? "pending" : "synced",
        observer_running: !!store.observer,
        lock_guards_installed: !!store.guardHandler,
        no_chat_text_logged: true,
        no_sensitive_value_logged: true,
        evidence_scope: "json_only"
    };
}
function getRecentDlpDiagnostics() {
    const store = ensureRecentDlpStore();
    let rows = 0;
    try {
        rows = document.querySelectorAll('#main [data-testid="msg-container"]').length;
        if (!rows)
            rows = document.querySelectorAll('#main div[role="row"]').length;
        if (!rows)
            rows = document.querySelectorAll("#main .message-in, #main .message-out").length;
    }
    catch {
        rows = 0;
    }
    // 读到的「正文消息」条数与每条单位数（无原文）——用于核对是否在读对话内容而非时间戳。
    const msgs = readRecentMessages();
    const perMsgUnits = msgs.map((m) => (0, numeric_sequence_detector_js_1.detectNumericRisk)(m).digit_unit_count);
    return {
        ...getRecentDlpStatus(),
        message_rows_found: rows,
        recent_messages_read: msgs.length,
        per_message_digit_units: perMsgUnits,
        acknowledged_risk_count: (store.acknowledgedRisks || []).length + (store.acknowledgedRiskScopes || []).length,
        last_scan: store.lastScan,
        lock_guard_events: store.boundEvents || [],
        overlay_present: !!store.overlayEl,
        no_chat_text_logged: true
    };
}
/* ----------------------------- 注入构建器（主进程运行，串成自包含闭包） ----------------------------- */
function buildRecentDlpDefs() {
    return [
        "var hashStr=" + wa_visible_redaction_js_1.hashStr.toString() + ";",
        "var ENGLISH_NUMBER_WORDS=" + JSON.stringify(["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "oh"]) + ";",
        "var RECENT_DLP_THRESHOLD=9;",
        "var RECENT_WINDOW_SIZE=10;",
        "var LOCK_GUARD_EVENTS=" + JSON.stringify(LOCK_GUARD_EVENTS) + ";",
        "var SEND_BLOCK_SELECTORS=" + JSON.stringify(SEND_BLOCK_SELECTORS) + ";",
        "var detectNumericRisk=" + numeric_sequence_detector_js_1.detectNumericRisk.toString() + ";",
        "var aggregateRecentRisk=" + numeric_sequence_detector_js_1.aggregateRecentRisk.toString() + ";",
        "var ensureRecentDlpStore=" + ensureRecentDlpStore.toString() + ";",
        "var messageTextOf=" + messageTextOf.toString() + ";",
        "var currentConversationKey=" + currentConversationKey.toString() + ";",
        "var ackKeyFor=" + ackKeyFor.toString() + ";",
        "var isSubsetOf=" + isSubsetOf.toString() + ";",
        "var isAcknowledgedRisk=" + isAcknowledgedRisk.toString() + ";",
        "var readRecentMessages=" + readRecentMessages.toString() + ";",
        "var riskTypeLabels=" + riskTypeLabels.toString() + ";",
        "var actionTypeFor=" + actionTypeFor.toString() + ";",
        "var buildRecentDlpMetadata=" + buildRecentDlpMetadata.toString() + ";",
        "var recordDlpEvent=" + recordDlpEvent.toString() + ";",
        "var drainRecentDlpEvents=" + drainRecentDlpEvents.toString() + ";",
        "var recentDlpGuardHandler=" + recentDlpGuardHandler.toString() + ";",
        "var installLockGuards=" + installLockGuards.toString() + ";",
        "var uninstallLockGuards=" + uninstallLockGuards.toString() + ";",
        "var hideLockOverlay=" + hideLockOverlay.toString() + ";",
        "var showLockOverlay=" + showLockOverlay.toString() + ";",
        "var lockChat=" + lockChat.toString() + ";",
        "var scanRecentWindow=" + scanRecentWindow.toString() + ";",
        "var unlockChat=" + unlockChat.toString() + ";",
        "var startRecentDlpObserver=" + startRecentDlpObserver.toString() + ";",
        "var stopRecentDlpObserver=" + stopRecentDlpObserver.toString() + ";",
        "var installRecentDlp=" + installRecentDlp.toString() + ";",
        "var uninstallRecentDlp=" + uninstallRecentDlp.toString() + ";",
        "var getRecentDlpStatus=" + getRecentDlpStatus.toString() + ";",
        "var getRecentDlpDiagnostics=" + getRecentDlpDiagnostics.toString() + ";",
        // CommonJS exports / namespace 别名
        "var exports={ENGLISH_NUMBER_WORDS:ENGLISH_NUMBER_WORDS,RECENT_DLP_THRESHOLD:RECENT_DLP_THRESHOLD,RECENT_WINDOW_SIZE:RECENT_WINDOW_SIZE};",
        "var wa_visible_redaction_js_1={hashStr:hashStr};",
        "var numeric_sequence_detector_js_1={detectNumericRisk:detectNumericRisk,aggregateRecentRisk:aggregateRecentRisk,ENGLISH_NUMBER_WORDS:ENGLISH_NUMBER_WORDS,RECENT_DLP_THRESHOLD:RECENT_DLP_THRESHOLD,RECENT_WINDOW_SIZE:RECENT_WINDOW_SIZE};"
    ].join("\n");
}
function buildRecentDlpEnableInjection(opts) {
    return "(function(){" + buildRecentDlpDefs() + "\nreturn installRecentDlp(" + JSON.stringify(opts || {}) + ");})()";
}
function buildRecentDlpDisableInjection() {
    return "(function(){" + buildRecentDlpDefs() + "\nreturn uninstallRecentDlp();})()";
}
function buildRecentDlpStatusInjection() {
    return "(function(){" + buildRecentDlpDefs() + "\nreturn getRecentDlpStatus();})()";
}
function buildRecentDlpDiagInjection() {
    return "(function(){" + buildRecentDlpDefs() + "\nreturn getRecentDlpDiagnostics();})()";
}
function buildRecentDlpScanInjection() {
    return "(function(){" + buildRecentDlpDefs() + "\nreturn scanRecentWindow();})()";
}
function buildRecentDlpDrainInjection() {
    return "(function(){" + buildRecentDlpDefs() + "\nreturn drainRecentDlpEvents();})()";
}
function buildRecentDlpUnlockInjection(opts) {
    return "(function(){" + buildRecentDlpDefs() + "\nreturn unlockChat(" + JSON.stringify(opts || {}) + ");})()";
}
