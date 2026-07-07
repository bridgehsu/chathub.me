/*
 * MVP 3 / M3.4a — reaction 选择器真机发现（只读）。
 * 红线：只读；不改 DOM、不发送、不记录聊天正文（仅结构摘要：tag/role/data-testid/class token/布尔标志）。
 * 自包含，可经 Function.toString() 注入。
 */
export interface ReactionSignature {
  tag: string;
  role: string;
  testid: string;
  classTokens: number;
  classSample: string[];
  hasAriaLabel: boolean;
  ariaReact: boolean;
  nearDigit: boolean;
}
export interface ReactionDiscoveryResult {
  active_conversation_detected: boolean;
  probes: Record<string, number>;
  emoji_in_main_count: number;
  reaction_like_signatures: ReactionSignature[];
  suggested_selectors: string[];
  reaction_detected: boolean;
  reason: string;
  no_dom_mutation_confirmed: boolean;
  no_send_action_confirmed: boolean;
  no_chat_text_logged: boolean;
}

export function waReactionDiscovery(doc: Document = document): ReactionDiscoveryResult {
  const main = doc.querySelector("#main");
  const result: ReactionDiscoveryResult = {
    active_conversation_detected: !!main, probes: {}, emoji_in_main_count: 0,
    reaction_like_signatures: [], suggested_selectors: [], reaction_detected: false,
    reason: "", no_dom_mutation_confirmed: true, no_send_action_confirmed: true, no_chat_text_logged: true
  };
  if (!main) { result.reason = "no_open_conversation"; return result; }

  const probes = [
    '[data-testid*="reaction" i]', '[data-testid*="react" i]',
    '[aria-label*="reaction" i]', '[aria-label*="react" i]', '[aria-label*="回应"]',
    '[class*="reaction" i]', "button img.emoji", '[role="button"] img.emoji',
    '[data-testid="msg-reaction"]', '[data-testid="reactions"]'
  ];
  probes.forEach((s) => { let n = 0; try { n = main.querySelectorAll(s).length; } catch { n = -1; } result.probes[s] = n; });

  const emojis = main.querySelectorAll("img.emoji, img[data-plain-text]");
  result.emoji_in_main_count = emojis.length;

  const sigOf = (el: Element, nearDigit: boolean): ReactionSignature => {
    const cls = (el.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean);
    const aria = el.getAttribute("aria-label") || "";
    return {
      tag: el.tagName.toLowerCase(), role: el.getAttribute("role") || "", testid: el.getAttribute("data-testid") || "",
      classTokens: cls.length, classSample: cls.slice(0, 4),
      hasAriaLabel: !!aria, ariaReact: /react|reaction|回应/i.test(aria), nearDigit
    };
  };

  const seen: Record<string, number> = {};
  const sigs: ReactionSignature[] = [];
  for (let i = 0; i < emojis.length && sigs.length < 8; i++) {
    let node: Element | null = emojis[i];
    for (let d = 0; d < 4 && node; d++) {
      node = node.parentElement;
      if (!node) break;
      const testid = node.getAttribute("data-testid") || "";
      const aria = node.getAttribute("aria-label") || "";
      const role = node.getAttribute("role") || "";
      const nearDigit = /\d/.test((node.textContent || "").slice(0, 12)); // 仅判断是否有计数数字，不存文本
      if (/react/i.test(testid) || /react|reaction|回应/i.test(aria) || (role === "button" && node.querySelector("img.emoji"))) {
        const s = sigOf(node, nearDigit);
        const key = s.tag + "|" + s.role + "|" + s.testid + "|" + s.classSample.join(",");
        if (!seen[key]) { seen[key] = 1; sigs.push(s); }
        break;
      }
    }
  }
  result.reaction_like_signatures = sigs;

  const suggested: string[] = [];
  Object.keys(result.probes).forEach((s) => { if (result.probes[s] > 0) suggested.push(s); });
  sigs.forEach((s) => { if (s.testid) suggested.push('[data-testid="' + s.testid + '"]'); });
  result.suggested_selectors = suggested.filter((v, i, a) => a.indexOf(v) === i);
  result.reaction_detected = result.suggested_selectors.length > 0 || sigs.length > 0;
  result.reason = result.reaction_detected ? "candidates_found" : "no_reaction_markup_found";
  return result;
}

export function buildReactionDiscoveryInjection(): string {
  return "(" + waReactionDiscovery.toString() + ")(document)";
}
