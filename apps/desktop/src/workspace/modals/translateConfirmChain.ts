import { t } from "../../i18n/t";
/** 译发确认：固定两框 — 发送语（待发）↔ 回译校对；原文留在原生输入框。 */

export type ChainRole = "send" | "verify";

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
  return role === "send" ? "verify" : "send";
}

export function langForChainRole(role: ChainRole, sourceLang: string, sendLang: string): string {
  return role === "send" ? sendLang : sourceLang;
}

export function hopLabel(role: ChainRole): string {
  if (role === "send") return t("发送语");
  return t("回译校对");
}

export function makeHopId(): string {
  return `hop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function defaultOutboundSourceLang(sourceLangSetting: string): string {
  if (sourceLangSetting && sourceLangSetting !== "auto") return sourceLangSetting;
  return "zh";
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

export function makeSendHop(text: string, sendLang: string): TranslateChainHop {
  return {
    id: makeHopId(),
    role: "send",
    lang: sendLang,
    text,
    collapsed: false,
    loading: false,
    error: null,
    blocked: false,
    qualityWarning: null
  };
}

/** 仅保留两框：写入下一跳后丢弃其后（防止继续延伸）。 */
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
  const out = [...head, merged];
  return out.slice(0, 2);
}

/**
 * 确认发送时优先用发送语框 DOM 现值（含 IME 未提交到 React 的字）。
 */
export function resolveConfirmSendText(opts: {
  textareaValue?: string | null;
  hopText?: string | null;
}): string {
  const live = String(opts.textareaValue ?? "");
  if (live.trim()) return live;
  return String(opts.hopText ?? "");
}
