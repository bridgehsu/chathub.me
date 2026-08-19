/** 译发确认弹窗：原文 → 发送语 → 源语 → 发送语… 的链式角色。 */

export type ChainRole = "source" | "send";

export type TranslateChainHop = {
  id: string;
  role: ChainRole;
  lang: string;
  text: string;
  collapsed: boolean;
  loading: boolean;
  error: string | null;
  blocked: boolean;
  qualityWarning: string | null;
};

export function oppositeChainRole(role: ChainRole): ChainRole {
  return role === "source" ? "send" : "source";
}

export function langForChainRole(role: ChainRole, sourceLang: string, sendLang: string): string {
  return role === "send" ? sendLang : sourceLang;
}

export function hopLabel(role: ChainRole): string {
  if (role === "send") return "发送语";
  return "原文语";
}

export function makeHopId(): string {
  return `hop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function defaultOutboundSourceLang(sourceLangSetting: string): string {
  if (sourceLangSetting && sourceLangSetting !== "auto") return sourceLangSetting;
  return "zh";
}

export function makeOriginalHop(text: string, sourceLang: string): TranslateChainHop {
  return {
    id: makeHopId(),
    role: "source",
    lang: sourceLang,
    text,
    collapsed: false,
    loading: false,
    error: null,
    blocked: false,
    qualityWarning: null
  };
}

export function makeEmptyHop(role: ChainRole, lang: string): TranslateChainHop {
  return {
    id: makeHopId(),
    role,
    lang,
    text: "",
    collapsed: false,
    loading: true,
    error: null,
    blocked: false,
    qualityWarning: null
  };
}

/** 在 index 处写入下一跳：已有则更新，否则追加；其后链路丢弃（已过时）。 */
export function applyNextHop(
  hops: TranslateChainHop[],
  fromIndex: number,
  next: TranslateChainHop
): TranslateChainHop[] {
  const head = hops.slice(0, fromIndex + 1);
  const existing = hops[fromIndex + 1];
  const merged: TranslateChainHop = existing
    ? { ...existing, ...next, id: existing.id, collapsed: existing.collapsed }
    : next;
  return [...head, merged];
}

/**
 * 确认发送时优先用二跳输入框的 DOM 现值（含 IME 未提交到 React 的字），
 * 避免点发送时仍用打开弹窗时的原文。
 */
export function resolveConfirmSendText(opts: {
  textareaValue?: string | null;
  hopText?: string | null;
}): string {
  const live = String(opts.textareaValue ?? "");
  if (live.trim()) return live;
  return String(opts.hopText ?? "");
}
