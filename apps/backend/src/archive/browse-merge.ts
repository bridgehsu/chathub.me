/**
 * 归档浏览会话合并：conversation_id 漂移会产生多行同名会话。
 * 规则偏保守——仅把「弱身份」孤儿并入同名主会话，避免误并两个同名真群。
 */

export type BrowseMergeCard = {
  conversation_ref: string;
  conversation_refs: string[];
  chat_type: "direct" | "group";
  title: string;
  peer_name: string | null;
  peer_account: string | null;
  group_name: string | null;
  message_count: number;
  last_at: string | null;
  // 透传字段由调用方保留
  [key: string]: unknown;
};

export function looksLikeStablePeerAccount(value: string | null | undefined): boolean {
  const t = value?.trim();
  if (!t) return false;
  if (t === "tg:active" || t === "tg:0" || t === "0") return false;
  if (/^tg:-?\d+$/i.test(t)) return true;
  if (/@(c\.us|g\.us|s\.whatsapp\.net)$/i.test(t)) return true;
  if (/@lid$/i.test(t)) return true;
  return false;
}

export function normalizeMergeName(value: string | null | undefined): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** 群会话：无任何可解密对端/群账号样本 → 弱；单聊同理 */
export function isWeakBrowseIdentity(card: {
  chat_type: "direct" | "group";
  peer_account: string | null;
  group_name: string | null;
}): boolean {
  if (card.chat_type === "group") {
    // 群卡片上的 peer_account 只是成员样本；弱会话 = 连群名以外几乎没账号信息
    // 有 @g.us 样本通常说明会话较完整；纯 null 视为孤儿
    return !looksLikeStablePeerAccount(card.peer_account);
  }
  return !looksLikeStablePeerAccount(card.peer_account);
}

export function conversationMergeKey(card: {
  chat_type: "direct" | "group";
  title: string;
  peer_account: string | null;
  group_name: string | null;
  peer_name: string | null;
}): string {
  if (card.chat_type === "group") {
    const g = normalizeMergeName(card.group_name || card.title);
    return g ? `group:${g}` : `group:unknown`;
  }
  if (looksLikeStablePeerAccount(card.peer_account)) {
    return `peer:${String(card.peer_account).trim().toLowerCase()}`;
  }
  const name = normalizeMergeName(card.peer_name || card.title);
  if (name && name !== "对方" && name !== "unknown") return `name:${name}`;
  return "name:unknown";
}

function pickPreferred(a: BrowseMergeCard, b: BrowseMergeCard): BrowseMergeCard {
  const aWeak = isWeakBrowseIdentity(a);
  const bWeak = isWeakBrowseIdentity(b);
  if (aWeak !== bWeak) return aWeak ? b : a;
  const aGus = (a.peer_account || "").endsWith("@g.us");
  const bGus = (b.peer_account || "").endsWith("@g.us");
  if (aGus !== bGus) return aGus ? a : b;
  if (a.message_count !== b.message_count) return a.message_count >= b.message_count ? a : b;
  return (a.last_at || "") >= (b.last_at || "") ? a : b;
}

function displayNameOf(card: BrowseMergeCard): string {
  if (card.chat_type === "group") return normalizeMergeName(card.group_name || card.title);
  return normalizeMergeName(card.peer_name || card.title);
}

/**
 * 两阶段合并：
 * 1) 强身份（同 peer / 同群名且都非弱）先按 mergeKey 聚合
 * 2) 弱身份孤儿按显示名并入已有同名会话；两个都弱也并
 * 不会把两个都带 @g.us 样本的同名真群并在一起（它们各自 mergeKey 相同但… wait）
 *
 * For groups both strong with same name: conversationMergeKey is group:name for BOTH.
 * That would still merge 导出测试! Need to NOT use group name alone for strong cards.
 *
 * Revised:
 * - Strong group: key = conversation_ref (no merge with other strong)
 * - Weak group: key = group:name, then absorb into strong with same name if exists
 * - Strong direct: key = peer:account
 * - Weak direct: key = name:xxx, absorb into strong with same display name
 */
export function mergeBrowseConversations<T extends BrowseMergeCard>(cards: T[]): T[] {
  const strongByKey = new Map<string, T>();
  const weak: T[] = [];

  for (const card of cards) {
    const base = { ...card, conversation_refs: [...(card.conversation_refs || [card.conversation_ref])] } as T;
    if (isWeakBrowseIdentity(card)) {
      weak.push(base);
      continue;
    }
    // 强会话：群用自身 ref（不按名并）；单聊用 peer
    const key =
      card.chat_type === "group"
        ? `ref:${card.conversation_ref}`
        : conversationMergeKey(card);
    const prev = strongByKey.get(key);
    if (!prev) {
      strongByKey.set(key, base);
      continue;
    }
    strongByKey.set(key, combineCards(prev, base));
  }

  // 弱孤儿：优先并入同名强会话；否则弱之间按名合并
  const weakBuckets = new Map<string, T>();
  for (const card of weak) {
    const name = displayNameOf(card);
    if (!name || name === "对方" || name === "unknown" || name === "群聊") {
      // 无标题弱会话：独立保留
      strongByKey.set(`weakref:${card.conversation_ref}`, card);
      continue;
    }

    let absorbed = false;
    for (const [k, strong] of strongByKey) {
      if (k.startsWith("weakref:")) continue;
      if (displayNameOf(strong) === name) {
        strongByKey.set(k, combineCards(strong, card));
        absorbed = true;
        break;
      }
    }
    if (absorbed) continue;

    const wkey = card.chat_type === "group" ? `group:${name}` : `name:${name}`;
    const prev = weakBuckets.get(wkey);
    if (!prev) weakBuckets.set(wkey, card);
    else weakBuckets.set(wkey, combineCards(prev, card));
  }

  for (const [k, card] of weakBuckets) {
    strongByKey.set(`weak:${k}`, card);
  }

  return [...strongByKey.values()].sort((a, b) => (b.last_at || "").localeCompare(a.last_at || ""));
}

function combineCards<T extends BrowseMergeCard>(a: T, b: T): T {
  const preferred = pickPreferred(a, b) as T;
  const other = preferred === a ? b : a;
  const refs = [...new Set([...(a.conversation_refs || [a.conversation_ref]), ...(b.conversation_refs || [b.conversation_ref])])];
  const lastAt = (a.last_at || "") >= (b.last_at || "") ? a.last_at : b.last_at;
  return {
    ...preferred,
    conversation_ref: preferred.conversation_ref,
    conversation_refs: refs,
    message_count: a.message_count + b.message_count,
    last_at: lastAt,
    peer_account: preferred.peer_account || other.peer_account,
    peer_name: preferred.peer_name || other.peer_name,
    group_name: preferred.group_name || other.group_name
  };
}

/** 从多样本里挑展示名：优先非电话、出现次数最多 */
export function pickBestPeerName(
  names: Array<string | null | undefined>,
  opts?: { exclude?: string | null; looksLikeWaId?: (v: string) => boolean }
): string | null {
  const isWa = opts?.looksLikeWaId || ((v: string) => /@(c\.us|g\.us|lid|s\.whatsapp\.net)$/i.test(v) || /^\+?\d[\d\s()-]{6,}$/.test(v));
  const counts = new Map<string, number>();
  for (const raw of names) {
    const n = String(raw || "").trim();
    if (!n) continue;
    if (opts?.exclude && n === opts.exclude) continue;
    if (isWa(n)) continue;
    counts.set(n, (counts.get(n) || 0) + 1);
  }
  let best: string | null = null;
  let bestN = 0;
  for (const [n, c] of counts) {
    if (c > bestN || (c === bestN && best && n.length < best.length)) {
      best = n;
      bestN = c;
    }
  }
  return best;
}
