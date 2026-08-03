/**
 * Telegram Phase 2 — 可见气泡轻量脱敏（电话/邮箱形态）。
 * 不替代完整 WA VR；覆盖会话气泡与侧栏标题文本节点。
 */
import { redactText } from "./redaction.js";
import { TG_CONV_ROOT_SELS, TG_MSG_SELS, TG_TEXT_SELS } from "./tg-adapter.js";

export const TG_AUTO_REDACTION_VERSION = "tg-auto-redaction-1.0.0";

type Store = {
  enabled: boolean;
  version: string;
  redactedNodes: number;
  observer: MutationObserver | null;
  timer: ReturnType<typeof setTimeout> | null;
};

function ensureStore(): Store {
  const w = window as unknown as { __hxTgAutoRedact?: Store };
  if (!w.__hxTgAutoRedact) {
    w.__hxTgAutoRedact = {
      enabled: false,
      version: TG_AUTO_REDACTION_VERSION,
      redactedNodes: 0,
      observer: null,
      timer: null
    };
  }
  return w.__hxTgAutoRedact;
}

function roots(): Element[] {
  const out: Element[] = [];
  for (const s of TG_CONV_ROOT_SELS) {
    document.querySelectorAll(s).forEach((el) => out.push(el));
  }
  const chatlist = document.querySelector(".chatlist, #column-left");
  if (chatlist) out.push(chatlist);
  return out.length ? out : [document.body];
}

function redactVisible(): void {
  const store = ensureStore();
  if (!store.enabled) return;
  for (const root of roots()) {
    let bubbles: Element[] = [];
    for (const s of TG_MSG_SELS) {
      const found = Array.from(root.querySelectorAll(s));
      if (found.length) {
        bubbles = found;
        break;
      }
    }
    const targets = bubbles.length
      ? bubbles
      : Array.from(root.querySelectorAll(TG_TEXT_SELS.join(",")));
    for (const bubble of targets) {
      for (const sel of TG_TEXT_SELS) {
        const nodes = bubble.matches?.(sel) ? [bubble] : Array.from(bubble.querySelectorAll(sel));
        for (const node of nodes) {
          if ((node as HTMLElement).closest?.("[data-hx-ui],[data-hx-tg-translation]")) continue;
          const raw = (node.textContent || "").trim();
          if (!raw || raw.length < 6) continue;
          if ((node as HTMLElement).dataset?.hxTgRedacted === "1") continue;
          let red;
          try {
            red = redactText(raw);
          } catch {
            continue;
          }
          if (red.totalRedactions > 0 && red.redacted !== raw) {
            node.textContent = red.redacted;
            (node as HTMLElement).dataset.hxTgRedacted = "1";
            store.redactedNodes += 1;
          }
        }
      }
    }
  }
}

function scheduleScan(): void {
  const store = ensureStore();
  if (store.timer) clearTimeout(store.timer);
  store.timer = setTimeout(() => redactVisible(), 180);
}

export function enableTgAutoRedaction(): Record<string, unknown> {
  const store = ensureStore();
  store.enabled = true;
  if (!store.observer) {
    store.observer = new MutationObserver(() => scheduleScan());
    for (const r of roots()) {
      try {
        store.observer.observe(r, { childList: true, subtree: true, characterData: true });
      } catch {
        /* */
      }
    }
  }
  redactVisible();
  return { ok: true, enabled: true, redacted_nodes: store.redactedNodes, version: store.version, platform: "telegram" };
}

export function disableTgAutoRedaction(): Record<string, unknown> {
  const store = ensureStore();
  store.enabled = false;
  store.observer?.disconnect();
  store.observer = null;
  if (store.timer) clearTimeout(store.timer);
  store.timer = null;
  return { ok: true, enabled: false };
}

function buildDefs(): string {
  return [
    "var TG_AUTO_REDACTION_VERSION=" + JSON.stringify(TG_AUTO_REDACTION_VERSION) + ";",
    "var TG_CONV_ROOT_SELS=" + JSON.stringify(TG_CONV_ROOT_SELS) + ";",
    "var TG_MSG_SELS=" + JSON.stringify(TG_MSG_SELS) + ";",
    "var TG_TEXT_SELS=" + JSON.stringify(TG_TEXT_SELS) + ";",
    "var redactText=" + redactText.toString() + ";",
    "var ensureStore=" + ensureStore.toString() + ";",
    "var roots=" + roots.toString() + ";",
    "var redactVisible=" + redactVisible.toString() + ";",
    "var scheduleScan=" + scheduleScan.toString() + ";",
    "var enableTgAutoRedaction=" + enableTgAutoRedaction.toString() + ";",
    "var disableTgAutoRedaction=" + disableTgAutoRedaction.toString() + ";",
    "var exports={TG_AUTO_REDACTION_VERSION:TG_AUTO_REDACTION_VERSION};",
    "var redaction_js_1={redactText:redactText};",
    "var tg_adapter_js_1={TG_CONV_ROOT_SELS:TG_CONV_ROOT_SELS,TG_MSG_SELS:TG_MSG_SELS,TG_TEXT_SELS:TG_TEXT_SELS};"
  ].join("\n");
}

export function buildTgAutoRedactionEnableInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn enableTgAutoRedaction();})()";
}

export function buildTgAutoRedactionDisableInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn disableTgAutoRedaction();})()";
}
