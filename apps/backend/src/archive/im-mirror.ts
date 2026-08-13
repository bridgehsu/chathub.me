/*
 * 内部 IM → 归档表镜像写入（platform=im）。
 * 失败只打日志，不阻断 IM 主流程。
 */
import { getPrisma } from "../common/db.js";
import { decryptJson, encryptJson, hashForLookup } from "../common/utils/encryption.js";
import { publicUrl } from "../media/minio.js";
import { ARCHIVE_PLATFORM_IM } from "./platform.js";
import { resolveIncomingGroupTitle } from "./group-title.js";

const enc = (v: string | undefined | null) => (v == null ? null : encryptJson(v));
const dec = (v: string | null): string | null => {
  if (v == null) return null;
  try {
    return decryptJson<string>(v);
  } catch {
    return null;
  }
};

function mapMsgType(type: string): string {
  const t = (type || "text").toLowerCase();
  if (t === "image" || t === "video" || t === "file" || t === "system") return t;
  return "text";
}

async function usernameOf(tenantId: string, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const u = await getPrisma().user.findFirst({
    where: { id: userId, tenantId },
    select: { username: true }
  });
  return u?.username ?? null;
}

/** 发消息成功后写入归档消息 */
export async function mirrorImMessageCreate(input: {
  tenantId: string;
  senderId: string;
  conversationId: string;
  chatType: "direct" | "group";
  groupTitle?: string | null;
  peerUserId?: string | null;
  messageId: string;
  type: string;
  body?: string | null;
  storageKey?: string | null;
  fileName?: string | null;
  sentAt: Date;
}): Promise<void> {
  const prisma = getPrisma();
  const fp = `im:${input.messageId}`;
  const dup = await prisma.archivedMessage.findUnique({
    where: { tenantId_fingerprint: { tenantId: input.tenantId, fingerprint: fp } }
  });
  if (dup) return;

  const [senderName, peerName] = await Promise.all([
    usernameOf(input.tenantId, input.senderId),
    usernameOf(input.tenantId, input.peerUserId)
  ]);
  const peerAccount =
    input.chatType === "group" ? input.conversationId : input.peerUserId ?? undefined;

  let archiveBody = input.body ?? null;
  if (input.storageKey) {
    const url = publicUrl(input.storageKey);
    const caption = input.body?.trim();
    const isJustFileName = caption && input.fileName && caption === input.fileName;
    archiveBody = caption && !isJustFileName ? `${url}\n${caption}` : url;
  }

  const m = await prisma.archivedMessage.create({
    data: {
      tenantId: input.tenantId,
      operatorUserId: input.senderId,
      envId: null,
      platform: ARCHIVE_PLATFORM_IM,
      chatType: input.chatType,
      conversationRef: hashForLookup(input.conversationId),
      groupNameEnc: input.chatType === "group" ? enc(input.groupTitle ?? undefined) : null,
      direction: "out",
      type: mapMsgType(input.type),
      selfAccountHash: hashForLookup(input.senderId),
      selfAccountEnc: enc(input.senderId),
      selfNameEnc: enc(senderName ?? undefined),
      peerAccountHash: peerAccount ? hashForLookup(peerAccount) : null,
      peerAccountEnc: enc(peerAccount),
      peerNameEnc: enc(
        input.chatType === "group" ? input.groupTitle ?? undefined : peerName ?? undefined
      ),
      bodyEnc: enc(archiveBody),
      fingerprint: fp,
      sentAt: input.sentAt
    }
  });
  await prisma.archivedMessageRevision.create({
    data: {
      tenantId: input.tenantId,
      messageId: m.id,
      revision: 0,
      op: "create",
      operatorUserId: input.senderId,
      bodyEnc: enc(archiveBody),
      occurredAt: input.sentAt
    }
  });
}

export async function mirrorImMessageEdit(input: {
  tenantId: string;
  messageId: string;
  editorId: string;
  editedBody: string;
  at: Date;
}): Promise<void> {
  const prisma = getPrisma();
  const fp = `im:${input.messageId}`;
  const m = await prisma.archivedMessage.findUnique({
    where: { tenantId_fingerprint: { tenantId: input.tenantId, fingerprint: fp } }
  });
  if (!m) return;
  await prisma.archivedMessage.update({
    where: { id: m.id },
    data: {
      edited: true,
      editCount: m.editCount + 1,
      editedBodyEnc: enc(input.editedBody),
      editedAt: input.at,
      operatorUserId: input.editorId
    }
  });
  await prisma.archivedMessageRevision.create({
    data: {
      tenantId: input.tenantId,
      messageId: m.id,
      revision: m.editCount + 1,
      op: "edit",
      operatorUserId: input.editorId,
      bodyEnc: enc(input.editedBody),
      occurredAt: input.at
    }
  });
}

export async function mirrorImMessageDelete(input: {
  tenantId: string;
  messageId: string;
  operatorId: string;
  at: Date;
}): Promise<void> {
  const prisma = getPrisma();
  const fp = `im:${input.messageId}`;
  const m = await prisma.archivedMessage.findUnique({
    where: { tenantId_fingerprint: { tenantId: input.tenantId, fingerprint: fp } }
  });
  if (!m || m.deleted) return;
  await prisma.archivedMessage.update({
    where: { id: m.id },
    data: { deleted: true, deletedAt: input.at, operatorUserId: input.operatorId }
  });
  await prisma.archivedMessageRevision.create({
    data: {
      tenantId: input.tenantId,
      messageId: m.id,
      revision: m.editCount + 1,
      op: "delete",
      operatorUserId: input.operatorId,
      bodyEnc: null,
      occurredAt: input.at
    }
  });
}

/** 群创建 / 改名 / 人数变化 */
export async function mirrorImGroupUpsert(input: {
  tenantId: string;
  operatorUserId: string;
  groupId: string;
  title?: string | null;
  creatorId?: string | null;
  memberCount?: number;
  event: "created" | "updated";
  at?: Date;
}): Promise<void> {
  const prisma = getPrisma();
  const groupRef = hashForLookup(input.groupId);
  const existing = await prisma.archivedGroup.findUnique({
    where: { tenantId_groupRef: { tenantId: input.tenantId, groupRef } }
  });
  const when = input.at ?? new Date();
  const creatorName = await usernameOf(input.tenantId, input.creatorId);
  const incomingCount =
    typeof input.memberCount === "number" && input.memberCount > 0 ? input.memberCount : null;

  if (!existing) {
    const g = await prisma.archivedGroup.create({
      data: {
        tenantId: input.tenantId,
        operatorUserId: input.operatorUserId,
        envId: null,
        platform: ARCHIVE_PLATFORM_IM,
        groupRef,
        groupIdEnc: enc(input.groupId),
        titleEnc: enc(input.title ?? undefined),
        creatorHash: input.creatorId ? hashForLookup(input.creatorId) : null,
        creatorEnc: enc(input.creatorId ?? undefined),
        creatorNameEnc: enc(creatorName ?? undefined),
        memberCount: incomingCount,
        status: "active",
        createdAtSrc: when,
        updatedAtSrc: null
      }
    });
    await prisma.archivedGroupEvent.create({
      data: {
        tenantId: input.tenantId,
        groupId: g.id,
        event: "created",
        operatorUserId: input.operatorUserId,
        titleEnc: enc(input.title ?? undefined),
        memberCount: incomingCount,
        occurredAt: when
      }
    });
    return;
  }

  const titleRes = resolveIncomingGroupTitle(input.title, dec(existing.titleEnc));
  const memberChanged =
    incomingCount != null
    && existing.memberCount != null
    && existing.memberCount > 0
    && incomingCount !== existing.memberCount;

  let event: string | null = null;
  if (memberChanged) event = "member_count_changed";
  else if (titleRes.changed) event = "title_changed";

  await prisma.archivedGroup.update({
    where: { id: existing.id },
    data: {
      ...(event ? { operatorUserId: input.operatorUserId } : {}),
      titleEnc: titleRes.accept != null ? enc(titleRes.accept) : existing.titleEnc,
      memberCount: incomingCount != null ? incomingCount : existing.memberCount,
      creatorEnc: input.creatorId != null ? enc(input.creatorId) : existing.creatorEnc,
      creatorHash: input.creatorId != null ? hashForLookup(input.creatorId) : existing.creatorHash,
      creatorNameEnc: creatorName != null ? enc(creatorName) : existing.creatorNameEnc,
      ...(event ? { updatedAtSrc: when } : {})
    }
  });

  if (event) {
    await prisma.archivedGroupEvent.create({
      data: {
        tenantId: input.tenantId,
        groupId: existing.id,
        event,
        operatorUserId: input.operatorUserId,
        titleEnc:
          event === "title_changed" && titleRes.accept != null
            ? enc(titleRes.accept)
            : existing.titleEnc,
        memberCount: incomingCount ?? existing.memberCount,
        occurredAt: when
      }
    });
  }
}

export async function mirrorImGroupDissolve(input: {
  tenantId: string;
  operatorUserId: string;
  groupId: string;
  at?: Date;
}): Promise<void> {
  const prisma = getPrisma();
  const groupRef = hashForLookup(input.groupId);
  let g = await prisma.archivedGroup.findUnique({
    where: { tenantId_groupRef: { tenantId: input.tenantId, groupRef } }
  });
  if (!g) {
    await mirrorImGroupUpsert({
      tenantId: input.tenantId,
      operatorUserId: input.operatorUserId,
      groupId: input.groupId,
      event: "created",
      at: input.at
    });
    g = await prisma.archivedGroup.findUnique({
      where: { tenantId_groupRef: { tenantId: input.tenantId, groupRef } }
    });
  }
  if (!g) return;
  const when = input.at ?? new Date();
  await prisma.archivedGroup.update({
    where: { id: g.id },
    data: { status: "dissolved", dissolvedAt: when, operatorUserId: input.operatorUserId }
  });
  await prisma.archivedGroupEvent.create({
    data: {
      tenantId: input.tenantId,
      groupId: g.id,
      event: "dissolved",
      operatorUserId: input.operatorUserId,
      memberCount: g.memberCount,
      occurredAt: when
    }
  });
}

/** 包装：失败不影响 IM */
export function safeMirror(fn: () => Promise<void>): void {
  void fn().catch((err) => {
    console.error("[archive/im-mirror]", err instanceof Error ? err.message : err);
  });
}
