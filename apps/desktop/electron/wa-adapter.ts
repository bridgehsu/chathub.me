/*
 * MVP 3 / M3.2 — WhatsApp Bubble Adapter（基础实现）。
 * 红线：dry-run 默认只读；不写 data-hx-* 到真实节点、不改 DOM、不取正文入日志（仅 hash）。
 * 设计：waDryRunSample() 为自包含函数，可在 jsdom 单测中直接调用，亦可经 Function.toString() 注入 WhatsApp。
 * 7 个基础函数（findMessageBubbles 等）为模块级实现，供单测验证；变异函数仅作用于 mock/或 M3.4 真实替换。
 */

export type BubbleType = "text" | "image" | "quote" | "emoji" | "voice" | "sticker" | "system" | "unknown";

export interface RejectRecord {
  reason: string;
  node_summary: string;
}

// ───────── 共享选择器（模块级，仅供 granular 函数与单测；注入版在 waDryRunSample 内联）─────────
const CONV_ROOT_SEL = ['#main [data-testid="conversation-panel-messages"]', "#main"];
const MSG_SEL = ['[data-testid="msg-container"]', '[role="row"]'];
const TEXT_SEL = ['.copyable-text span.selectable-text', ".copyable-text", "span.selectable-text"];
const IMAGE_SEL = ['[data-testid="image-thumb"]', 'img[src^="blob:"]'];
const VOICE_SEL = ['audio', '[data-testid="audio-player"]', '[data-icon="audio-play"]', '[aria-label*="Voice"]', '[aria-label*="语音"]'];
const QUOTE_SEL = ['[data-testid="quoted-message"]', ".quoted-mention"];
const EMOJI_SEL = ["img.emoji", "img[data-plain-text]"];
const REACTION_SEL = ['[data-testid="reactions"]', '[data-testid="msg-reaction"]', '[aria-label*="reaction"]', 'span[data-icon^="reaction"]'];

function firstHit(root: ParentNode, sels: string[]): Element | null {
  for (const s of sels) {
    const el = root.querySelector(s);
    if (el) return el;
  }
  return null;
}

export function getConversationRoot(doc: Document = document): Element | null {
  return firstHit(doc, CONV_ROOT_SEL);
}

/** 距离 root 最近的「消息行」候选，scope 到会话面板，distinct（按节点去重）。 */
export function findMessageBubbles(doc: Document = document): Element[] {
  const root = getConversationRoot(doc);
  if (!root) return [];
  const set = new Set<Element>();
  for (const sel of MSG_SEL) {
    const found = root.querySelectorAll(sel);
    if (found.length) {
      found.forEach((e) => set.add(e));
      break; // 命中即停（多 fallback，不叠加）
    }
  }
  // 过滤掉会话头部/输入区误命中
  return Array.from(set).filter((e) => !e.closest("header") && !e.closest("footer"));
}

export function bubbleHasReaction(bubble: Element): boolean {
  return !!firstHit(bubble, REACTION_SEL);
}

export function getBubbleTextContainer(bubble: Element): Element | null {
  return firstHit(bubble, TEXT_SEL);
}

export function classifyBubbleType(bubble: Element): BubbleType {
  if (firstHit(bubble, IMAGE_SEL)) return "image";
  if (firstHit(bubble, VOICE_SEL)) return "voice";
  if (firstHit(bubble, QUOTE_SEL) && getBubbleTextContainer(bubble)) return "quote";
  if (firstHit(bubble, QUOTE_SEL)) return "quote";
  if (getBubbleTextContainer(bubble)) return "text";
  if (firstHit(bubble, EMOJI_SEL)) return "emoji";
  return "unknown";
}

function djb2(str: string): string {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return ("00000000" + h.toString(16)).slice(-8);
}

/** fingerprint = hash(方向特征 + 时间戳文本 + 文本hash)。仅输出 hash，正文不落日志/不存储。 */
export function createMessageFingerprint(bubble: Element): string {
  const id = bubble.getAttribute("data-id") ?? bubble.closest("[data-id]")?.getAttribute("data-id");
  if (id) return djb2(id); // 稳定唯一消息 ID 优先
  const text = getBubbleTextContainer(bubble)?.textContent ?? "";
  const tsEl = bubble.querySelector('[data-pre-plain-text], time, [data-testid="msg-meta"]');
  const tsText = tsEl?.getAttribute("data-pre-plain-text") ?? tsEl?.textContent ?? "";
  const dir = bubble.className.includes("message-out") || bubble.querySelector('[data-icon^="msg-dblcheck"]') ? "out" : "in";
  return djb2(dir + "|" + tsText + "|" + djb2(text));
}

export function storeOriginalBubbleSnapshot(bubble: Element, store: Map<string, string>, fp: string): void {
  const c = getBubbleTextContainer(bubble);
  if (c) store.set(fp, c.innerHTML);
}

/** 仅 M3.4 真实替换 / 单测 mock 节点时调用；dry-run 不调用。 */
export function markBubbleProcessed(bubble: Element, fp: string, adapterVersion: string): void {
  bubble.setAttribute("data-hx-processed", adapterVersion);
  bubble.setAttribute("data-hx-message-fingerprint", fp);
}

export function rejectWithReason(bubble: Element, reason: string, rejects: RejectRecord[]): void {
  const tag = bubble.tagName.toLowerCase();
  const testid = bubble.getAttribute("data-testid") ?? "";
  rejects.push({ reason, node_summary: tag + (testid ? `[data-testid=${testid}]` : "") });
}

// ───────── 自包含 dry-run（可注入；只读、distinct、无变异、不存正文）─────────
export interface DryRunResult {
  adapterVersion: string;
  is_whatsapp_loaded: boolean;
  active_conversation_detected: boolean;
  distinct_message_count: number;
  distinct_text_container_count: number;
  image_detected: boolean;
  image_count: number;
  voice_detected: boolean;
  voice_count: number;
  quote_detected: boolean;
  quote_count: number;
  emoji_detected: boolean;
  emoji_count: number;
  reaction_detected: boolean;
  reaction_count: number;
  fingerprints_generated: number;
  fingerprint_sample: string[];
  type_breakdown: Record<string, number>;
  rejects: RejectRecord[];
  reject_count: number;
  warnings: string[];
  no_dom_mutation_confirmed: boolean;
  no_send_action_confirmed: boolean;
  no_chat_text_logged: boolean;
}

export function waDryRunSample(doc: Document = document): DryRunResult {
  const ADAPTER = "wa-adapter-1.0.0";
  const hit = (root: ParentNode, sels: string[]): Element | null => {
    for (const s of sels) { const e = root.querySelector(s); if (e) return e; }
    return null;
  };
  const hash = (str: string): string => {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    return ("00000000" + h.toString(16)).slice(-8);
  };
  const C = ['#main [data-testid="conversation-panel-messages"]', "#main"];
  const M = ['[data-testid="msg-container"]', '[role="row"]'];
  const T = ['.copyable-text span.selectable-text', ".copyable-text", "span.selectable-text"];
  const IMG = ['[data-testid="image-thumb"]', 'img[src^="blob:"]'];
  const VOICE = ['audio', '[data-testid="audio-player"]', '[data-icon="audio-play"]', '[aria-label*="Voice"]', '[aria-label*="语音"]'];
  const Q = ['[data-testid="quoted-message"]', ".quoted-mention"];
  const EMO = ["img.emoji", "img[data-plain-text]"];
  const RE = ['[data-testid="reactions"]', '[data-testid="msg-reaction"]', '[aria-label*="reaction"]', 'span[data-icon^="reaction"]'];

  const loaded = !!doc.querySelector("#pane-side") || !!doc.querySelector('[data-testid="chat-list"]');
  let root: Element | null = null;
  for (const s of C) { const e = doc.querySelector(s); if (e) { root = e; break; } }
  const active = !!root;

  const result: DryRunResult = {
    adapterVersion: ADAPTER, is_whatsapp_loaded: loaded, active_conversation_detected: active,
    distinct_message_count: 0, distinct_text_container_count: 0,
    image_detected: false, image_count: 0, voice_detected: false, voice_count: 0, quote_detected: false, quote_count: 0,
    emoji_detected: false, emoji_count: 0, reaction_detected: false, reaction_count: 0,
    fingerprints_generated: 0, fingerprint_sample: [], type_breakdown: {},
    rejects: [], reject_count: 0, warnings: [],
    no_dom_mutation_confirmed: true, no_send_action_confirmed: true, no_chat_text_logged: true
  };
  if (!root) { result.warnings.push("no_open_conversation"); return result; }

  // distinct 消息（单一 fallback，命中即停；过滤 header/footer）
  const set = new Set<Element>();
  for (const sel of M) { const f = root.querySelectorAll(sel); if (f.length) { f.forEach((e) => { if (!e.closest("header") && !e.closest("footer")) set.add(e); }); break; } }
  const bubbles = Array.from(set);
  result.distinct_message_count = bubbles.length;

  const fps = new Set<string>();
  let textContainers = 0, images = 0, voices = 0, quotes = 0, emojis = 0, reactions = 0;
  for (const b of bubbles) {
    const tc = hit(b, T);
    if (tc) textContainers++;
    if (hit(b, IMG)) images++;
    if (hit(b, VOICE)) voices++;
    if (hit(b, Q)) quotes++;
    if (hit(b, EMO)) emojis++;
    if (hit(b, RE)) reactions++;
    // 类型
    let type: string;
    if (hit(b, IMG)) type = "image";
    else if (hit(b, VOICE)) type = "voice";
    else if (hit(b, Q)) type = "quote";
    else if (tc) type = "text";
    else if (hit(b, EMO)) type = "emoji";
    else type = "unknown";
    result.type_breakdown[type] = (result.type_breakdown[type] || 0) + 1;
    if (type === "unknown") { result.rejects.push({ reason: "no_text_or_known_type", node_summary: b.tagName.toLowerCase() }); continue; }
    // fingerprint（hash，正文不存）；稳定 data-id 优先
    const id = b.getAttribute("data-id") || (b.closest("[data-id]") && b.closest("[data-id]")!.getAttribute("data-id"));
    if (id) {
      fps.add(hash(id));
    } else {
      const text = tc?.textContent ?? "";
      const tsEl = b.querySelector("[data-pre-plain-text], time");
      const tsText = tsEl?.getAttribute("data-pre-plain-text") ?? tsEl?.textContent ?? "";
      const dir = b.className.indexOf("message-out") >= 0 || b.querySelector('[data-icon^="msg-dblcheck"]') ? "out" : "in";
      fps.add(hash(dir + "|" + tsText + "|" + hash(text)));
    }
  }
  result.distinct_text_container_count = textContainers;
  result.image_detected = images > 0; result.image_count = images;
  result.voice_detected = voices > 0; result.voice_count = voices;
  result.quote_detected = quotes > 0; result.quote_count = quotes;
  result.emoji_detected = emojis > 0; result.emoji_count = emojis;
  result.reaction_detected = reactions > 0; result.reaction_count = reactions;
  result.fingerprints_generated = fps.size;
  result.fingerprint_sample = Array.from(fps).slice(0, 3); // hash only, no text
  result.reject_count = result.rejects.length;
  if (!result.reaction_detected) result.warnings.push("reaction_not_detected");
  return result;
}

/** 组装注入脚本：(${waDryRunSample.toString()})(document)。自包含，无外部引用。 */
export function buildDryRunInjection(): string {
  return "(" + waDryRunSample.toString() + ")(document)";
}
