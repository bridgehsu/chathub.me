"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SURFACE_DEFS = void 0;
exports.resolveSurfaceRoot = resolveSurfaceRoot;
exports.findVisibleSurfaces = findVisibleSurfaces;
exports.scanSurface = scanSurface;
exports.buildCountInjection = buildCountInjection;
exports.buildEnableInjection = buildEnableInjection;
exports.buildRestoreInjection = buildRestoreInjection;
exports.buildStatusInjection = buildStatusInjection;
exports.buildFindSurfacesInjection = buildFindSurfacesInjection;
const redaction_js_1 = require("./redaction.js");
const wa_visible_redaction_js_1 = require("./wa-visible-redaction.js");
/*
 * M3.7.2 — surface scanner + 注入构建器。
 * 每个 surface 用有序多 selector fallback 定位 root，再在 root 内做就地脱敏。
 * JSON 证据仅含计数/selector 命中/reason，绝不含原文/脱敏文本/DOM HTML。
 */
// drawer-right 是联系人/群资料面板共同的可靠 root（来自 M3.7.1 真机采样），具体 *-info testid 作次级 fallback。
exports.SURFACE_DEFS = {
    conversation_bubble: ['#main [data-testid="conversation-panel-messages"]', "#main"],
    chat_list: ["#pane-side", '[data-testid="chat-list"]'],
    header: ["#main header"],
    contact_profile: ['[data-testid="drawer-right"]', 'div[data-testid*="contact-info" i]', '[data-testid="contact-info-drawer"]'],
    group_profile: ['[data-testid="drawer-right"]', 'div[data-testid*="group-info" i]', '[data-testid="group-info-drawer"]'],
    group_member_list: ['[data-testid*="participant" i]', 'div[data-testid*="member" i]', '[aria-label*="participant" i]'],
    search_results: ['[data-testid="search-results"]', 'div[data-testid*="search" i] [role="grid"]', '[aria-label*="Search results" i]'],
    tooltip_or_popover: ['[role="tooltip"]', '[role="menu"]', 'div[data-testid*="menu" i]', '[data-testid="popover"]']
};
function resolveSurfaceRoot(surfaceType) {
    const defs = exports.SURFACE_DEFS[surfaceType] || [];
    const summary = {};
    let root = null;
    let sel = "";
    for (const s of defs) {
        let n = 0;
        try {
            n = document.querySelectorAll(s).length;
        }
        catch {
            n = -1;
        }
        summary[s] = n;
        if (!root && n > 0) {
            root = document.querySelector(s);
            sel = s;
        }
    }
    return { root, root_selector: sel, selector_hit_summary: summary };
}
function findVisibleSurfaces() {
    const out = [];
    const types = Object.keys(exports.SURFACE_DEFS);
    for (const t of types) {
        const r = resolveSurfaceRoot(t);
        out.push({ surface_type: t, root_selector_hit: !!r.root, root_selector: r.root_selector, selector_hit_summary: r.selector_hit_summary });
    }
    return out;
}
function scanSurface(surfaceType, opts) {
    const resolved = resolveSurfaceRoot(surfaceType);
    const reason_counts = {};
    const base = {
        surface_type: surfaceType,
        selector_hit_summary: resolved.selector_hit_summary,
        reason_counts,
        restored_node_count: 0,
        no_dom_html_logged: true,
        no_chat_text_logged: true,
        no_send_action_confirmed: true,
        evidence_scope: "json_only"
    };
    if (!resolved.root) {
        return { ...base, status: "not_available", scanned_node_count: 0, redacted_node_count: 0, rejected_node_count: 0, scanned_attr_count: 0, redacted_attr_count: 0 };
    }
    const nodes = (0, wa_visible_redaction_js_1.findSensitiveTextNodes)(resolved.root);
    let redacted = 0;
    let rejected = 0;
    let scannedAttr = 0;
    let redactedAttr = 0;
    if (opts && opts.dryRun) {
        // 只读：统计剩余未脱敏敏感属性（已处理的在 attrSeen 中被跳过）
        scannedAttr = (0, wa_visible_redaction_js_1.findSensitiveAttrTargets)(resolved.root).length;
    }
    else {
        for (const n of nodes) {
            const r = (0, wa_visible_redaction_js_1.redactTextNodeInPlace)(n, surfaceType);
            if (r.redacted)
                redacted++;
            else {
                rejected++;
                const key = r.reason || "unknown";
                reason_counts[key] = (reason_counts[key] || 0) + 1;
            }
        }
        // M3.7.3a：同一 surface 内的敏感属性（title/aria-label/href 等）一并脱敏
        const a = (0, wa_visible_redaction_js_1.redactAttributesInSurface)(resolved.root, surfaceType);
        scannedAttr = a.scanned;
        redactedAttr = a.redacted;
        for (const k of Object.keys(a.reason_counts))
            reason_counts["attr_" + k] = (reason_counts["attr_" + k] || 0) + a.reason_counts[k];
    }
    return { ...base, status: "scanned", scanned_node_count: nodes.length, redacted_node_count: redacted, rejected_node_count: rejected, scanned_attr_count: scannedAttr, redacted_attr_count: redactedAttr };
}
/* ----------------------------- 注入构建器 ----------------------------- */
// 把引擎全部函数 + redactText + SURFACE_DEFS 串成同一闭包，供 webContents.executeJavaScript 注入。
// 注入页内 window.__hxVR 持久化，故每次注入重新定义函数、但操作的是持久化数据（支持 enable→restore 跨调用）。
function buildEngineDefs() {
    return [
        // 1) 裸函数定义（同模块内的互相调用编译为裸名，可直接解析）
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
        "var SURFACE_DEFS=" + JSON.stringify(exports.SURFACE_DEFS) + ";",
        "var resolveSurfaceRoot=" + resolveSurfaceRoot.toString() + ";",
        "var findVisibleSurfaces=" + findVisibleSurfaces.toString() + ";",
        "var scanSurface=" + scanSurface.toString() + ";",
        // 2) CommonJS 编译产物用 namespace/exports 限定引用（如 (0, redaction_js_1.redactText)、exports.SURFACE_DEFS、
        //    wa_visible_redaction_js_1.findSensitiveTextNodes）。在注入闭包内补别名让其解析。
        "var redaction_js_1={redactText:redactText};",
        "var wa_visible_redaction_js_1={ensureVRStore:ensureVRStore,hashStr:hashStr,createTextNodeFingerprint:createTextNodeFingerprint,isSkippableParent:isSkippableParent,storeOriginalTextSnapshot:storeOriginalTextSnapshot,findSensitiveTextNodes:findSensitiveTextNodes,redactTextNodeInPlace:redactTextNodeInPlace,restoreRedactedTextNodes:restoreRedactedTextNodes,clearRedactionMarks:clearRedactionMarks,getVisibleRedactionStatus:getVisibleRedactionStatus,attrValueSensitive:attrValueSensitive,findSensitiveAttrTargets:findSensitiveAttrTargets,redactAttrInPlace:redactAttrInPlace,redactAttributesInSurface:redactAttributesInSurface,restoreRedactedAttributes:restoreRedactedAttributes,SENSITIVE_ATTRS:SENSITIVE_ATTRS};",
        "var exports={SURFACE_DEFS:SURFACE_DEFS,SENSITIVE_ATTRS:SENSITIVE_ATTRS};"
    ].join("\n");
}
// 只读计数（处理前），不脱敏、不改 DOM、不置 enabled。
function buildCountInjection(surfaceTypes) {
    const arg = JSON.stringify(surfaceTypes || null);
    return "(function(){" + buildEngineDefs() +
        "\nvar __types=" + arg + " || Object.keys(SURFACE_DEFS);" +
        "\nvar results=[]; for (var i=0;i<__types.length;i++){ try { results.push(scanSurface(__types[i],{dryRun:true})); } catch(e){ results.push({surface_type:__types[i],status:'error',error:String(e),scanned_node_count:0,redacted_node_count:0,rejected_node_count:0}); } }" +
        "\nreturn { op:'count', surfaces:results, no_dom_html_logged:true, no_chat_text_logged:true, no_send_action_confirmed:true, evidence_scope:'json_only' };" +
        "})()";
}
// 启用可见脱敏：就地脱敏指定 surface（默认全部），置 enabled=true。
function buildEnableInjection(surfaceTypes) {
    const arg = JSON.stringify(surfaceTypes || null);
    return "(function(){" + buildEngineDefs() +
        "\nvar __types=" + arg + " || Object.keys(SURFACE_DEFS);" +
        "\nvar __store=ensureVRStore(); __store.enabled=true;" +
        "\nvar results=[]; for (var i=0;i<__types.length;i++){ try { results.push(scanSurface(__types[i])); } catch(e){ results.push({surface_type:__types[i],status:'error',error:String(e),scanned_node_count:0,redacted_node_count:0,rejected_node_count:0}); } }" +
        "\nvar status=getVisibleRedactionStatus();" +
        "\nreturn { op:'enable', surfaces:results, status:status, no_dom_html_logged:true, no_chat_text_logged:true, no_send_action_confirmed:true, evidence_scope:'json_only' };" +
        "})()";
}
// 还原：恢复原文，置 enabled=false。
function buildRestoreInjection(surfaceType) {
    const arg = surfaceType ? JSON.stringify(surfaceType) : "undefined";
    return "(function(){" + buildEngineDefs() +
        "\nvar restored=restoreRedactedTextNodes(" + arg + ");" +
        "\nvar __store=ensureVRStore(); __store.enabled=false;" +
        "\nvar status=getVisibleRedactionStatus();" +
        "\nreturn { op:'restore', restored_node_count:restored, remaining_hx_redacted_nodes:status.remaining_hx_redacted_nodes, status:status, no_dom_html_logged:true, no_chat_text_logged:true, no_send_action_confirmed:true, evidence_scope:'json_only' };" +
        "})()";
}
function buildStatusInjection() {
    return "(function(){" + buildEngineDefs() + "\nreturn getVisibleRedactionStatus();})()";
}
function buildFindSurfacesInjection() {
    return "(function(){" + buildEngineDefs() + "\nreturn { op:'find_surfaces', surfaces:findVisibleSurfaces(), no_chat_text_logged:true, evidence_scope:'json_only' };})()";
}
