import { buildRedactTextInjectionSource } from "./redaction.js";
import {
  ensureVRStore,
  hashStr,
  isSkippableParent,
  createTextNodeFingerprint,
  storeOriginalTextSnapshot,
  findSensitiveTextNodes,
  redactTextNodeInPlace,
  restoreRedactedTextNodes,
  clearRedactionMarks,
  getVisibleRedactionStatus,
  attrValueSensitive,
  findSensitiveAttrTargets,
  redactAttrInPlace,
  redactAttributesInSurface,
  restoreRedactedAttributes,
  SENSITIVE_ATTRS
} from "./wa-visible-redaction.js";
import { SURFACE_DEFS, resolveSurfaceRoot, findVisibleSurfaces, scanSurface } from "./wa-surface-scanner.js";
import { startVisibleRedactionObserver, stopVisibleRedactionObserver, isVisibleRedactionObserverRunning } from "./wa-mutation-observer.js";
import { installCopyGuard, uninstallCopyGuard, installClickGuard, uninstallClickGuard, installClipboardGuard, uninstallClipboardGuard, getGuardStatus } from "./wa-interaction-guards.js";
import {
  installPrivacyGateStyle,
  installPrivacyGate,
  uninstallPrivacyGate,
  startPrivacyGateObserver,
  stopPrivacyGateObserver,
  installGateEventGuards,
  uninstallGateEventGuards,
  markPending,
  releaseReady,
  processPendingSurface,
  gateNode,
  surfaceOf,
  nodeHasSensitive,
  getPrivacyGateStatus,
  GATE_STYLE_ID,
  GATE_VERSION,
  GATE_TIMEOUT_MS,
  GATE_ROOTS
} from "./wa-privacy-gate.js";

/*
 * M3.7.3 — 自动脱敏控制器（两个独立开关）。
 *   Visible Privacy Redaction（默认 ON）：手机号/邮箱/地址/银行卡/加密地址/助记词 可见脱敏，覆盖全部 surface，独立于翻译。
 *   Bubble Translation Demo（默认 OFF，由 M3.4/M3.5 的 window.__hx 单独控制）：不在此模块。
 * enable：初始全量脱敏 + 启动 observer（自动增量脱敏，幂等）。disable：停 observer + restore（remaining=0）。
 * 红线：无发送/插入/Enter/翻译API/AI/入库/overlay；JSON 仅计数/surface/状态/selector/reason。
 */

// 全量扫描所有（或指定）surface，逐 surface error boundary：单个失败不影响其它。
export function scanAllSurfaces(surfaceTypes?: string[]): {
  surfaces: { surface_type: string; status: string; scanned_node_count: number; redacted_node_count: number; rejected_node_count: number; selector_hit_summary: Record<string, number>; reason_counts: Record<string, number> }[];
  errors: { surface_type: string; error: string }[];
  total_redacted: number;
  total_scanned: number;
} {
  const types = surfaceTypes && surfaceTypes.length ? surfaceTypes : Object.keys(SURFACE_DEFS);
  const surfaces: { surface_type: string; status: string; scanned_node_count: number; redacted_node_count: number; rejected_node_count: number; selector_hit_summary: Record<string, number>; reason_counts: Record<string, number> }[] = [];
  const errors: { surface_type: string; error: string }[] = [];
  let totalRedacted = 0;
  let totalScanned = 0;
  for (const t of types) {
    try {
      const r = scanSurface(t);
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
    } catch (e) {
      errors.push({ surface_type: t, error: String(e) }); // 单 surface 失败不影响其它
    }
  }
  return { surfaces, errors, total_redacted: totalRedacted, total_scanned: totalScanned };
}

export function enableVisiblePrivacyRedaction(opts?: { autoRedact?: boolean; debounceMs?: number; minIntervalMs?: number; roots?: string[]; surfaceTypes?: string[] }): Record<string, unknown> {
  const store = ensureVRStore();
  store.visiblePrivacyEnabled = true;
  store.autoRedactEnabled = !opts || opts.autoRedact !== false; // 默认 true
  store.consecutiveObserverErrors = 0;
  store.observerHalted = false;
  // M3.7.4：先装 Privacy Gate 样式（尽早，让后续 pending 立即隐藏）
  installPrivacyGateStyle();
  const initial = scanAllSurfaces(opts && opts.surfaceTypes); // 初始一次性脱敏（含属性）
  // M3.7.3c/d + M3.8：装交互守卫（复制 / tel-mailto 链接点击 / Clipboard API 写入）
  installCopyGuard();
  installClickGuard();
  installClipboardGuard(); // 决定性：拦截 WhatsApp 复制菜单经 writeText 写原号
  // M3.7.4：Privacy Gate —— 含敏感的新/变化节点先隐藏后脱敏再显示（防闪现）+ 事件级防护
  const gateInit = installPrivacyGate();
  let observerStarted = false;
  if (store.autoRedactEnabled) {
    observerStarted = startVisibleRedactionObserver(
      () => {
        const s = ensureVRStore();
        if (!s.visiblePrivacyEnabled || !s.autoRedactEnabled) return;
        try {
          scanAllSurfaces(opts && opts.surfaceTypes); // 幂等增量脱敏
          s.consecutiveObserverErrors = 0;
        } catch (e) {
          s.consecutiveObserverErrors = (s.consecutiveObserverErrors || 0) + 1;
          s.lastObserverError = String(e);
          if ((s.consecutiveObserverErrors || 0) >= 3) {
            stopVisibleRedactionObserver(); // 熔断：连续异常停 observer，保留已脱敏状态 + 诊断
            s.observerHalted = true;
          }
        }
      },
      { debounceMs: (opts && opts.debounceMs) || 150, minIntervalMs: (opts && opts.minIntervalMs) || 500, roots: opts && opts.roots }
    );
  }
  return {
    op: "enable_visible_privacy",
    visible_privacy_redaction_default_on: true,
    auto_redact_enabled: !!store.autoRedactEnabled,
    observer_started: observerStarted,
    guards: getGuardStatus(),
    privacy_gate: getPrivacyGateStatus(),
    gate_initial_gated: gateInit.initial_gated,
    initial,
    status: getVisibleRedactionStatus(),
    no_dom_html_logged: true,
    no_chat_text_logged: true,
    no_send_action_confirmed: true,
    evidence_scope: "json_only"
  };
}

export function disableVisiblePrivacyRedaction(): Record<string, unknown> {
  const store = ensureVRStore();
  stopVisibleRedactionObserver();
  store.visiblePrivacyEnabled = false;
  store.autoRedactEnabled = false;
  const restored = restoreRedactedTextNodes();
  const restoredAttrs = restoreRedactedAttributes(); // 还原 title/aria-label/href 等
  clearRedactionMarks(); // 清残留文本标记
  uninstallCopyGuard(); // 卸守卫
  uninstallClickGuard();
  uninstallClipboardGuard(); // 还原 navigator.clipboard.writeText
  const gateMarksCleared = uninstallPrivacyGate(); // 停 gate observer + 卸事件守卫 + 移除 style + 清 privacy 标记
  const status = getVisibleRedactionStatus();
  const gate = getPrivacyGateStatus();
  return {
    op: "disable_visible_privacy",
    restored_node_count: restored,
    restored_attr_count: restoredAttrs,
    gate_marks_cleared: gateMarksCleared,
    privacy_gate_enabled: gate.privacy_gate_enabled,
    remaining_privacy_pending: gate.pending_surface_count,
    remaining_hx_redacted_nodes: status.remaining_hx_redacted_nodes,
    remaining_hx_redacted_attrs: status.remaining_hx_redacted_attrs,
    guards_active: getGuardStatus().copy_guard_installed || getGuardStatus().click_guard_installed || gate.gate_observer_running || gate.event_guards_installed,
    status,
    no_dom_html_logged: true,
    no_chat_text_logged: true,
    no_send_action_confirmed: true,
    evidence_scope: "json_only"
  };
}

export function getAutoRedactionStatus(): Record<string, unknown> {
  const store = ensureVRStore();
  const base = getVisibleRedactionStatus();
  // 仅按属性名 / 链接 scheme 计数（不输出任何属性原文/值）
  const attrsByName: Record<string, number> = {};
  let telDisabled = 0;
  let mailtoDisabled = 0;
  for (const e of store.attrList || []) {
    attrsByName[e.attr] = (attrsByName[e.attr] || 0) + 1;
    if (e.linkDisabled && typeof e.original === "string") {
      if (/^tel:/i.test(e.original)) telDisabled++;
      else if (/^mailto:/i.test(e.original)) mailtoDisabled++;
    }
  }
  return {
    visible_privacy_redaction_enabled: !!store.visiblePrivacyEnabled,
    auto_redact_enabled: !!store.autoRedactEnabled,
    observer_running: isVisibleRedactionObserverRunning(),
    observer_halted: !!store.observerHalted,
    consecutive_observer_errors: store.consecutiveObserverErrors || 0,
    bubble_translation_demo_enabled: !!(window as unknown as { __hx?: { snapshots?: unknown[] } }).__hx?.snapshots?.length,
    total_redacted_nodes: base.total_redacted_nodes,
    by_surface: base.by_surface,
    remaining_hx_redacted_nodes: base.remaining_hx_redacted_nodes,
    total_redacted_attrs: base.total_redacted_attrs,
    remaining_hx_redacted_attrs: base.remaining_hx_redacted_attrs,
    redacted_attrs_by_name: attrsByName,
    tel_links_disabled: telDisabled,
    mailto_links_disabled: mailtoDisabled,
    guards: getGuardStatus(),
    privacy_gate: getPrivacyGateStatus(),
    no_chat_text_logged: true,
    evidence_scope: "json_only"
  };
}

/* ----------------------------- 注入构建器 ----------------------------- */
// 把引擎 + scanner + observer + 控制器全部函数串成一个闭包；CommonJS namespace/exports 引用以别名补齐。
function buildAutoEngineDefs(): string {
  return [
    buildRedactTextInjectionSource(),
    "var ensureVRStore=" + ensureVRStore.toString() + ";",
    "var hashStr=" + hashStr.toString() + ";",
    "var isSkippableParent=" + isSkippableParent.toString() + ";",
    "var createTextNodeFingerprint=" + createTextNodeFingerprint.toString() + ";",
    "var storeOriginalTextSnapshot=" + storeOriginalTextSnapshot.toString() + ";",
    "var findSensitiveTextNodes=" + findSensitiveTextNodes.toString() + ";",
    "var redactTextNodeInPlace=" + redactTextNodeInPlace.toString() + ";",
    "var restoreRedactedTextNodes=" + restoreRedactedTextNodes.toString() + ";",
    "var clearRedactionMarks=" + clearRedactionMarks.toString() + ";",
    "var getVisibleRedactionStatus=" + getVisibleRedactionStatus.toString() + ";",
    "var SENSITIVE_ATTRS=" + JSON.stringify(SENSITIVE_ATTRS) + ";",
    "var attrValueSensitive=" + attrValueSensitive.toString() + ";",
    "var findSensitiveAttrTargets=" + findSensitiveAttrTargets.toString() + ";",
    "var redactAttrInPlace=" + redactAttrInPlace.toString() + ";",
    "var redactAttributesInSurface=" + redactAttributesInSurface.toString() + ";",
    "var restoreRedactedAttributes=" + restoreRedactedAttributes.toString() + ";",
    "var SURFACE_DEFS=" + JSON.stringify(SURFACE_DEFS) + ";",
    "var resolveSurfaceRoot=" + resolveSurfaceRoot.toString() + ";",
    "var findVisibleSurfaces=" + findVisibleSurfaces.toString() + ";",
    "var scanSurface=" + scanSurface.toString() + ";",
    "var startVisibleRedactionObserver=" + startVisibleRedactionObserver.toString() + ";",
    "var stopVisibleRedactionObserver=" + stopVisibleRedactionObserver.toString() + ";",
    "var isVisibleRedactionObserverRunning=" + isVisibleRedactionObserverRunning.toString() + ";",
    "var CLICK_GUARD_EVENTS=" + JSON.stringify(["pointerdown", "mousedown", "click", "contextmenu", "auxclick"]) + ";",
    "var installCopyGuard=" + installCopyGuard.toString() + ";",
    "var uninstallCopyGuard=" + uninstallCopyGuard.toString() + ";",
    "var installClickGuard=" + installClickGuard.toString() + ";",
    "var uninstallClickGuard=" + uninstallClickGuard.toString() + ";",
    "var installClipboardGuard=" + installClipboardGuard.toString() + ";",
    "var uninstallClipboardGuard=" + uninstallClipboardGuard.toString() + ";",
    "var getGuardStatus=" + getGuardStatus.toString() + ";",
    "var GATE_STYLE_ID=" + JSON.stringify(GATE_STYLE_ID) + ";",
    "var GATE_VERSION=" + JSON.stringify(GATE_VERSION) + ";",
    "var GATE_TIMEOUT_MS=" + GATE_TIMEOUT_MS + ";",
    "var GATE_ROOTS=" + JSON.stringify(GATE_ROOTS) + ";",
    "var surfaceOf=" + surfaceOf.toString() + ";",
    "var nodeHasSensitive=" + nodeHasSensitive.toString() + ";",
    "var installPrivacyGateStyle=" + installPrivacyGateStyle.toString() + ";",
    "var startPrivacyGateObserver=" + startPrivacyGateObserver.toString() + ";",
    "var stopPrivacyGateObserver=" + stopPrivacyGateObserver.toString() + ";",
    "var installGateEventGuards=" + installGateEventGuards.toString() + ";",
    "var uninstallGateEventGuards=" + uninstallGateEventGuards.toString() + ";",
    "var markPending=" + markPending.toString() + ";",
    "var releaseReady=" + releaseReady.toString() + ";",
    "var processPendingSurface=" + processPendingSurface.toString() + ";",
    "var gateNode=" + gateNode.toString() + ";",
    "var installPrivacyGate=" + installPrivacyGate.toString() + ";",
    "var uninstallPrivacyGate=" + uninstallPrivacyGate.toString() + ";",
    "var getPrivacyGateStatus=" + getPrivacyGateStatus.toString() + ";",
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

export function buildAutoEnableInjection(opts?: { autoRedact?: boolean; debounceMs?: number; minIntervalMs?: number; surfaceTypes?: string[] }): string {
  const arg = JSON.stringify(opts || {});
  return "(function(){" + buildAutoEngineDefs() + "\nreturn enableVisiblePrivacyRedaction(" + arg + ");})()";
}

export function buildAutoDisableInjection(): string {
  return "(function(){" + buildAutoEngineDefs() + "\nreturn disableVisiblePrivacyRedaction();})()";
}

export function buildAutoStatusInjection(): string {
  return "(function(){" + buildAutoEngineDefs() + "\nreturn getAutoRedactionStatus();})()";
}

// 真机场景探针：返回当前自动脱敏状态（用于切会话/滚动/新消息后快照计数）。
export function buildAutoSnapshotInjection(): string {
  return "(function(){" + buildAutoEngineDefs() +
    "\nvar st=getAutoRedactionStatus();" +
    "\nvar surfaces=findVisibleSurfaces();" +
    "\nreturn { op:'auto_snapshot', status:st, surfaces_present:surfaces, no_chat_text_logged:true, evidence_scope:'json_only' };})()";
}
