/**
 * Telegram Phase 2 — 可见气泡轻量脱敏（电话/邮箱形态）。
 * 不替代完整 WA VR；覆盖会话气泡与侧栏标题文本节点。
 * 文件/视频气泡跳过：改写 textContent 会拆坏图标字体与文件卡片 DOM（乱码）。
 */
import { redactText, buildRedactTextInjectionSource } from "./redaction.js";
import {
  TG_CONV_ROOT_SELS,
  TG_MSG_SELS,
  TG_TEXT_SELS,
  isTgFileOrVideoBubble
} from "./tg-adapter.js";
import { serializeForInjection } from "./injection-serialize.js";

const inj = serializeForInjection;

export const TG_AUTO_REDACTION_VERSION = "tg-auto-redaction-1.0.1";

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

/** 文件卡片 / 时间戳 / 图标字体：禁止 textContent 重写 */
const TG_REDACT_SKIP_CLOSEST =
  ".document, .document-message, .document-container, .document-name, .document-size, .document-ico, .media-document, .attachment.document, .file-name, .time, .time-inner, .message-status, .message-time, .tgico, [class*='tgico'], .i18n, audio, video, .audio, .voice-message, .media-voice-message, [data-hx-ui], [data-hx-tg-translation]";

function shouldSkipRedactNode(node: Element): boolean {
  try {
    if ((node as HTMLElement).closest?.("[data-hx-ui],[data-hx-tg-translation]")) return true;
    if ((node as HTMLElement).closest?.(TG_REDACT_SKIP_CLOSEST)) return true;
    const bubble =
      (node as HTMLElement).closest?.(
        ".bubble, .message, [data-mid], .bubble-content"
      ) || node;
    if (bubble && isTgFileOrVideoBubble(bubble)) return true;
  } catch {
    return true;
  }
  return false;
}

function roots(): Element[] {
  const out: Element[] = [];
  const convSels = TG_CONV_ROOT_SELS;
  for (const s of convSels) {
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
      // 整气泡是文件/视频：完全跳过，避免破坏文件卡片
      try {
        if (isTgFileOrVideoBubble(bubble)) continue;
      } catch {
        /* */
      }
      for (const sel of TG_TEXT_SELS) {
        const nodes = bubble.matches?.(sel) ? [bubble] : Array.from(bubble.querySelectorAll(sel));
        for (const node of nodes) {
          if (shouldSkipRedactNode(node)) continue;
          const raw = (node.textContent || "").trim();
          if (!raw || raw.length < 6) continue;
          if ((node as HTMLElement).dataset?.hxTgRedacted === "1") continue;
          // 仅改叶子节点，避免抹掉子树图标字体
          if (node.childElementCount > 0) continue;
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
    "var TG_REDACT_SKIP_CLOSEST=" + JSON.stringify(TG_REDACT_SKIP_CLOSEST) + ";",
    buildRedactTextInjectionSource(),
    "var isTgFileOrVideoBubble=" + inj(isTgFileOrVideoBubble) + ";",
    "var shouldSkipRedactNode=" + inj(shouldSkipRedactNode) + ";",
    "var ensureStore=" + inj(ensureStore) + ";",
    "var roots=" + inj(roots) + ";",
    "var redactVisible=" + inj(redactVisible) + ";",
    "var scheduleScan=" + inj(scheduleScan) + ";",
    "var enableTgAutoRedaction=" + inj(enableTgAutoRedaction) + ";",
    "var disableTgAutoRedaction=" + inj(disableTgAutoRedaction) + ";"
  ].join("\n");
}

export function buildTgAutoRedactionEnableInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn enableTgAutoRedaction();})()";
}

export function buildTgAutoRedactionDisableInjection(): string {
  return "(function(){" + buildDefs() + "\nreturn disableTgAutoRedaction();})()";
}
