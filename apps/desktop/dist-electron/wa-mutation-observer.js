"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.startVisibleRedactionObserver = startVisibleRedactionObserver;
exports.stopVisibleRedactionObserver = stopVisibleRedactionObserver;
exports.isVisibleRedactionObserverRunning = isVisibleRedactionObserverRunning;
const wa_visible_redaction_js_1 = require("./wa-visible-redaction.js");
function startVisibleRedactionObserver(onMutate, opts) {
    if (typeof MutationObserver === "undefined")
        return false;
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    if (store.observer)
        return true; // 已运行（幂等）
    const debounceMs = (opts && opts.debounceMs) || 150;
    const minIntervalMs = (opts && opts.minIntervalMs) || 500;
    const rootSelectors = (opts && opts.roots) || ["#main", "#pane-side", "body"];
    const targets = [];
    for (const s of rootSelectors) {
        const el = document.querySelector(s);
        if (el && targets.indexOf(el) < 0)
            targets.push(el);
    }
    if (!targets.length)
        return false;
    store.observerLastRun = 0;
    store.observerScheduled = false;
    const trigger = () => {
        if (store.observerScheduled)
            return; // batch merge：突发变更只排一次
        const now = Date.now();
        const since = now - (store.observerLastRun || 0);
        const wait = Math.max(debounceMs, minIntervalMs - since); // debounce + rate-limit
        store.observerScheduled = true;
        store.observerTimer = setTimeout(() => {
            store.observerScheduled = false;
            store.observerLastRun = Date.now();
            try {
                onMutate();
            }
            catch { /* 控制器负责熔断/诊断 */ }
        }, wait > 0 ? wait : 0);
    };
    const obs = new MutationObserver(trigger);
    for (const t of targets)
        obs.observe(t, { childList: true, subtree: true, characterData: true });
    store.observer = obs;
    store.observerRoots = rootSelectors;
    return true;
}
function stopVisibleRedactionObserver() {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    if (store.observerTimer) {
        clearTimeout(store.observerTimer);
        store.observerTimer = null;
    }
    if (store.observer) {
        store.observer.disconnect();
        store.observer = null;
    }
    store.observerScheduled = false;
}
function isVisibleRedactionObserverRunning() {
    return !!(0, wa_visible_redaction_js_1.ensureVRStore)().observer;
}
