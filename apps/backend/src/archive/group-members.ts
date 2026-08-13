import { encryptJson, decryptJson, hashForLookup } from "../common/utils/encryption.js";
import { getPrisma } from "../common/db.js";

export type IngestGroupMember = {
  account: string;
  display_name?: string;
  phone?: string;
  role?: string;
  is_admin?: boolean;
  joined_at?: string;
  left_at?: string;
};

export type GroupMemberExportRow = {
  display_name: string | null;
  account: string | null;
  phone: string | null;
  role: string | null;
  is_admin: boolean;
  joined_at: string | null;
  left_at: string | null;
  status: "active" | "left";
};

const enc = (v: string | undefined | null) => (v == null || v === "" ? null : encryptJson(v));
const dec = (v: string | null): string | null => {
  if (v == null) return null;
  try {
    return decryptJson<string>(v);
  } catch {
    return null;
  }
};

/** 从 WA id（如 86138…@c.us / @s.whatsapp.net）尽量抽出可读电话；@lid 不是电话 */
export function phoneFromAccount(account: string | null | undefined): string | null {
  if (!account) return null;
  const raw = account.trim();
  if (!raw || raw.includes("@lid")) return null;
  const beforeAt = raw.includes("@") ? raw.slice(0, raw.indexOf("@")) : raw;
  const digits = beforeAt.replace(/\D/g, "");
  if (digits.length >= 8 && digits.length <= 15) return digits;
  return null;
}

export async function replaceArchivedGroupMembers(input: {
  tenantId: string;
  archivedGroupId: string;
  members: IngestGroupMember[];
}): Promise<number> {
  const prisma = getPrisma();
  const now = new Date();
  const existing = await prisma.archivedGroupMember.findMany({
    where: { tenantId: input.tenantId, archivedGroupId: input.archivedGroupId },
    select: { memberRef: true, joinedAt: true, leftAt: true, phoneEnc: true }
  });
  const prevByRef = new Map(existing.map((e) => [e.memberRef, e]));

  const cleaned = input.members
    .map((m) => {
      const account = String(m.account || "").trim();
      const ref = account ? hashForLookup(account) : "";
      const prev = ref ? prevByRef.get(ref) : undefined;
      const incomingJoined = m.joined_at ? new Date(m.joined_at) : null;
      const joined_at =
        prev?.joinedAt
        ?? (incomingJoined && !Number.isNaN(incomingJoined.getTime()) ? incomingJoined : null);
      const incomingLeft = m.left_at ? new Date(m.left_at) : null;
      const left_at =
        incomingLeft && !Number.isNaN(incomingLeft.getTime())
          ? incomingLeft
          : prev?.leftAt ?? null;
      const incomingPhone = m.phone?.trim() || phoneFromAccount(m.account) || "";
      // 新上报空号时保留已有加密电话，避免 LID 暂未映射把好数据冲掉
      const phone = incomingPhone || dec(prev?.phoneEnc ?? null) || undefined;
      return {
        account,
        display_name: m.display_name?.trim() || undefined,
        phone,
        role: m.role?.trim() || undefined,
        is_admin: m.is_admin === true,
        joined_at,
        left_at
      };
    })
    .filter((m) => m.account.length > 0)
    .slice(0, 2000);

  await prisma.archivedGroupMember.deleteMany({
    where: { tenantId: input.tenantId, archivedGroupId: input.archivedGroupId }
  });
  if (!cleaned.length) return 0;

  await prisma.archivedGroupMember.createMany({
    data: cleaned.map((m) => ({
      tenantId: input.tenantId,
      archivedGroupId: input.archivedGroupId,
      memberRef: hashForLookup(m.account),
      accountEnc: enc(m.account),
      phoneEnc: enc(m.phone),
      displayNameEnc: enc(m.display_name),
      role: m.role ?? null,
      isAdmin: m.is_admin,
      joinedAt: m.joined_at,
      leftAt: m.left_at,
      capturedAt: now
    }))
  });
  return cleaned.length;
}

export async function listStoredGroupMembers(input: {
  tenantId: string;
  archivedGroupId: string;
}): Promise<GroupMemberExportRow[]> {
  const rows = await getPrisma().archivedGroupMember.findMany({
    where: { tenantId: input.tenantId, archivedGroupId: input.archivedGroupId },
    orderBy: [{ isAdmin: "desc" }, { joinedAt: "asc" }, { createdAt: "asc" }]
  });
  return rows.map((r) => {
    const account = dec(r.accountEnc);
    const phone = dec(r.phoneEnc) || phoneFromAccount(account);
    return {
      display_name: dec(r.displayNameEnc),
      account,
      phone,
      role: r.role,
      is_admin: r.isAdmin,
      joined_at: r.joinedAt?.toISOString() ?? null,
      left_at: r.leftAt?.toISOString() ?? null,
      status: r.leftAt ? "left" : "active"
    };
  });
}

/** IM：从会话成员表组装导出行（含已退群），并回写快照便于解散后仍可导出 */
export async function listAndSyncImGroupMembers(input: {
  tenantId: string;
  archivedGroupId: string;
  conversationId: string;
}): Promise<GroupMemberExportRow[]> {
  const prisma = getPrisma();
  const memberships = await prisma.imMembership.findMany({
    where: { tenantId: input.tenantId, conversationId: input.conversationId },
    orderBy: [{ joinedAt: "asc" }]
  });
  const userIds = memberships.map((m) => m.userId);
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { tenantId: input.tenantId, id: { in: userIds } },
        select: { id: true, username: true, nickname: true }
      })
    : [];
  const byId = new Map(users.map((u) => [u.id, u]));

  const ingest: IngestGroupMember[] = memberships.map((m) => {
    const u = byId.get(m.userId);
    const display =
      (u?.nickname && u.nickname.trim()) || (u?.username && u.username.trim()) || m.userId;
    return {
      account: m.userId,
      display_name: display,
      role: m.role,
      is_admin: m.role === "owner" || m.role === "admin",
      joined_at: m.joinedAt.toISOString(),
      left_at: m.leftAt?.toISOString()
    };
  });

  if (ingest.length) {
    await replaceArchivedGroupMembers({
      tenantId: input.tenantId,
      archivedGroupId: input.archivedGroupId,
      members: ingest
    });
  }

  return ingest.map((m) => ({
    display_name: m.display_name ?? null,
    account: m.account,
    phone: null,
    role: m.role ?? null,
    is_admin: m.is_admin === true,
    joined_at: m.joined_at ?? null,
    left_at: m.left_at ?? null,
    status: m.left_at ? "left" : "active"
  }));
}
