"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.scanAllSurfaces = scanAllSurfaces;
exports.enableVisiblePrivacyRedaction = enableVisiblePrivacyRedaction;
exports.disableVisiblePrivacyRedaction = disableVisiblePrivacyRedaction;
exports.getAutoRedactionStatus = getAutoRedactionStatus;
exports.buildAutoEnableInjection = buildAutoEnableInjection;
exports.buildAutoDisableInjection = buildAutoDisableInjection;
exports.buildAutoStatusInjection = buildAutoStatusInjection;
exports.buildAutoSnapshotInjection = buildAutoSnapshotInjection;
const redaction_js_1 = require("./redaction.js");
const wa_visible_redaction_js_1 = require("./wa-visible-redaction.js");
const wa_surface_scanner_js_1 = require("./wa-surface-scanner.js");
const wa_mutation_observer_js_1 = require("./wa-mutation-observer.js");
const wa_interaction_guards_js_1 = require("./wa-interaction-guards.js");
const wa_privacy_gate_js_1 = require("./wa-privacy-gate.js");
/*
 * M3.7.3 — 自动脱敏控制器（两个独立开关）。
 *   Visible Privacy Redaction（默认 ON）：手机号/邮箱/地址/银行卡/加密地址/助记词 可见脱敏，覆盖全部 surface，独立于翻译。
 *   Bubble Translation Demo（默认 OFF，由 M3.4/M3.5 的 window.__hx 单独控制）：不在此模块。
 * enable：初始全量脱敏 + 启动 observer（自动增量脱敏，幂等）。disable：停 observer + restore（remaining=0）。
 * 红线：无发送/插入/Enter/翻译API/AI/入库/overlay；JSON 仅计数/surface/状态/selector/reason。
 */
// 全量扫描所有（或指定）surface，逐 surface error boundary：单个失败不影响其它。
function scanAllSurfaces(surfaceTypes) {
    const types = surfaceTypes && surfaceTypes.length ? surfaceTypes : Object.keys(wa_surface_scanner_js_1.SURFACE_DEFS);
    const surfaces = [];
    const errors = [];
    let totalRedacted = 0;
    let totalScanned = 0;
    for (const t of types) {
        try {
            const r = (0, wa_surface_scanner_js_1.scanSurface)(t);
            surfaces.push({
                surface_type: t,
                status: r.status,
                scanned_node_count: r.scanned_node_count,
                redacted_node_count: r.redacted_node_count,
                rejected_node_count: r.rejected_node_count,
                selector_hit_summary: r.selector_hit_summary,
                reason_counts: r.reason_counts
            });
            totalRedacted += r.redacted_node_count;
            totalScanned += r.scanned_node_count;
        }
        catch (e) {
            errors.push({ surface_type: t, error: String(e) }); // 单 surface 失败不影响其它
        }
    }
    return { surfaces, errors, total_redacted: totalRedacted, total_scanned: totalScanned };
}
function enableVisiblePrivacyRedaction(opts) {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    store.visiblePrivacyEnabled = true;
    store.autoRedactEnabled = !opts || opts.autoRedact !== false; // 默认 true
    store.consecutiveObserverErrors = 0;
    store.observerHalted = false;
    // M3.7.4：先装 Privacy Gate 样式（尽早，让后续 pending 立即隐藏）
    (0, wa_privacy_gate_js_1.installPrivacyGateStyle)();
    const initial = scanAllSurfaces(opts && opts.surfaceTypes); // 初始一次性脱敏（含属性）
    // M3.7.3c/d + M3.8：装交互守卫（复制 / tel-mailto 链接点击 / Clipboard API 写入）
    (0, wa_interaction_guards_js_1.installCopyGuard)();
    (0, wa_interaction_guards_js_1.installClickGuard)();
    (0, wa_interaction_guards_js_1.installClipboardGuard)(); // 决定性：拦截 WhatsApp 复制菜单经 writeText 写原号
    // M3.7.4：Privacy Gate —— 含敏感的新/变化节点先隐藏后脱敏再显示（防闪现）+ 事件级防护
    const gateInit = (0, wa_privacy_gate_js_1.installPrivacyGate)();
    let observerStarted = false;
    if (store.autoRedactEnabled) {
        observerStarted = (0, wa_mutation_observer_js_1.startVisibleRedactionObserver)(() => {
            const s = (0, wa_visible_redaction_js_1.ensureVRStore)();
            if (!s.visiblePrivacyEnabled || !s.autoRedactEnabled)
                return;
            try {
                scanAllSurfaces(opts && opts.surfaceTypes); // 幂等增量脱敏
                s.consecutiveObserverErrors = 0;
            }
            catch (e) {
                s.consecutiveObserverErrors = (s.consecutiveObserverErrors || 0) + 1;
                s.lastObserverError = String(e);
                if ((s.consecutiveObserverErrors || 0) >= 3) {
                    (0, wa_mutation_observer_js_1.stopVisibleRedactionObserver)(); // 熔断：连续异常停 observer，保留已脱敏状态 + 诊断
                    s.observerHalted = true;
                }
            }
        }, { debounceMs: (opts && opts.debounceMs) || 150, minIntervalMs: (opts && opts.minIntervalMs) || 500, roots: opts && opts.roots });
    }
    return {
        op: "enable_visible_privacy",
        visible_privacy_redaction_default_on: true,
        auto_redact_enabled: !!store.autoRedactEnabled,
        observer_started: observerStarted,
        guards: (0, wa_interaction_guards_js_1.getGuardStatus)(),
        privacy_gate: (0, wa_privacy_gate_js_1.getPrivacyGateStatus)(),
        gate_initial_gated: gateInit.initial_gated,
        initial,
        status: (0, wa_visible_redaction_js_1.getVisibleRedactionStatus)(),
        no_dom_html_logged: true,
        no_chat_text_logged: true,
        no_send_action_confirmed: true,
        evidence_scope: "json_only"
    };
}
function disableVisiblePrivacyRedaction() {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    (0, wa_mutation_observer_js_1.stopVisibleRedactionObserver)();
    store.visiblePrivacyEnabled = false;
    store.autoRedactEnabled = false;
    const restored = (0, wa_visible_redaction_js_1.restoreRedactedTextNodes)();
    const restoredAttrs = (0, wa_visible_redaction_js_1.restoreRedactedAttributes)(); // 还原 title/aria-label/href 等
    (0, wa_visible_redaction_js_1.clearRedactionMarks)(); // 清残留文本标记
    (0, wa_interaction_guards_js_1.uninstallCopyGuard)(); // 卸守卫
    (0, wa_interaction_guards_js_1.uninstallClickGuard)();
    (0, wa_interaction_guards_js_1.uninstallClipboardGuard)(); // 还原 navigator.clipboard.writeText
    const gateMarksCleared = (0, wa_privacy_gate_js_1.uninstallPrivacyGate)(); // 停 gate observer + 卸事件守卫 + 移除 style + 清 privacy 标记
    const status = (0, wa_visible_redaction_js_1.getVisibleRedactionStatus)();
    const gate = (0, wa_privacy_gate_js_1.getPrivacyGateStatus)();
    return {
        op: "disable_visible_privacy",
        restored_node_count: restored,
        restored_attr_count: restoredAttrs,
        gate_marks_cleared: gateMarksCleared,
        privacy_gate_enabled: gate.privacy_gate_enabled,
        remaining_privacy_pending: gate.pending_surface_count,
        remaining_hx_redacted_nodes: status.remaining_hx_redacted_nodes,
        remaining_hx_redacted_attrs: status.remaining_hx_redacted_attrs,
        guards_active: (0, wa_interaction_guards_js_1.getGuardStatus)().copy_guard_installed || (0, wa_interaction_guards_js_1.getGuardStatus)().click_guard_installed || gate.gate_observer_running || gate.event_guards_installed,
        status,
        no_dom_html_logged: true,
        no_chat_text_logged: true,
        no_send_action_confirmed: true,
        evidence_scope: "json_only"
    };
}
function getAutoRedactionStatus() {
    const store = (0, wa_visible_redaction_js_1.ensureVRStore)();
    const base = (0, wa_visible_redaction_js_1.getVisibleRedactionStatus)();
    // 仅按属性名 / 链接 scheme 计数（不输出任何属性原文/值）
    const attrsByName = {};
    let telDisabled = 0;
    let mailtoDisabled = 0;
    for (const e of store.attrList || []) {
        attrsByName[e.attr] = (attrsByName[e.attr] || 0) + 1;
        if (e.linkDisabled && typeof e.original === "string") {
            if (/^tel:/i.test(e.original))
                telDisabled++;
            else if (/^mailto:/i.test(e.original))
                mailtoDisabled++;
        }
    }
    return {
        visible_privacy_redaction_enabled: !!store.visiblePrivacyEnabled,
        auto_redact_enabled: !!store.autoRedactEnabled,
        observer_running: (0, wa_mutation_observer_js_1.isVisibleRedactionObserverRunning)(),
        observer_halted: !!store.observerHalted,
        consecutive_observer_errors: store.consecutiveObserverErrors || 0,
        bubble_translation_demo_enabled: !!window.__hx?.snapshots?.length,
        total_redacted_nodes: base.total_redacted_nodes,
        by_surface: base.by_surface,
        remaining_hx_redacted_nodes: base.remaining_hx_redacted_nodes,
        total_redacted_attrs: base.total_redacted_attrs,
        remaining_hx_redacted_attrs: base.remaining_hx_redacted_attrs,
        redacted_attrs_by_name: attrsByName,
        tel_links_disabled: telDisabled,
        mailto_links_disabled: mailtoDisabled,
        guards: (0, wa_interaction_guards_js_1.getGuardStatus)(),
        privacy_gate: (0, wa_privacy_gate_js_1.getPrivacyGateStatus)(),
        no_chat_text_logged: true,
        evidence_scope: "json_only"
    };
}
/* ----------------------------- 注入构建器 ----------------------------- */
// 把引擎 + scanner + observer + 控制器全部函数串成一个闭包；CommonJS namespace/exports 引用以别名补齐。
function buildAutoEngineDefs() {
    return [
        "var redactText=" + redaction_js_1.redactText.toString() + ";",
        "var ensureVRStore=" + wa_visible_redaction_js_1.ensureVRStore.toString() + ";",
        "var hashStr=" + wa_visible_redaction_js_1.hashStr.toString() + ";",
        "var isSkippableParent=" + wa_visible_redaction_js_1.isSkippableParent.toString() + ";",
        "var createTextNodeFingerprint=" + wa_visible_redaction_js_1.createTextNodeFingerprint.toString() + ";",
        "var storeOriginalTextSnapshot=" + wa_visible_redaction_js_1.storeOriginalTextSnapshot.toString() + ";",
        "var findSensitiveTextNodes=" + wa_visible_redaction_js_1.findSensitiveTextNodes.toString() + ";",
        "var redactTextNodeInPlace=" + wa_visible_redaction_js_1.redactTextNodeInPlace.toString() + ";",
        "var restoreRedactedTextNodes=" + wa_visible_redaction_js_1.restoreRedactedTextNodes.toString() + ";",
        "var clearRedactionMarks=" + wa_visible_redaction_js_1.clearRedactionMarks.toString() + ";",
        "var getVisibleRedactionStatus=" + wa_visible_redaction_js_1.getVisibleRedactionStatus.toString() + ";",
        "var SENSITIVE_ATTRS=" + JSON.stringify(wa_visible_redaction_js_1.SENSITIVE_ATTRS) + ";",
        "var attrValueSensitive=" + wa_visible_redaction_js_1.attrValueSensitive.toString() + ";",
        "var findSensitiveAttrTargets=" + wa_visible_redaction_js_1.findSensitiveAttrTargets.toString() + ";",
        "var redactAttrInPlace=" + wa_visible_redaction_js_1.redactAttrInPlace.toString() + ";",
        "var redactAttributesInSurface=" + wa_visible_redaction_js_1.redactAttributesInSurface.toString() + ";",
        "var restoreRedactedAttributes=" + wa_visible_redaction_js_1.restoreRedactedAttributes.toString() + ";",
        "var SURFACE_DEFS=" + JSON.stringify(wa_surface_scanner_js_1.SURFACE_DEFS) + ";",
        "var resolveSurfaceRoot=" + wa_surface_scanner_js_1.resolveSurfaceRoot.toString() + ";",
        "var findVisibleSurfaces=" + wa_surface_scanner_js_1.findVisibleSurfaces.toString() + ";",
        "var scanSurface=" + wa_surface_scanner_js_1.scanSurface.toString() + ";",
        "var startVisibleRedactionObserver=" + wa_mutation_observer_js_1.startVisibleRedactionObserver.toString() + ";",
        "var stopVisibleRedactionObserver=" + wa_mutation_observer_js_1.stopVisibleRedactionObserver.toString() + ";",
        "var isVisibleRedactionObserverRunning=" + wa_mutation_observer_js_1.isVisibleRedactionObserverRunning.toString() + ";",
        "var CLICK_GUARD_EVENTS=" + JSON.stringify(["pointerdown", "mousedown", "click", "contextmenu", "auxclick"]) + ";",
        "var installCopyGuard=" + wa_interaction_guards_js_1.installCopyGuard.toString() + ";",
        "var uninstallCopyGuard=" + wa_interaction_guards_js_1.uninstallCopyGuard.toString() + ";",
        "var installClickGuard=" + wa_interaction_guards_js_1.installClickGuard.toString() + ";",
        "var uninstallClickGuard=" + wa_interaction_guards_js_1.uninstallClickGuard.toString() + ";",
        "var installClipboardGuard=" + wa_interaction_guards_js_1.installClipboardGuard.toString() + ";",
        "var uninstallClipboardGuard=" + wa_interaction_guards_js_1.uninstallClipboardGuard.toString() + ";",
        "var getGuardStatus=" + wa_interaction_guards_js_1.getGuardStatus.toString() + ";",
        "var GATE_STYLE_ID=" + JSON.stringify(wa_privacy_gate_js_1.GATE_STYLE_ID) + ";",
        "var GATE_VERSION=" + JSON.stringify(wa_privacy_gate_js_1.GATE_VERSION) + ";",
        "var GATE_TIMEOUT_MS=" + wa_privacy_gate_js_1.GATE_TIMEOUT_MS + ";",
        "var GATE_ROOTS=" + JSON.stringify(wa_privacy_gate_js_1.GATE_ROOTS) + ";",
        "var surfaceOf=" + wa_privacy_gate_js_1.surfaceOf.toString() + ";",
        "var nodeHasSensitive=" + wa_privacy_gate_js_1.nodeHasSensitive.toString() + ";",
        "var installPrivacyGateStyle=" + wa_privacy_gate_js_1.installPrivacyGateStyle.toString() + ";",
        "var startPrivacyGateObserver=" + wa_privacy_gate_js_1.startPrivacyGateObserver.toString() + ";",
        "var stopPrivacyGateObserver=" + wa_privacy_gate_js_1.stopPrivacyGateObserver.toString() + ";",
        "var installGateEventGuards=" + wa_privacy_gate_js_1.installGateEventGuards.toString() + ";",
        "var uninstallGateEventGuards=" + wa_privacy_gate_js_1.uninstallGateEventGuards.toString() + ";",
        "var markPending=" + wa_privacy_gate_js_1.markPending.toString() + ";",
        "var releaseReady=" + wa_privacy_gate_js_1.releaseReady.toString() + ";",
        "var processPendingSurface=" + wa_privacy_gate_js_1.processPendingSurface.toString() + ";",
        "var gateNode=" + wa_privacy_gate_js_1.gateNode.toString() + ";",
        "var installPrivacyGate=" + wa_privacy_gate_js_1.installPrivacyGate.toString() + ";",
        "var uninstallPrivacyGate=" + wa_privacy_gate_js_1.uninstallPrivacyGate.toString() + ";",
        "var getPrivacyGateStatus=" + wa_privacy_gate_js_1.getPrivacyGateStatus.toString() + ";",
        "var scanAllSurfaces=" + scanAllSurfaces.toString() + ";",
        "var enableVisiblePrivacyRedaction=" + enableVisiblePrivacyRedaction.toString() + ";",
        "var disableVisiblePrivacyRedaction=" + disableVisiblePrivacyRedaction.toString() + ";",
        "var getAutoRedactionStatus=" + getAutoRedactionStatus.toString() + ";",
        // CommonJS namespace/exports 别名（让 (0, ns.fn) / exports.SURFACE_DEFS / exports.SENSITIVE_ATTRS 解析）
        "var redaction_js_1={redactText:redactText};",
        "var wa_visible_redaction_js_1={ensureVRStore:ensureVRStore,hashStr:hashStr,createTextNodeFingerprint:createTextNodeFingerprint,isSkippableParent:isSkippableParent,storeOriginalTextSnapshot:storeOriginalTextSnapshot,findSensitiveTextNodes:findSensitiveTextNodes,redactTextNodeInPlace:redactTextNodeInPlace,restoreRedactedTextNodes:restoreRedactedTextNodes,clearRedactionMarks:clearRedactionMarks,getVisibleRedactionStatus:getVisibleRedactionStatus,attrValueSensitive:attrValueSensitive,findSensitiveAttrTargets:findSensitiveAttrTargets,redactAttrInPlace:redactAttrInPlace,redactAttributesInSurface:redactAttributesInSurface,restoreRedactedAttributes:restoreRedactedAttributes,SENSITIVE_ATTRS:SENSITIVE_ATTRS};",
        "var wa_surface_scanner_js_1={SURFACE_DEFS:SURFACE_DEFS,resolveSurfaceRoot:resolveSurfaceRoot,findVisibleSurfaces:findVisibleSurfaces,scanSurface:scanSurface};",
        "var wa_mutation_observer_js_1={startVisibleRedactionObserver:startVisibleRedactionObserver,stopVisibleRedactionObserver:stopVisibleRedactionObserver,isVisibleRedactionObserverRunning:isVisibleRedactionObserverRunning};",
        "var wa_interaction_guards_js_1={installCopyGuard:installCopyGuard,uninstallCopyGuard:uninstallCopyGuard,installClickGuard:installClickGuard,uninstallClickGuard:uninstallClickGuard,installClipboardGuard:installClipboardGuard,uninstallClipboardGuard:uninstallClipboardGuard,getGuardStatus:getGuardStatus};",
        "var wa_privacy_gate_js_1={installPrivacyGateStyle:installPrivacyGateStyle,installPrivacyGate:installPrivacyGate,uninstallPrivacyGate:uninstallPrivacyGate,startPrivacyGateObserver:startPrivacyGateObserver,stopPrivacyGateObserver:stopPrivacyGateObserver,installGateEventGuards:installGateEventGuards,uninstallGateEventGuards:uninstallGateEventGuards,markPending:markPending,releaseReady:releaseReady,processPendingSurface:processPendingSurface,gateNode:gateNode,surfaceOf:surfaceOf,nodeHasSensitive:nodeHasSensitive,getPrivacyGateStatus:getPrivacyGateStatus,GATE_STYLE_ID:GATE_STYLE_ID,GATE_VERSION:GATE_VERSION,GATE_TIMEOUT_MS:GATE_TIMEOUT_MS,GATE_ROOTS:GATE_ROOTS};",
        "var exports={SURFACE_DEFS:SURFACE_DEFS,SENSITIVE_ATTRS:SENSITIVE_ATTRS,GATE_STYLE_ID:GATE_STYLE_ID,GATE_VERSION:GATE_VERSION,GATE_TIMEOUT_MS:GATE_TIMEOUT_MS,GATE_ROOTS:GATE_ROOTS};"
    ].join("\n");
}
function buildAutoEnableInjection(opts) {
    const arg = JSON.stringify(opts || {});
    return "(function(){" + buildAutoEngineDefs() + "\nreturn enableVisiblePrivacyRedaction(" + arg + ");})()";
}
function buildAutoDisableInjection() {
    return "(function(){" + buildAutoEngineDefs() + "\nreturn disableVisiblePrivacyRedaction();})()";
}
function buildAutoStatusInjection() {
    return "(function(){" + buildAutoEngineDefs() + "\nreturn getAutoRedactionStatus();})()";
}
// 真机场景探针：返回当前自动脱敏状态（用于切会话/滚动/新消息后快照计数）。
function buildAutoSnapshotInjection() {
    return "(function(){" + buildAutoEngineDefs() +
        "\nvar st=getAutoRedactionStatus();" +
        "\nvar surfaces=findVisibleSurfaces();" +
        "\nreturn { op:'auto_snapshot', status:st, surfaces_present:surfaces, no_chat_text_logged:true, evidence_scope:'json_only' };})()";
}
