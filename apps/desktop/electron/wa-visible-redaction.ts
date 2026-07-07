import { redactText } from "./redaction.js";

/*
 * M3.7.2 — 通用 WhatsApp 可见区域脱敏引擎（本地、就地、可逆、幂等）。
 * 红线：只改文本节点 nodeValue；无 overlay/遮罩/absolute/外置块；不动 DOM 结构；
 *       原文仅存内存 snapshot（window.__hxVR），不写日志/JSON；
 *       独立命名空间（__hxVR / data-hx-vr），与 M3.4/M3.5 气泡翻译（__hx / data-hx-processed）完全隔离；
 *       隐私脱敏不依赖「气泡翻译」开关。
 * 自包含：每个函数经 Function.toString() 注入，同源用于 jsdom 单测。
 */

export type SurfaceType =
  | "conversation_bubble"
  | "chat_list"
  | "header"
  | "contact_profile"
  | "group_profile"
  | "group_member_list"
  | "search_results"
  | "tooltip_or_popover";

interface VREntry {
  node: Text;
  surface: string;
  fingerprint: string;
  original: string;
  parent: Element | null;
}

interface VRStore {
  list: VREntry[];
  nodes: Set<Node>;
  enabled: boolean;
  version: string;
  // M3.7.3 observer / 两个独立开关 / 熔断（注入间经 window.__hxVR 持久化）
  visiblePrivacyEnabled?: boolean;
  autoRedactEnabled?: boolean;
  observer?: MutationObserver | null;
  observerTimer?: ReturnType<typeof setTimeout> | null;
  observerScheduled?: boolean;
  observerLastRun?: number;
  observerRoots?: string[];
  consecutiveObserverErrors?: number;
  lastObserverError?: string;
  observerHalted?: boolean;
  // M3.7.3a/c 属性脱敏（title/aria-label/href 等）
  attrList?: VRAttrEntry[];
  attrSeen?: WeakMap<Element, Set<string>>;
  // M3.7.3c/d 交互守卫句柄 + 计数（不存任何原文）
  copyHandler?: ((e: Event) => void) | null;
  clickHandler?: ((e: Event) => void) | null;
  clickGuardEvents?: string[];
  copyGuardTriggered?: number;
  copyPassthrough?: number;
  linkClicksBlocked?: number;
  // M3.8 Clipboard API 守卫（拦截 WhatsApp「复制电话号码」菜单经 writeText 写原号）
  clipboardWriteOrig?: ((t: string) => Promise<void>) | null;
  execCommandOrig?: ((c: string, ui?: boolean, v?: string) => boolean) | null;
  clipboardRedacted?: number;
  clipboardPassthrough?: number;
  // M3.7.4 Privacy Gate（默认隐藏直到脱敏完成，防未脱敏闪现）
  gateEnabled?: boolean;
  gateObserver?: MutationObserver | null;
  gatePendingStart?: WeakMap<Element, number>;
  gateTimers?: WeakMap<Element, ReturnType<typeof setTimeout>>;
  gateMaxPendingMs?: number;
  gateReleased?: number;
  gateLeakPrevented?: number;
  gateTimeoutCount?: number;
  gatePlaceholderCount?: number;
  gateMouseHandler?: ((e: Event) => void) | null;
  gateContextHandler?: ((e: Event) => void) | null;
}

interface VRAttrEntry {
  el: Element;
  attr: string;
  original: string | null;
  surface: string;
  fingerprint: string;
  linkDisabled?: boolean;
}

export function ensureVRStore(): VRStore {
  const w = window as unknown as { __hxVR?: VRStore };
  if (!w.__hxVR) w.__hxVR = { list: [], nodes: new Set(), enabled: false, version: "m3.7.2" };
  return w.__hxVR;
}

export function hashStr(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// 文本节点指纹：DOM 路径(标签+序号，最多 5 层) + 文本长度 + 文本哈希。仅用于标记/快照键，不含明文。
export function createTextNodeFingerprint(node: Text): string {
  let path = "";
  let el: Element | null = node.parentElement;
  let depth = 0;
  while (el && depth < 5) {
    const parent: Element | null = el.parentElement;
    let idx = 0;
    if (parent) idx = Array.prototype.indexOf.call(parent.children, el);
    path = el.tagName.toLowerCase() + ":" + idx + ">" + path;
    el = parent;
    depth++;
  }
  const v = node.nodeValue || "";
  return hashStr(path + "|" + v.length + "|" + v);
}

// 跳过规则：HX UI / footer / 输入框 / 发送按钮 / script-style-svg-canvas-img / aria-hidden / 已被气泡翻译处理的节点。
export function isSkippableParent(el: Element | null): boolean {
  if (!el) return true;
  const tag = el.tagName ? el.tagName.toLowerCase() : "";
  if (["script", "style", "svg", "canvas", "noscript", "img"].indexOf(tag) >= 0) return true;
  if (el.closest("svg") || el.closest("canvas")) return true; // svg/canvas 内的文本（如 <text>）一并跳过
  if (el.closest("footer")) return true; // 输入区
  if (el.closest('[contenteditable="true"]')) return true; // 输入框
  if (el.closest('[data-testid="send"]') || el.closest('span[data-icon="send"]') || el.closest('button[aria-label*="Send" i]')) return true; // 发送按钮
  if (el.closest('[aria-hidden="true"]')) return true;
  if (el.closest("[data-hx-ui]") || el.closest(".hx-root") || el.closest("[data-hx-app]")) return true; // HX 自有 UI
  if (el.closest("[data-hx-processed]")) return true; // 已由气泡翻译(M3.4/M3.5)处理，避免二次脱敏
  return false;
}

export function storeOriginalTextSnapshot(node: Text, surface: string, fingerprint: string): void {
  const store = ensureVRStore();
  store.list.push({ node, surface, fingerprint, original: node.nodeValue || "", parent: node.parentElement });
  store.nodes.add(node);
}

// 在 root 子树内找出"敏感且未处理"的文本节点。普通文本(redactText 无变化)/空文本/跳过区/已处理 → 排除。
export function findSensitiveTextNodes(root: Element): Text[] {
  const store = ensureVRStore();
  const out: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n: Node): number => {
      const raw = n.nodeValue || "";
      if (!raw.trim()) return NodeFilter.FILTER_REJECT;
      if (isSkippableParent((n as Text).parentElement)) return NodeFilter.FILTER_REJECT;
      if (store.nodes.has(n)) return NodeFilter.FILTER_REJECT; // 已处理 → 幂等
      let red;
      try { red = redactText(raw); } catch { return NodeFilter.FILTER_REJECT; }
      if (red.redacted === raw) return NodeFilter.FILTER_REJECT; // 普通文本不处理
      return NodeFilter.FILTER_ACCEPT;
    }
  } as unknown as NodeFilter);
  let node: Node | null;
  while ((node = walker.nextNode())) out.push(node as Text);
  return out;
}

// 就地脱敏单个文本节点：只改 nodeValue；存原文 snapshot；父元素打标记。可逆 + 幂等。
export function redactTextNodeInPlace(node: Text, surfaceType: string): { redacted: boolean; reason?: string } {
  const store = ensureVRStore();
  if (store.nodes.has(node)) return { redacted: false, reason: "already_redacted" };
  const parent = node.parentElement;
  if (isSkippableParent(parent)) return { redacted: false, reason: "skipped_scope" };
  const v = node.nodeValue || "";
  if (!v.trim()) return { redacted: false, reason: "empty_text" };
  let red;
  try { red = redactText(v); } catch { return { redacted: false, reason: "redact_error" }; }
  if (red.redacted === v) return { redacted: false, reason: "not_sensitive" };
  const fp = createTextNodeFingerprint(node);
  storeOriginalTextSnapshot(node, surfaceType, fp);
  node.nodeValue = red.redacted; // 只改文本，不动结构
  if (parent) {
    parent.setAttribute("data-hx-vr", "1");
    parent.setAttribute("data-hx-redacted", "1");
    parent.setAttribute("data-hx-surface", surfaceType);
    parent.setAttribute("data-hx-fingerprint", fp);
  }
  return { redacted: true };
}

// 还原：把脱敏文本节点恢复为原文；按 surface 过滤可选。返回还原数。
export function restoreRedactedTextNodes(surfaceType?: string): number {
  const store = ensureVRStore();
  let restored = 0;
  const keep: VREntry[] = [];
  for (const entry of store.list) {
    if (surfaceType && entry.surface !== surfaceType) { keep.push(entry); continue; }
    try {
      if (entry.node) entry.node.nodeValue = entry.original;
      store.nodes.delete(entry.node);
      restored++;
    } catch { keep.push(entry); }
  }
  store.list = keep;
  clearRedactionMarks(surfaceType);
  return restored;
}

// 清理 data-hx-vr / data-hx-redacted / data-hx-surface / data-hx-fingerprint 标记。返回清理元素数。
export function clearRedactionMarks(surfaceType?: string): number {
  const sel = surfaceType ? '[data-hx-vr][data-hx-surface="' + surfaceType + '"]' : "[data-hx-vr]";
  const els = document.querySelectorAll(sel);
  let cleared = 0;
  els.forEach((el) => {
    el.removeAttribute("data-hx-vr");
    el.removeAttribute("data-hx-redacted");
    el.removeAttribute("data-hx-surface");
    el.removeAttribute("data-hx-fingerprint");
    cleared++;
  });
  return cleared;
}

export function getVisibleRedactionStatus(): {
  enabled: boolean;
  version: string;
  total_redacted_nodes: number;
  by_surface: Record<string, number>;
  remaining_hx_redacted_nodes: number;
  total_redacted_attrs: number;
  remaining_hx_redacted_attrs: number;
} {
  const store = ensureVRStore();
  const bySurface: Record<string, number> = {};
  for (const e of store.list) bySurface[e.surface] = (bySurface[e.surface] || 0) + 1;
  return {
    enabled: !!store.enabled,
    version: store.version || "m3.7.2",
    total_redacted_nodes: store.list.length,
    by_surface: bySurface,
    remaining_hx_redacted_nodes: document.querySelectorAll("[data-hx-vr]").length,
    total_redacted_attrs: (store.attrList || []).length,
    remaining_hx_redacted_attrs: document.querySelectorAll("[data-hx-vr-attr-redacted]").length
  };
}

/* ----------------------- M3.7.3a 属性脱敏 ----------------------- */
// 可见 tooltip / 链接 / 无障碍标签来源属性。data-testid 只读不改（用于定位）。
export const SENSITIVE_ATTRS = ["title", "aria-label", "alt", "data-plain-text", "data-pre-plain-text", "data-tooltip", "href"];

// 属性值是否含敏感信息。href 仅处理 tel:/mailto: 或值本身命中脱敏。
export function attrValueSensitive(name: string, value: string | null): boolean {
  if (!value) return false;
  try {
    if (name === "href") {
      const m = /^(tel:|mailto:)/i.exec(value);
      if (m) { const tail = value.slice(m[0].length); return redactText(tail).redacted !== tail; }
      return redactText(value).redacted !== value;
    }
    return redactText(value).redacted !== value;
  } catch { return false; }
}

// 在 root 内找出"含敏感属性且未处理"的 (元素,属性) 候选。
export function findSensitiveAttrTargets(root: Element): { el: Element; attr: string }[] {
  const store = ensureVRStore();
  if (!store.attrSeen) store.attrSeen = new WeakMap();
  const out: { el: Element; attr: string }[] = [];
  const els = root.querySelectorAll("*");
  els.forEach((el) => {
    if (isSkippableParent(el)) return;
    const seen = store.attrSeen!.get(el);
    for (const attr of SENSITIVE_ATTRS) {
      if (!el.hasAttribute(attr)) continue;
      if (seen && seen.has(attr)) continue; // 已处理 → 幂等
      if (attrValueSensitive(attr, el.getAttribute(attr))) out.push({ el, attr });
    }
  });
  return out;
}

// 就地脱敏单个属性：tel:/mailto: 的 href 改为安全占位并禁用链接，其余用 redactText 替换。可逆 + 幂等。
export function redactAttrInPlace(el: Element, attr: string, surfaceType: string): { redacted: boolean; reason?: string } {
  const store = ensureVRStore();
  if (!store.attrList) store.attrList = [];
  if (!store.attrSeen) store.attrSeen = new WeakMap();
  const seen = store.attrSeen.get(el);
  if (seen && seen.has(attr)) return { redacted: false, reason: "already_redacted" };
  if (isSkippableParent(el)) return { redacted: false, reason: "skipped_scope" };
  const value = el.getAttribute(attr);
  if (!attrValueSensitive(attr, value)) return { redacted: false, reason: "not_sensitive" };
  const fp = hashStr((el.tagName || "") + "|" + attr + "|" + (value || "").length);
  let linkDisabled = false;
  let redactedVal: string;
  if (attr === "href" && /^(tel:|mailto:)/i.test(value || "")) {
    redactedVal = "#hx-redacted"; // 不在可访问属性中保留原始 tel/mailto
    linkDisabled = true;
  } else {
    redactedVal = redactText(value || "").redacted;
  }
  store.attrList.push({ el, attr, original: value, surface: surfaceType, fingerprint: fp, linkDisabled });
  if (!seen) store.attrSeen.set(el, new Set([attr]));
  else seen.add(attr);
  el.setAttribute(attr, redactedVal);
  el.setAttribute("data-hx-vr-attr-redacted", "true");
  el.setAttribute("data-hx-vr-surface", surfaceType);
  el.setAttribute("data-hx-vr-attr-fingerprint", fp);
  if (linkDisabled) el.setAttribute("data-hx-vr-link-disabled", "true");
  return { redacted: true };
}

// 在 surface root 内批量脱敏敏感属性，返回计数。
export function redactAttributesInSurface(root: Element, surfaceType: string): { scanned: number; redacted: number; rejected: number; reason_counts: Record<string, number> } {
  const targets = findSensitiveAttrTargets(root);
  let redacted = 0;
  let rejected = 0;
  const reason_counts: Record<string, number> = {};
  for (const t of targets) {
    const r = redactAttrInPlace(t.el, t.attr, surfaceType);
    if (r.redacted) redacted++;
    else { rejected++; const k = r.reason || "unknown"; reason_counts[k] = (reason_counts[k] || 0) + 1; }
  }
  return { scanned: targets.length, redacted, rejected, reason_counts };
}

// 还原属性 + 移除属性标记。返回还原数。
export function restoreRedactedAttributes(surfaceType?: string): number {
  const store = ensureVRStore();
  if (!store.attrList) return 0;
  let restored = 0;
  const keep: VRAttrEntry[] = [];
  for (const e of store.attrList) {
    if (surfaceType && e.surface !== surfaceType) { keep.push(e); continue; }
    try {
      if (e.original === null) e.el.removeAttribute(e.attr);
      else e.el.setAttribute(e.attr, e.original);
      e.el.removeAttribute("data-hx-vr-attr-redacted");
      e.el.removeAttribute("data-hx-vr-attr-fingerprint");
      if (e.linkDisabled) e.el.removeAttribute("data-hx-vr-link-disabled");
      const seen = store.attrSeen && store.attrSeen.get(e.el);
      if (seen) seen.delete(e.attr);
      restored++;
    } catch { keep.push(e); }
  }
  store.attrList = keep;
  return restored;
}
