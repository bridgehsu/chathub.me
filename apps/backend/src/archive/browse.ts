/**
 * 聊天归档浏览（ARCHIVE_READ）：客服卡片 → 会话列表 → 会话消息（向上滚动分页）。
 * 与 /archive/export* 数据形态接近，但不写 ARCHIVE_EXPORTED 审计。
 */
import { getPrisma } from "../db.js";
import { decryptJson } from "../crypto/encryption.js";

const dec = (v: string | null): string | null => {
  if (v == null) return null;
  try {
    return decryptJson<string>(v);
  } catch {
    return null;
  }
};

function looksLikeWaId(value: string | null | undefined): boolean {
  if (!value) return false;
  const t = value.trim();
  return /@(c\.us|g\.us|lid|s\.whatsapp\.net)$/i.test(t) || /^\d{6,}$/.test(t);
}

function displayPersonLabel(name: string | null | undefined, fallback: string): string {
  const t = name?.trim();
  if (!t || looksLikeWaId(t)) return fallback;
  return t;
}

async function nameMap(tenantId: string, userIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const users = await getPrisma().user.findMany({
    where: { tenantId, id: { in: ids } },
    select: { id: true, username: true }
  });
  return new Map(users.map((u) => [u.id, u.username]));
}

/** Prisma where 片段（platform 精确匹配，或指纹前缀 AND/NOT 组合） */
export type BrowsePlatformWhere = Record<string, unknown>;

function resolvePlatformLabel(input: {
  platformWhere: BrowsePlatformWhere;
  platformLabel?: string;
}): string | null {
  if (input.platformLabel) return input.platformLabel;
  return typeof input.platformWhere.platform === "string" ? input.platformWhere.platform : null;
}

export async function listBrowseOperators(input: {
  tenantId: string;
  platformWhere: BrowsePlatformWhere;
  /** 写入返回卡片，便于管理端区分 WA/TG */
  platformLabel?: string;
}) {
  const grouped = await getPrisma().archivedMessage.groupBy({
    by: ["operatorUserId", "conversationRef"],
    where: {
      tenantId: input.tenantId,
      operatorUserId: { not: null },
      ...input.platformWhere
    },
    _count: { _all: true },
    _max: { capturedAt: true }
  });
  const byOp = new Map<string, { message_count: number; conversation_count: number; last: Date | null }>();
  for (const g of grouped) {
    const id = g.operatorUserId!;
    const cur = byOp.get(id) || { message_count: 0, conversation_count: 0, last: null as Date | null };
    cur.message_count += g._count._all;
    cur.conversation_count += 1;
    if (g._max.capturedAt && (!cur.last || g._max.capturedAt > cur.last)) cur.last = g._max.capturedAt;
    byOp.set(id, cur);
  }
  const names = await nameMap(input.tenantId, [...byOp.keys()]);
  const platform = resolvePlatformLabel(input);
  return [...byOp.entries()]
    .map(([operator_user_id, v]) => ({
      operator_user_id,
      operator_name: names.get(operator_user_id) ?? null,
      platform,
      message_count: v.message_count,
      conversation_count: v.conversation_count,
      last_captured_at: v.last ? v.last.toISOString() : null
    }))
    .sort((a, b) => (b.last_captured_at || "").localeCompare(a.last_captured_at || ""));
}

function looksLikeStablePeerAccount(value: string | null | undefined): boolean {
  const t = value?.trim();
  if (!t) return false;
  if (t === "tg:active" || t === "tg:0" || t === "0") return false;
  if (/^tg:-?\d+$/i.test(t)) return true;
  if (/@(c\.us|g\.us|s\.whatsapp\.net)$/i.test(t)) return true;
  // @lid 可作为过渡身份，但弱于 @g.us
  if (/@lid$/i.test(t)) return true;
  return false;
}

function conversationMergeKey(input: {
  chatType: "direct" | "group";
  title: string;
  peerAccount: string | null;
  groupName: string | null;
  peerName: string | null;
}): string {
  if (input.chatType === "group") {
    const g = (input.groupName || input.title || "").trim().toLowerCase();
    return `group:${g || "unknown"}`;
  }
  // 单聊优先按显示名合并：历史 conversation_id 漂移后 peer_account 常解密失败，但 peer_name 仍在
  const name = (input.peerName || input.title || "").trim().toLowerCase();
  if (name && name !== "对方" && name !== "unknown") return `name:${name}`;
  if (looksLikeStablePeerAccount(input.peerAccount)) {
    return `peer:${String(input.peerAccount).trim().toLowerCase()}`;
  }
  return "name:unknown";
}

type BrowseConversationCard = {
  conversation_ref: string;
  conversation_refs: string[];
  chat_type: "direct" | "group";
  title: string;
  subtitle: string;
  operator_user_id: string;
  operator_name: string | null;
  platform: string | null;
  self_name: string | null;
  peer_name: string | null;
  self_account: string | null;
  peer_account: string | null;
  group_name: string | null;
  message_count: number;
  last_at: string | null;
};

function pickPreferredConversation(a: BrowseConversationCard, b: BrowseConversationCard): BrowseConversationCard {
  const aStable = looksLikeStablePeerAccount(a.peer_account);
  const bStable = looksLikeStablePeerAccount(b.peer_account);
  if (aStable !== bStable) return aStable ? a : b;
  const aGus = (a.peer_account || "").endsWith("@g.us");
  const bGus = (b.peer_account || "").endsWith("@g.us");
  if (aGus !== bGus) return aGus ? a : b;
  if (a.message_count !== b.message_count) return a.message_count >= b.message_count ? a : b;
  return (a.last_at || "") >= (b.last_at || "") ? a : b;
}

function mergeBrowseConversations(cards: BrowseConversationCard[]): BrowseConversationCard[] {
  const byKey = new Map<string, BrowseConversationCard>();
  for (const card of cards) {
    const key = conversationMergeKey({
      chatType: card.chat_type,
      title: card.title,
      peerAccount: card.peer_account,
      groupName: card.group_name,
      peerName: card.peer_name
    });
    // 未知标题不合并，避免把无标题孤儿糊成一团
    if (key.endsWith(":unknown")) {
      byKey.set(`ref:${card.conversation_ref}`, card);
      continue;
    }
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...card, conversation_refs: [...(card.conversation_refs || [card.conversation_ref])] });
      continue;
    }
    const preferred = pickPreferredConversation(prev, card);
    const refs = [...new Set([...(prev.conversation_refs || [prev.conversation_ref]), ...(card.conversation_refs || [card.conversation_ref])])];
    const lastAt = (prev.last_at || "") >= (card.last_at || "") ? prev.last_at : card.last_at;
    byKey.set(key, {
      ...preferred,
      conversation_ref: preferred.conversation_ref,
      conversation_refs: refs,
      message_count: prev.message_count + card.message_count,
      last_at: lastAt,
      peer_account: preferred.peer_account || (preferred === prev ? card.peer_account : prev.peer_account),
      peer_name: preferred.peer_name || (preferred === prev ? card.peer_name : prev.peer_name),
      group_name: preferred.group_name || (preferred === prev ? card.group_name : prev.group_name),
      self_account: preferred.self_account || (preferred === prev ? card.self_account : prev.self_account),
      self_name: preferred.self_name || (preferred === prev ? card.self_name : prev.self_name)
    });
  }
  return [...byKey.values()].sort((a, b) => (b.last_at || "").localeCompare(a.last_at || ""));
}

export async function listBrowseConversations(input: {
  tenantId: string;
  platformWhere: BrowsePlatformWhere;
  platformLabel?: string;
  operatorUserId: string;
  chatType: "direct" | "group";
  personFallback: string;
}) {
  const prisma = getPrisma();
  const grouped = await prisma.archivedMessage.groupBy({
    by: ["conversationRef"],
    where: {
      tenantId: input.tenantId,
      chatType: input.chatType,
      operatorUserId: input.operatorUserId,
      ...input.platformWhere
    },
    _count: { _all: true },
    _max: { sentAt: true, capturedAt: true }
  });
  grouped.sort((a, b) => {
    const at = (b._max.sentAt || b._max.capturedAt)?.getTime() ?? 0;
    const bt = (a._max.sentAt || a._max.capturedAt)?.getTime() ?? 0;
    return at - bt;
  });
  const capped = grouped.slice(0, 300);
  const names = await nameMap(input.tenantId, [input.operatorUserId]);
  const operatorName = names.get(input.operatorUserId) ?? null;
  const csLabel = displayPersonLabel(operatorName, input.personFallback);

  const cards: BrowseConversationCard[] = await Promise.all(
    capped.map(async (g) => {
      const samples = await prisma.archivedMessage.findMany({
        where: {
          tenantId: input.tenantId,
          chatType: input.chatType,
          operatorUserId: input.operatorUserId,
          conversationRef: g.conversationRef,
          ...input.platformWhere
        },
        orderBy: [{ sentAt: "desc" }, { capturedAt: "desc" }],
        take: 20
      });
      const sample = samples[0] ?? null;
      let peerName: string | null = null;
      let selfName: string | null = null;
      let selfAccount: string | null = null;
      let peerAccount: string | null = null;
      let groupName: string | null = null;
      for (const row of samples) {
        selfName = selfName ?? dec(row.selfNameEnc);
        selfAccount = selfAccount ?? dec(row.selfAccountEnc);
        peerAccount = peerAccount ?? dec(row.peerAccountEnc);
        groupName = groupName ?? dec(row.groupNameEnc);
        const pn = dec(row.peerNameEnc);
        if (
          !peerName
          && pn
          && !looksLikeWaId(pn)
          && (input.chatType !== "group" || pn !== (groupName || ""))
        ) {
          peerName = pn;
        }
      }
      if (!peerName && sample) peerName = dec(sample.peerNameEnc);
      const peerLabel = displayPersonLabel(peerName, "对方");
      const title =
        input.chatType === "group"
          ? displayPersonLabel(groupName, "群聊")
          : peerLabel;
      const lastAt = g._max.sentAt || g._max.capturedAt;
      const platform = resolvePlatformLabel(input);
      return {
        conversation_ref: g.conversationRef,
        conversation_refs: [g.conversationRef],
        chat_type: input.chatType,
        title,
        subtitle:
          input.chatType === "group"
            ? `${csLabel} · 群聊`
            : `${csLabel} · 单聊`,
        operator_user_id: input.operatorUserId,
        operator_name: operatorName,
        platform,
        self_name: selfName,
        peer_name: peerName,
        self_account: selfAccount,
        peer_account: peerAccount,
        group_name: groupName,
        message_count: g._count._all,
        last_at: lastAt ? lastAt.toISOString() : null
      };
    })
  );

  // 历史 conversation_id 漂移（tg:active / @lid vs @g.us / 密钥轮换）导致同会话多行：按身份合并
  return mergeBrowseConversations(cards);
}

export async function listBrowseConversationMessages(input: {
  tenantId: string;
  platformWhere: BrowsePlatformWhere;
  operatorUserId: string;
  conversationRef: string;
  /** 合并会话：同一会话的多个 conversation_ref */
  conversationRefs?: string[];
  limit: number;
  beforeSentAt?: string;
  beforeId?: string;
}) {
  const prisma = getPrisma();
  const limit = Math.min(Math.max(input.limit || 40, 1), 100);
  const refs = [...new Set([
    input.conversationRef,
    ...(input.conversationRefs || [])
  ].map((r) => String(r || "").trim()).filter(Boolean))];
  const where: Record<string, unknown> = {
    tenantId: input.tenantId,
    operatorUserId: input.operatorUserId,
    conversationRef: refs.length === 1 ? refs[0] : { in: refs },
    ...input.platformWhere
  };

  if (input.beforeSentAt) {
    const before = new Date(input.beforeSentAt);
    if (!Number.isNaN(before.getTime())) {
      if (input.beforeId) {
        where.OR = [
          { sentAt: { lt: before } },
          { AND: [{ sentAt: before }, { id: { lt: input.beforeId } }] },
          { AND: [{ sentAt: null }, { capturedAt: { lt: before } }] },
          {
            AND: [
              { sentAt: null },
              { capturedAt: before },
              { id: { lt: input.beforeId } }
            ]
          }
        ];
      } else {
        where.OR = [{ sentAt: { lt: before } }, { AND: [{ sentAt: null }, { capturedAt: { lt: before } }] }];
      }
    }
  }

  const rowsDesc = await prisma.archivedMessage.findMany({
    where,
    orderBy: [{ sentAt: "desc" }, { capturedAt: "desc" }, { id: "desc" }],
    take: limit + 1
  });
  const hasMore = rowsDesc.length > limit;
  const slice = hasMore ? rowsDesc.slice(0, limit) : rowsDesc;
  const rows = slice.slice().reverse();
  const names = await nameMap(
    input.tenantId,
    rows.map((m) => m.operatorUserId).filter((id): id is string => !!id)
  );

  const data = rows.map((m) => {
    const peerName = dec(m.peerNameEnc);
    const selfName = dec(m.selfNameEnc);
    const opName = m.operatorUserId ? names.get(m.operatorUserId) ?? null : null;
    let sender_name: string | null = null;
    if (m.direction === "out") {
      sender_name =
        (selfName && !looksLikeWaId(selfName) ? selfName : null)
        || opName
        || "客服";
    } else if (m.chatType === "group") {
      sender_name =
        peerName && !looksLikeWaId(peerName) && peerName !== (dec(m.groupNameEnc) || "")
          ? peerName
          : "对方";
    } else {
      sender_name = peerName && !looksLikeWaId(peerName) ? peerName : "对方";
    }
    return {
      id: m.id,
      operator_user_id: m.operatorUserId,
      operator_name: opName,
      env_id: m.envId,
      platform: m.platform,
      chat_type: m.chatType,
      direction: m.direction,
      type: m.type,
      self_account: dec(m.selfAccountEnc),
      self_name: selfName,
      peer_account: dec(m.peerAccountEnc),
      peer_name: peerName,
      group_name: dec(m.groupNameEnc),
      sender_name,
      body: m.deleted ? "" : dec(m.edited ? m.editedBodyEnc : m.bodyEnc),
      pre_send_body: m.direction === "out" ? (dec(m.preSendBodyEnc) ?? dec(m.bodyEnc)) : null,
      edited: m.edited,
      edit_count: m.editCount,
      deleted: m.deleted,
      sent_at: m.sentAt ? m.sentAt.toISOString() : null,
      captured_at: m.capturedAt.toISOString()
    };
  });

  const oldest = data[0];
  return {
    messages: data,
    has_more: hasMore,
    next_before_sent_at: oldest?.sent_at || oldest?.captured_at || null,
    next_before_id: oldest?.id || null
  };
}
