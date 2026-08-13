import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { encryptJson, decryptJson, hashForLookup } from "../common/utils/encryption.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { buildArchiveObjectKey, publicUrl, uploadObject } from "../media/minio.js";
import { decodeTextBytes, TEXT_PLAIN_UTF8 } from "../media/text-utils.js";
import {
  ARCHIVE_PLATFORM_IM,
  ARCHIVE_PLATFORM_TELEGRAM,
  ARCHIVE_PLATFORM_WHATSAPP,
  externalBrowsePlatformWhere,
  normalizeArchivePlatform,
  normalizeTelegramChatType,
  parseExternalArchivePlatform,
  scopeWhatsAppFingerprint
} from "./platform.js";
import {
  listBrowseConversationMessages,
  listBrowseConversations,
  listBrowseOperators
} from "./browse.js";

/** WhatsApp/Telegram 归档列表导出：排除 IM（含历史混入的 telegram） */
const WA_PLATFORM_WHERE = { platform: { not: ARCHIVE_PLATFORM_IM } };

/*
 * MVP7 客户留痕 · 聊天记录归档。
 * - 正文/编辑内容/账户原文 一律 AES 加密；账户/会话另存 HMAC；operator 从 token 写（防伪造）。
 * - 上行按 fingerprint 幂等：已存在则跳过、不覆盖真实正文（架构 §9）；编辑/删除走 /archive/operations 增量更新 + 追加修订。
 * - WA 指纹须含 env（wa:{envId}:{msgId}）：同群多客服看到同一 WA id，裸 wa:id 会导致先入库客服独占。
 * - 管理后台按明文字段返回（无脱敏）；附件、导出本轮不做（契约预留）。
 */

const CHAT_TYPES = ["group", "direct"] as const;
const DIRECTIONS = ["in", "out"] as const;
const MSG_TYPES = ["text", "image", "video", "file", "voice", "emoji", "sticker", "system"] as const;
const RETENTION_KEY = "archive.retention_days";
const DEFAULT_RETENTION = 90;

const messageInSchema = z.object({
  env_id: z.string().max(64).optional(),
  platform: z.string().max(32).optional(),
  chat_type: z.enum(CHAT_TYPES),
  conversation_id: z.string().min(1).max(256),
  group_name: z.string().max(256).optional(),
  direction: z.enum(DIRECTIONS),
  type: z.enum(MSG_TYPES).optional(),
  self_account: z.string().max(256).optional(),
  self_name: z.string().max(256).optional(),
  peer_account: z.string().max(256).optional(),
  peer_name: z.string().max(256).optional(),
  // 媒体入库 body 多为公开 URL（± 说明文字）
  body: z.string().max(32_768).optional(),
  pre_send_body: z.string().max(32_768).optional(),
  edited_body: z.string().max(32_768).optional(),
  deleted: z.boolean().optional(),
  fingerprint: z.string().min(1).max(256),
  sent_at: z.string().datetime().optional(),
  edited_at: z.string().datetime().optional(),
  deleted_at: z.string().datetime().optional()
});
const ingestSchema = z.object({ items: z.array(messageInSchema).min(1).max(200) }).strict();
const operationSchema = z
  .object({
    fingerprint: z.string().min(1).max(256),
    env_id: z.string().max(64).optional(),
    op: z.enum(["edit", "delete"]),
    edited_body: z.string().max(32_768).optional(),
    at: z.string().datetime().optional()
  })
  .strict();
const retentionSchema = z.object({ days: z.number().int().min(0).max(3650), reason_code: z.string().max(64).optional() }).strict();

const bad = (reply: FastifyReply, req: FastifyRequest) =>
  reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";

/** 批量解析操作客服 user_id → username（客服名称） */
async function operatorNameMap(tenantId: string, userIds: Array<string | null | undefined>): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === "string" && id.length > 0))];
  if (ids.length === 0) return new Map();
  const prisma = getPrisma();
  const users = await prisma.user.findMany({
    where: { tenantId, id: { in: ids } },
    select: { id: true, username: true }
  });
  return new Map(users.map((u) => [u.id, u.username]));
}

/** WhatsApp JID / 纯数字号：不适合当展示名 */
function looksLikeWaId(value: string | null | undefined): boolean {
  if (!value) return false;
  const t = value.trim();
  return /@(c\.us|g\.us|lid|s\.whatsapp\.net)$/i.test(t) || /^\d{6,}$/.test(t);
}

/** 展示名：优先可读名称，不回退到原始账号 id */
function displayPersonLabel(name: string | null | undefined, fallback: string): string {
  const n = name?.trim();
  if (n && !looksLikeWaId(n)) return n;
  return fallback;
}
const enc = (v: string | undefined | null) => (v == null ? null : encryptJson(v));
const dec = (v: string | null): string | null => {
  if (v == null) return null;
  try {
    return decryptJson<string>(v);
  } catch {
    return null;
  }
};

type SoftSibling = {
  id: string;
  fingerprint: string;
  bodyEnc: string | null;
  editedBodyEnc: string | null;
  edited: boolean;
  editCount: number;
  deleted: boolean;
  editedAt: Date | null;
  deletedAt: Date | null;
  capturedAt: Date;
};

/** 媒体占位正文：可被实际上传 URL / base64 升级 */
function isMediaPlaceholderBody(body: string): boolean {
  const t = body.trim();
  if (/^\[(image|video|file|voice|sticker)\](\n|$)/i.test(t)) return true;
  if (t === "__pending_disk__" || t.startsWith("__pending_disk__\n") || t.startsWith("__pending_disk__:")) {
    return true;
  }
  return false;
}

/** 软去重键：同一会话、同一秒、同方向、同类型、同对端 → 视为同一条消息的裂变副本（勿把同秒文本与文件并成一条） */
function softSiblingWhere(args: {
  tenantId: string;
  conversationRef: string;
  direction: string;
  envId: string | null;
  platform: string;
  sentAt: Date | null;
  type?: string | null;
  peerAccountHash?: string | null;
}) {
  return {
    tenantId: args.tenantId,
    conversationRef: args.conversationRef,
    direction: args.direction,
    envId: args.envId,
    platform: args.platform, // 精确匹配平台；已排除用 platform=im 的镜像
    sentAt: args.sentAt,
    ...(args.type ? { type: args.type } : {}),
    ...(args.peerAccountHash !== undefined ? { peerAccountHash: args.peerAccountHash } : {})
  };
}

function isTgSoftFingerprint(fp: string): boolean {
  return /^tg:fp_/i.test(fp);
}

function normalizeArchiveFileName(name: string): string {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, "");
}

function archiveFileNamesLooselyMatch(a?: string, b?: string): boolean {
  const na = normalizeArchiveFileName(a || "");
  const nb = normalizeArchiveFileName(b || "");
  if (!na || !nb) return false;
  const extA = na.includes(".") ? na.slice(na.lastIndexOf(".")) : "";
  const extB = nb.includes(".") ? nb.slice(nb.lastIndexOf(".")) : "";
  if (extA && extB && extA !== extB) return false;
  if (na === nb) return true;
  for (const sep of ["...", "…", "⋯", "‥"]) {
    if (na.includes(sep)) {
      const [p, s] = na.split(sep);
      if (p && s && nb.includes(p) && nb.endsWith(s)) return true;
    }
    if (nb.includes(sep)) {
      const [p, s] = nb.split(sep);
      if (p && s && na.includes(p) && na.endsWith(s)) return true;
    }
  }
  if (extA && extA === extB) {
    const stemA = na.slice(0, -extA.length);
    const stemB = nb.slice(0, -extB.length);
    if (stemA.length >= 3 && stemB.endsWith(stemA)) return true;
    if (stemB.length >= 3 && stemA.endsWith(stemB)) return true;
    if (stemA.length >= 12 && stemB.includes(stemA)) return true;
    if (stemB.length >= 12 && stemA.includes(stemB)) return true;
  }
  return false;
}

function filenameFromArchiveBody(body: string): string {
  const t = String(body || "").trim();
  if (!t) return "";
  if (/^__pending_disk__/i.test(t)) {
    if (t.includes("\n")) return t.split(/\r?\n/).slice(1).join(" ").trim();
    if (t.startsWith("__pending_disk__:")) return t.slice("__pending_disk__:".length).trim();
    return "";
  }
  const first = t.split(/\r?\n/)[0]?.trim() || "";
  if (/^https?:\/\//i.test(first)) {
    try {
      const path = new URL(first).pathname;
      return decodeURIComponent(path.split("/").pop() || "");
    } catch {
      return decodeURIComponent(first.split("?")[0]?.split("/").pop() || "");
    }
  }
  return "";
}

/**
 * TG 文件：仅按「文件名身份」合并 pending↔URL（或同 URL），避免同秒误绑不同文件。
 * 例如发送时已写入最终 URL 后，气泡再上报 __pending_disk__ 应被吸收，不落第二条。
 */
async function findTelegramFileIdentitySibling(args: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prisma: any;
  tenantId: string;
  conversationRef: string;
  direction: string;
  envId: string | null;
  platform: string;
  incomingBody: string;
  peerAccountHash?: string | null;
  windowMs?: number;
}): Promise<{ id: string; fingerprint: string; bodyEnc: string | null; type: string | null } | null> {
  if (args.platform !== ARCHIVE_PLATFORM_TELEGRAM) return null;
  const incoming = String(args.incomingBody || "").trim();
  if (!incoming) return null;
  const incomingName = filenameFromArchiveBody(incoming);
  if (!incomingName) return null;
  const incomingPending = isMediaPlaceholderBody(incoming);
  const incomingUrl = /^https?:\/\//i.test(incoming.split(/\r?\n/)[0] || "");
  if (!incomingPending && !incomingUrl) return null;

  const since = new Date(Date.now() - Math.max(5_000, args.windowMs ?? 120_000));
  const candidates = await args.prisma.archivedMessage.findMany({
    where: {
      tenantId: args.tenantId,
      conversationRef: args.conversationRef,
      direction: args.direction,
      envId: args.envId,
      platform: args.platform,
      type: "file",
      capturedAt: { gte: since },
      ...(args.peerAccountHash !== undefined ? { peerAccountHash: args.peerAccountHash } : {})
    },
    orderBy: { capturedAt: "desc" },
    take: 40
  });

  for (const row of candidates as Array<{
    id: string;
    fingerprint: string;
    bodyEnc: string | null;
    type: string | null;
  }>) {
    const bodyRaw = row.bodyEnc != null ? dec(row.bodyEnc) : null;
    if (!bodyRaw) continue;
    const body = String(bodyRaw).trim();
    const name = filenameFromArchiveBody(body);
    if (!name || !archiveFileNamesLooselyMatch(name, incomingName)) continue;
    const rowPending = isMediaPlaceholderBody(body);
    const rowUrl = /^https?:\/\//i.test(body.split(/\r?\n/)[0] || "");
    if (incomingPending && rowUrl) return row;
    if (incomingUrl && rowPending) return row;
    if (incomingUrl && rowUrl) {
      const inUrl = incoming.split(/\r?\n/)[0]?.trim() || "";
      const existingUrl = body.split(/\r?\n/)[0]?.trim() || "";
      if (inUrl && existingUrl && inUrl === existingUrl) return row;
    }
  }
  return null;
}

/** TG：封面 image→video / softMid→真实 mid 裂变时合并到已有行（不动 WA） */
async function findTelegramMediaSoftSibling(args: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prisma: any;
  tenantId: string;
  conversationRef: string;
  direction: string;
  envId: string | null;
  platform: string;
  sentAt: Date;
  type?: string | null;
  peerAccountHash?: string | null;
  incomingFingerprint: string;
}): Promise<{ id: string; fingerprint: string; bodyEnc: string | null; type: string | null } | null> {
  if (args.platform !== ARCHIVE_PLATFORM_TELEGRAM) return null;
  // 文件不做「同秒同类型」软合并（会把 TXT 盖到 PDF）；文件走 findTelegramFileIdentitySibling。
  if (args.type === "file") return null;
  const base = {
    tenantId: args.tenantId,
    conversationRef: args.conversationRef,
    direction: args.direction,
    envId: args.envId,
    platform: args.platform,
    ...(args.peerAccountHash !== undefined ? { peerAccountHash: args.peerAccountHash } : {})
  };
  const exact = await args.prisma.archivedMessage.findFirst({
    where: { ...base, sentAt: args.sentAt, ...(args.type ? { type: args.type } : {}) },
    orderBy: { capturedAt: "asc" }
  });
  if (exact) return exact;

  // 同秒 image ↔ video（封面误判裂变）
  if (args.type === "video" || args.type === "image") {
    const alt = await args.prisma.archivedMessage.findFirst({
      where: {
        ...base,
        sentAt: args.sentAt,
        type: args.type === "video" ? "image" : "video"
      },
      orderBy: { capturedAt: "asc" }
    });
    if (alt) return alt;
  }

  // 真实 mid 吸收近期 softMid 孤儿（sentAt 空或 ±5s）
  if (!isTgSoftFingerprint(args.incomingFingerprint)) {
    const from = new Date(args.sentAt.getTime() - 5000);
    const to = new Date(args.sentAt.getTime() + 5000);
    const types =
      args.type === "video" || args.type === "image"
        ? ["image", "video"]
        : args.type
          ? [args.type]
          : undefined;
    const orphans = await args.prisma.archivedMessage.findMany({
      where: {
        ...base,
        fingerprint: { startsWith: "tg:fp_" },
        capturedAt: { gte: new Date(Date.now() - 10 * 60 * 1000) },
        OR: [{ sentAt: null }, { sentAt: { gte: from, lte: to } }],
        ...(types ? { type: { in: types } } : {})
      },
      orderBy: { capturedAt: "desc" },
      take: 8
    });
    for (const row of orphans) {
      const raw = row.bodyEnc != null ? dec(row.bodyEnc) : null;
      const body = raw?.trim() || "";
      if (isMediaPlaceholderBody(body) || /^https?:\/\//i.test(body.split(/\r?\n/)[0] || "")) {
        return row;
      }
    }
  }
  return null;
}

function softKeyOf(m: {
  tenantId: string;
  conversationRef: string;
  direction: string;
  envId: string | null;
  platform: string;
  sentAt: Date | null;
  type?: string | null;
}): string {
  const sent = m.sentAt ? m.sentAt.toISOString() : "null";
  return [m.tenantId, m.conversationRef, m.direction, m.envId ?? "", m.platform, m.type ?? "", sent].join("|");
}

/** 选主记录：优先有编辑/有正文的，删除占位垫底 */
function pickPrimaryMessage<T extends SoftSibling>(rows: T[]): T {
  return [...rows].sort((a, b) => {
    if (b.editCount !== a.editCount) return b.editCount - a.editCount;
    if (a.edited !== b.edited) return Number(b.edited) - Number(a.edited);
    const aBody = !!(a.editedBodyEnc || a.bodyEnc);
    const bBody = !!(b.editedBodyEnc || b.bodyEnc);
    if (aBody !== bBody) return Number(bBody) - Number(aBody);
    if (a.deleted !== b.deleted) return Number(a.deleted) - Number(b.deleted);
    return a.capturedAt.getTime() - b.capturedAt.getTime();
  })[0]!;
}

/** 仅在像「编辑行 + 删除行」裂变时合并，避免误并同一秒两条真实消息 */
function looksLikeFingerprintSplit(rows: SoftSibling[]): boolean {
  if (rows.length < 2) return false;
  const anyDeleted = rows.some((r) => r.deleted);
  const anyEdited = rows.some((r) => r.edited || r.editCount > 0);
  if (anyDeleted && anyEdited) return true;
  const withBody = rows.some((r) => !!(r.editedBodyEnc || r.bodyEnc));
  const withoutBody = rows.some((r) => !(r.editedBodyEnc || r.bodyEnc));
  return withBody && withoutBody;
}

/** 把 sibling 的修订并入 primary，再删掉 sibling 行（修复历史裂变双行） */
async function absorbArchiveSiblings(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  primary: SoftSibling,
  siblings: SoftSibling[]
): Promise<SoftSibling> {
  let merged: SoftSibling = { ...primary };
  for (const sib of siblings) {
    if (sib.id === primary.id) continue;
    const baseRev = await tx.archivedMessageRevision.count({ where: { messageId: primary.id } });
    const sibRevs = await tx.archivedMessageRevision.findMany({
      where: { messageId: sib.id },
      orderBy: { revision: "asc" }
    });
    let offset = 0;
    for (const r of sibRevs) {
      // 跳过重复的 create（主记录已有）；其余 edit/delete 并入时间线
      if (r.op === "create" && baseRev > 0) continue;
      await tx.archivedMessageRevision.create({
        data: {
          tenantId: r.tenantId,
          messageId: primary.id,
          revision: baseRev + offset,
          op: r.op,
          operatorUserId: r.operatorUserId,
          bodyEnc: r.bodyEnc,
          occurredAt: r.occurredAt
        }
      });
      offset++;
    }
    await tx.archivedMessageRevision.deleteMany({ where: { messageId: sib.id } });
    await tx.archivedMessage.delete({ where: { id: sib.id } });

    // 把 sibling 上更完整的编辑态写回主记录
    const nextEditCount = Math.max(merged.editCount, sib.editCount);
    const preferSibEdit = sib.edited && (!merged.edited || sib.editCount >= merged.editCount);
    merged = {
      ...merged,
      edited: merged.edited || sib.edited,
      editCount: nextEditCount,
      editedBodyEnc: preferSibEdit ? sib.editedBodyEnc ?? merged.editedBodyEnc : merged.editedBodyEnc,
      bodyEnc: merged.bodyEnc || sib.bodyEnc,
      editedAt: preferSibEdit ? sib.editedAt ?? merged.editedAt : merged.editedAt ?? sib.editedAt,
      deleted: merged.deleted || sib.deleted,
      deletedAt: merged.deletedAt ?? sib.deletedAt
    };
  }
  if (
    merged.edited !== primary.edited
    || merged.editCount !== primary.editCount
    || merged.editedBodyEnc !== primary.editedBodyEnc
    || merged.bodyEnc !== primary.bodyEnc
    || merged.deleted !== primary.deleted
  ) {
    await tx.archivedMessage.update({
      where: { id: primary.id },
      data: {
        edited: merged.edited,
        editCount: merged.editCount,
        editedBodyEnc: merged.editedBodyEnc,
        bodyEnc: merged.bodyEnc,
        editedAt: merged.editedAt,
        deleted: merged.deleted,
        deletedAt: merged.deletedAt
      }
    });
  }
  return merged;
}

export async function archiveRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  // ── 归档文件上传（直接返回公开 URL，不入库） ──
  app.post("/archive/upload-file", { preHandler: [requireAuth, requirePermission("ARCHIVE_INGEST")] }, async (req, reply) => {
    const data = await req.file();
    if (!data) return reply.status(400).send({ ok: false, error: "no_file", reqId: req.id });

    const filename = data.filename || "archive.bin";
    let mimeType = data.mimetype || "application/octet-stream";
    const chunks: Buffer[] = [];
    for await (const chunk of data.file) chunks.push(chunk as Buffer);
    let buffer = Buffer.concat(chunks);

    // txt：兼容 GBK/ANSI，统一转 UTF-8 再存，避免打开乱码
    const isTxt =
      filename.toLowerCase().endsWith(".txt")
      || mimeType.toLowerCase().startsWith("text/plain");
    if (isTxt) {
      const text = decodeTextBytes(buffer);
      buffer = Buffer.from(text, "utf8");
      mimeType = TEXT_PLAIN_UTF8;
    }

    const bucketKey = buildArchiveObjectKey(filename);
    await uploadObject(bucketKey, buffer, mimeType);

    return reply.status(201).send({
      ok: true,
      data: {
        url: publicUrl(bucketKey),
        bucket_key: bucketKey,
        filename,
        mime_type: mimeType
      }
    });
  });

  // ── 上行入库（幂等） ──
  app.post("/archive/messages", { preHandler: [requireAuth, requirePermission("ARCHIVE_INGEST")] }, async (req, reply) => {
    const parsed = ingestSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    let created = 0;
    let existed = 0;
    const platforms = new Set<string>();
    for (const raw of parsed.data.items) {
      const it = {
        ...raw,
        fingerprint: scopeWhatsAppFingerprint(raw.fingerprint, raw.env_id)
      };
      const dup = await prisma.archivedMessage.findUnique({
        where: { tenantId_fingerprint: { tenantId: u.tenant_id, fingerprint: it.fingerprint } }
      });
      if (dup) {
        // 允许用实际上传 URL 覆盖媒体占位正文（如 [image]），否则管理端永远无法预览
        const existingBodyRaw = dup.bodyEnc != null ? dec(dup.bodyEnc) : null;
        const decryptBroken = dup.bodyEnc != null && existingBodyRaw == null;
        const existingBody = existingBodyRaw?.trim() || "";
        const incoming = (it.body || "").trim();
        const placeholder = isMediaPlaceholderBody(existingBody);
        const firstIncoming = incoming.split(/\r?\n/)[0]?.trim() || "";
        const firstExisting = existingBody.split(/\r?\n/)[0]?.trim() || "";
        const incomingMediaUrl = /^https?:\/\//i.test(firstIncoming);
        const existingMediaUrl = /^https?:\/\//i.test(firstExisting);
        const mediaTypes = new Set(["image", "video", "file", "voice", "sticker"]);
        const tgImageToVideo =
          normalizeArchivePlatform(it.fingerprint, it.platform ?? dup.platform) === ARCHIVE_PLATFORM_TELEGRAM
          && String(dup.type || "") === "image"
          && String(it.type || "") === "video"
          && incomingMediaUrl;
        const upgrade =
          (
            placeholder
            && (
              /^https?:\/\//i.test(incoming)
              || /^data:[\w.+/-]+;base64,/i.test(incoming)
              || (incoming.length >= 64 && /^[A-Za-z0-9+/]+={0,2}$/.test(incoming.replace(/\s/g, "")))
            )
          )
          // 已入库纯说明文字（无 URL）时，允许补成「媒体 URL + 说明」
          || (
            incomingMediaUrl
            && !existingMediaUrl
            && mediaTypes.has(String(it.type || dup.type || ""))
          )
          // TG：封面图 URL → 正片视频 URL
          || tgImageToVideo;
        // 密钥错配时密文仍在但解密为 null：允许用新上报正文/昵称重写（不覆盖已成功解密的正文）
        const healDecrypt =
          decryptBroken
          && Boolean(incoming);
        const correctedPlatform = normalizeArchivePlatform(it.fingerprint, it.platform ?? dup.platform);
        const correctedChatType =
          correctedPlatform === ARCHIVE_PLATFORM_TELEGRAM
            ? normalizeTelegramChatType(it.conversation_id, it.chat_type)
            : it.chat_type;
        const patch: {
          bodyEnc?: string | null;
          type?: string;
          platform?: string;
          chatType?: string;
          peerNameEnc?: string | null;
          selfNameEnc?: string | null;
          groupNameEnc?: string | null;
        } = {};
        if (upgrade || healDecrypt) {
          patch.bodyEnc = enc(it.body);
          patch.type = it.type ?? dup.type;
        }
        if (healDecrypt) {
          if (it.peer_name) patch.peerNameEnc = enc(it.peer_name);
          if (it.self_name) patch.selfNameEnc = enc(it.self_name);
          if (it.group_name) patch.groupNameEnc = enc(it.group_name);
        } else if (it.peer_name && (dup.peerNameEnc == null || dec(dup.peerNameEnc) == null)) {
          patch.peerNameEnc = enc(it.peer_name);
        }
        if (dup.platform !== correctedPlatform) patch.platform = correctedPlatform;
        if (dup.chatType !== correctedChatType) patch.chatType = correctedChatType;
        if (Object.keys(patch).length) {
          await prisma.archivedMessage.update({ where: { id: dup.id }, data: patch });
        }
        existed++;
        continue; // 幂等：不覆盖已入库真实正文
      }
      const conversationRef = hashForLookup(it.conversation_id);
      // 指纹前缀优先（wa:/tg:/im:），避免客户端误标 platform 导致浏览串台
      const platform = normalizeArchivePlatform(it.fingerprint, it.platform);
      const chatType =
        platform === ARCHIVE_PLATFORM_TELEGRAM
          ? normalizeTelegramChatType(it.conversation_id, it.chat_type)
          : it.chat_type;
      const sentAt = it.sent_at ? new Date(it.sent_at) : null;
      const peerAccountHash = it.peer_account ? hashForLookup(it.peer_account) : null;
      const preSendBody = it.direction === "out" ? (it.pre_send_body ?? it.body) : undefined;
      // 软去重：TG 图/视频同秒合并；TG 文件仅按文件名身份合并 pending↔URL（防错绑）。
      let softDup =
        sentAt
          ? (
            platform === ARCHIVE_PLATFORM_TELEGRAM
              ? await findTelegramMediaSoftSibling({
                  prisma,
                  tenantId: u.tenant_id,
                  conversationRef,
                  direction: it.direction,
                  envId: it.env_id ?? null,
                  platform,
                  sentAt,
                  type: it.type,
                  peerAccountHash,
                  incomingFingerprint: it.fingerprint
                })
              : await prisma.archivedMessage.findFirst({
                  where: softSiblingWhere({
                    tenantId: u.tenant_id,
                    conversationRef,
                    direction: it.direction,
                    envId: it.env_id ?? null,
                    platform,
                    sentAt,
                    type: it.type,
                    peerAccountHash
                  })
                })
          )
          : null;
      if (
        !softDup
        && platform === ARCHIVE_PLATFORM_TELEGRAM
        && String(it.type || "") === "file"
        && it.body
      ) {
        softDup = await findTelegramFileIdentitySibling({
          prisma,
          tenantId: u.tenant_id,
          conversationRef,
          direction: it.direction,
          envId: it.env_id ?? null,
          platform,
          incomingBody: it.body,
          peerAccountHash
        });
      }
      if (softDup) {
          const existingBodyRaw = softDup.bodyEnc != null ? dec(softDup.bodyEnc) : null;
          const decryptBroken = softDup.bodyEnc != null && existingBodyRaw == null;
          const existingBody = existingBodyRaw?.trim() || "";
          const incoming = (it.body || "").trim();
          const placeholder = isMediaPlaceholderBody(existingBody);
          const firstIncoming = incoming.split(/\r?\n/)[0]?.trim() || "";
          const firstExisting = existingBody.split(/\r?\n/)[0]?.trim() || "";
          const incomingMediaUrl = /^https?:\/\//i.test(firstIncoming);
          const existingMediaUrl = /^https?:\/\//i.test(firstExisting);
          const mediaTypes = new Set(["image", "video", "file", "voice", "sticker"]);
          const tgImageToVideo =
            platform === ARCHIVE_PLATFORM_TELEGRAM
            && String(softDup.type || "") === "image"
            && String(it.type || "") === "video"
            && incomingMediaUrl;
          const upgrade =
            (
              placeholder
              && (
                /^https?:\/\//i.test(incoming)
                || /^data:[\w.+/-]+;base64,/i.test(incoming)
                || (incoming.length >= 64 && /^[A-Za-z0-9+/]+={0,2}$/.test(incoming.replace(/\s/g, "")))
              )
            )
            || (
              incomingMediaUrl
              && !existingMediaUrl
              && mediaTypes.has(String(it.type || softDup.type || ""))
            )
            || tgImageToVideo;
          const healDecrypt = decryptBroken && Boolean(incoming);
          if (upgrade || healDecrypt) {
            const nextType = it.type || softDup.type || undefined;
            await prisma.archivedMessage.update({
              where: { id: softDup.id },
              data: {
                bodyEnc: enc(it.body),
                ...(nextType ? { type: nextType } : {}),
                ...(healDecrypt && it.peer_name ? { peerNameEnc: enc(it.peer_name) } : {}),
                ...(healDecrypt && it.self_name ? { selfNameEnc: enc(it.self_name) } : {}),
                ...(healDecrypt && it.group_name ? { groupNameEnc: enc(it.group_name) } : {})
              }
            });
          }
          existed++;
          continue;
      }
      const isEdited = it.edited_body != null;
      const created_ = await prisma.$transaction(async (tx) => {
        const m = await tx.archivedMessage.create({
          data: {
            tenantId: u.tenant_id, operatorUserId: u.sub, envId: it.env_id ?? null,
            platform, chatType,
            conversationRef, groupNameEnc: enc(chatType === "group" ? it.group_name : undefined),
            direction: it.direction, type: it.type ?? "text",
            selfAccountHash: it.self_account ? hashForLookup(it.self_account) : null, selfAccountEnc: enc(it.self_account), selfNameEnc: enc(it.self_name),
            peerAccountHash: it.peer_account ? hashForLookup(it.peer_account) : null, peerAccountEnc: enc(it.peer_account), peerNameEnc: enc(it.peer_name),
            bodyEnc: enc(it.body), preSendBodyEnc: enc(preSendBody), editedBodyEnc: enc(it.edited_body), edited: isEdited, editCount: isEdited ? 1 : 0,
            deleted: it.deleted ?? false, fingerprint: it.fingerprint,
            sentAt,
            editedAt: it.edited_at ? new Date(it.edited_at) : null,
            deletedAt: it.deleted_at ? new Date(it.deleted_at) : null
          }
        });
        await tx.archivedMessageRevision.create({
          data: { tenantId: u.tenant_id, messageId: m.id, revision: 0, op: "create", operatorUserId: u.sub, bodyEnc: enc(it.body), occurredAt: it.sent_at ? new Date(it.sent_at) : m.capturedAt }
        });
        if (isEdited) {
          await tx.archivedMessageRevision.create({
            data: { tenantId: u.tenant_id, messageId: m.id, revision: 1, op: "edit", operatorUserId: u.sub, bodyEnc: enc(it.edited_body), occurredAt: it.edited_at ? new Date(it.edited_at) : m.capturedAt }
          });
        }
        return m;
      });
      void created_;
      created++;
      platforms.add(platform);
    }
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_MESSAGE_INGESTED",
      resourceType: "archived_message", resourceId: null,
      metadata: { success: true, processed_count: created, message_fingerprint_hash_count: existed, platform: [...platforms][0], no_chat_text_logged: true },
      ip: req.ip, userAgent: ua(req)
    });
    return reply.status(201).send({ ok: true, data: { accepted: created + existed, created, existed, rejected: [] } });
  });

  // ── 编辑/删除操作（增量更新 + 追加修订；同秒裂变副本合并为一条） ──
  app.post("/archive/operations", { preHandler: [requireAuth, requirePermission("ARCHIVE_INGEST")] }, async (req, reply) => {
    const parsed = operationSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const d = parsed.data;
    if (d.op === "edit" && d.edited_body == null) return bad(reply, req);
    const scopedFp = scopeWhatsAppFingerprint(d.fingerprint, d.env_id);
    const hit = await prisma.archivedMessage.findUnique({
      where: { tenantId_fingerprint: { tenantId: u.tenant_id, fingerprint: scopedFp } }
    });
    if (!hit) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    // 禁止跨客服误改：裸 wa:id 时代同群消息指纹碰撞，发送方误删会打到接收方已入库行
    if (hit.operatorUserId && hit.operatorUserId !== u.sub) {
      return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    }
    const when = d.at ? new Date(d.at) : new Date();

    const targetId = await prisma.$transaction(async (tx) => {
      // 拉取同软键副本并合并到主记录，避免「已编辑」与「已删除」各占一行
      const cluster = hit.sentAt
        ? await tx.archivedMessage.findMany({
            where: softSiblingWhere({
              tenantId: hit.tenantId,
              conversationRef: hit.conversationRef,
              direction: hit.direction,
              envId: hit.envId,
              platform: hit.platform,
              sentAt: hit.sentAt,
              type: hit.type
              // 不强制 peer：裂变副本可能一边缺对端字段
            })
          })
        : [hit];
      const primary = pickPrimaryMessage(cluster.length > 0 ? cluster : [hit]);
      const others = looksLikeFingerprintSplit(cluster)
        ? cluster.filter((x) => x.id !== primary.id)
        : [];
      // 合并 sibling 后仅依赖 SoftSibling 的公共字段；显式收窄类型，
      // 避免 Prisma 行类型与 absorbArchiveSiblings 返回类型不兼容。
      let m: SoftSibling = primary;
      if (others.length > 0) {
        m = await absorbArchiveSiblings(tx, primary, others);
      }

      const nextRev = await tx.archivedMessageRevision.count({ where: { messageId: m.id } });
      if (d.op === "edit") {
        await tx.archivedMessage.update({
          where: { id: m.id },
          data: { editedBodyEnc: enc(d.edited_body), edited: true, editCount: { increment: 1 }, editedAt: when }
        });
        await tx.archivedMessageRevision.create({
          data: {
            tenantId: u.tenant_id,
            messageId: m.id,
            revision: nextRev,
            op: "edit",
            operatorUserId: u.sub,
            bodyEnc: enc(d.edited_body),
            occurredAt: when
          }
        });
      } else {
        await tx.archivedMessage.update({ where: { id: m.id }, data: { deleted: true, deletedAt: when } });
        const snapshot = m.edited ? m.editedBodyEnc : m.bodyEnc;
        await tx.archivedMessageRevision.create({
          data: {
            tenantId: u.tenant_id,
            messageId: m.id,
            revision: nextRev,
            op: "delete",
            operatorUserId: u.sub,
            bodyEnc: snapshot,
            occurredAt: when
          }
        });
      }
      return m.id;
    });

    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_MESSAGE_OPERATION",
      resourceType: "archived_message", resourceId: targetId,
      metadata: { success: true, action: d.op, message_fingerprint_hash: hashForLookup(scopedFp), no_chat_text_logged: true },
      ip: req.ip, userAgent: ua(req)
    });
    return reply.send({ ok: true, data: { id: targetId, op: d.op } });
  });

  // ── 列表筛选项：客服下拉 + 环境下拉 ──
  app.get(
    "/archive/filter-options",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const [msgEnvs, groupEnvs, users] = await Promise.all([
        prisma.archivedMessage.groupBy({
          by: ["envId"],
          where: { tenantId: u.tenant_id, envId: { not: null }, ...WA_PLATFORM_WHERE }
        }),
        prisma.archivedGroup.groupBy({
          by: ["envId"],
          where: { tenantId: u.tenant_id, envId: { not: null }, ...WA_PLATFORM_WHERE }
        }),
        prisma.user.findMany({
          where: { tenantId: u.tenant_id },
          select: { id: true, username: true, status: true },
          orderBy: { username: "asc" }
        })
      ]);
      const envSet = new Set<string>();
      for (const r of msgEnvs) if (r.envId) envSet.add(r.envId);
      for (const r of groupEnvs) if (r.envId) envSet.add(r.envId);
      return reply.send({
        ok: true,
        data: {
          operators: users.map((x: { id: string; username: string; status: string }) => ({
            user_id: x.id,
            name: x.username,
            status: x.status
          })),
          env_ids: [...envSet].sort((a, b) => a.localeCompare(b))
        }
      });
    }
  );

  // ── 后台查看列表（明文，多筛选） ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/messages",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const q = req.query;
      const page = Math.max(Number(q.page) || 1, 1);
      const pageSize = Math.min(Math.max(Number(q.page_size) || 20, 1), 100);
      const where: Record<string, unknown> = { tenantId: u.tenant_id, ...WA_PLATFORM_WHERE };
      if (q.operator_user_id) where.operatorUserId = q.operator_user_id;
      if (q.chat_type) where.chatType = q.chat_type;
      if (q.direction) where.direction = q.direction;
      if (q.env_id) where.envId = q.env_id;
      if (q.conversation_id) where.conversationRef = hashForLookup(q.conversation_id);
      if (q.deleted === "true") where.deleted = true;
      if (q.deleted === "false") where.deleted = false;
      if (q.date_from || q.date_to) {
        where.capturedAt = {
          ...(q.date_from ? { gte: new Date(q.date_from) } : {}),
          ...(q.date_to ? { lte: new Date(q.date_to) } : {})
        };
      }
      const total = await prisma.archivedMessage.count({ where });
      // 多取一些再按软键折叠，避免「已编辑 / 已删除」裂变双行同页出现
      const fetchSize = Math.min(pageSize * 3, 300);
      const rowsRaw = await prisma.archivedMessage.findMany({
        where,
        orderBy: [{ sentAt: "desc" }, { capturedAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: fetchSize
      });
      const bySoft = new Map<string, typeof rowsRaw>();
      for (const m of rowsRaw) {
        const key = softKeyOf(m);
        const arr = bySoft.get(key) ?? [];
        arr.push(m);
        bySoft.set(key, arr);
      }
      const collapsed: typeof rowsRaw = [];
      const consumed = new Set<string>();
      for (const m of rowsRaw) {
        if (consumed.has(m.id)) continue;
        const key = softKeyOf(m);
        const cluster = bySoft.get(key) ?? [m];
        if (looksLikeFingerprintSplit(cluster)) {
          const primary = pickPrimaryMessage(cluster);
          const others = cluster.filter((x) => x.id !== primary.id);
          // 列表读时顺带合并入库，永久消掉裂变双行
          await prisma.$transaction(async (tx) => absorbArchiveSiblings(tx, primary, others));
          for (const x of cluster) consumed.add(x.id);
          const healedRow = await prisma.archivedMessage.findUnique({ where: { id: primary.id } });
          if (healedRow) collapsed.push(healedRow);
        } else {
          for (const row of cluster) {
            if (consumed.has(row.id)) continue;
            consumed.add(row.id);
            collapsed.push(row);
          }
        }
        if (collapsed.length >= pageSize) break;
      }
      const rows = collapsed.slice(0, pageSize);
      const names = await operatorNameMap(u.tenant_id, rows.map((m) => m.operatorUserId));
      const data = rows.map((m) => ({
        id: m.id,
        operator_user_id: m.operatorUserId,
        operator_name: m.operatorUserId ? names.get(m.operatorUserId) ?? null : null,
        env_id: m.envId, chat_type: m.chatType, direction: m.direction, type: m.type,
        self_account: dec(m.selfAccountEnc), self_name: dec(m.selfNameEnc),
        peer_account: dec(m.peerAccountEnc), peer_name: dec(m.peerNameEnc),
        group_name: dec(m.groupNameEnc),
        body: m.deleted ? "" : dec(m.edited ? m.editedBodyEnc : m.bodyEnc),
        pre_send_body: m.direction === "out" ? (dec(m.preSendBodyEnc) ?? dec(m.bodyEnc)) : null,
        edited: m.edited, edit_count: m.editCount, deleted: m.deleted,
        sent_at: m.sentAt ? m.sentAt.toISOString() : null, captured_at: m.capturedAt.toISOString()
      }));
      return reply.send({ ok: true, data, pagination: { page, page_size: pageSize, returned: data.length, filtered_total: total } });
    }
  );

  // ── 详情（明文） ──
  app.get<{ Params: { id: string } }>(
    "/archive/messages/:id",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const m = await prisma.archivedMessage.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...WA_PLATFORM_WHERE }
      });
      if (!m) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      await writeAudit(prisma, {
        tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_MESSAGE_VIEWED",
        resourceType: "archived_message", resourceId: m.id, metadata: { success: true }, ip: req.ip, userAgent: ua(req)
      });
      const names = await operatorNameMap(u.tenant_id, [m.operatorUserId]);
      const base = {
        id: m.id,
        operator_user_id: m.operatorUserId,
        operator_name: m.operatorUserId ? names.get(m.operatorUserId) ?? null : null,
        env_id: m.envId, chat_type: m.chatType, direction: m.direction, type: m.type,
        group_name: dec(m.groupNameEnc), edited: m.edited, edit_count: m.editCount, deleted: m.deleted,
        sent_at: m.sentAt ? m.sentAt.toISOString() : null, edited_at: m.editedAt ? m.editedAt.toISOString() : null,
        deleted_at: m.deletedAt ? m.deletedAt.toISOString() : null, captured_at: m.capturedAt.toISOString()
      };
      const detail = {
        ...base,
        self_account: dec(m.selfAccountEnc), self_name: dec(m.selfNameEnc), peer_account: dec(m.peerAccountEnc), peer_name: dec(m.peerNameEnc),
        body: dec(m.bodyEnc), pre_send_body: m.direction === "out" ? (dec(m.preSendBodyEnc) ?? dec(m.bodyEnc)) : null, edited_body: dec(m.editedBodyEnc)
      };
      return reply.send({ ok: true, data: detail });
    }
  );

  // ── 全量修订历史 ──
  app.get<{ Params: { id: string } }>(
    "/archive/messages/:id/revisions",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const u = req.user!;
      const m = await prisma.archivedMessage.findFirst({
        where: { id: req.params.id, tenantId: u.tenant_id, ...WA_PLATFORM_WHERE },
        select: { id: true }
      });
      if (!m) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const revs = await prisma.archivedMessageRevision.findMany({ where: { messageId: m.id }, orderBy: { revision: "asc" } });
      return reply.send({
        ok: true,
        data: revs.map((r) => ({
          revision: r.revision, op: r.op, operator_user_id: r.operatorUserId,
          content: dec(r.bodyEnc),
          occurred_at: r.occurredAt.toISOString(), captured_at: r.capturedAt.toISOString()
        }))
      });
    }
  );

  // ── 导出：按类型列出有归档数据的客服 ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/export/operators",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_EXPORT")] },
    async (req, reply) => {
      const u = req.user!;
      const chatType = req.query.chat_type;
      if (chatType !== "direct" && chatType !== "group") return bad(reply, req);
      const grouped = await prisma.archivedMessage.groupBy({
        by: ["operatorUserId", "conversationRef"],
        where: { tenantId: u.tenant_id, chatType, operatorUserId: { not: null }, ...WA_PLATFORM_WHERE },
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
      const names = await operatorNameMap(u.tenant_id, [...byOp.keys()]);
      const data = [...byOp.entries()]
        .map(([operator_user_id, v]) => ({
          operator_user_id,
          operator_name: names.get(operator_user_id) ?? null,
          message_count: v.message_count,
          conversation_count: v.conversation_count,
          last_captured_at: v.last ? v.last.toISOString() : null
        }))
        .sort((a, b) => (b.last_captured_at || "").localeCompare(a.last_captured_at || ""));
      return reply.send({ ok: true, data });
    }
  );

  // ── 导出：某客服下的会话/群列表 ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/export/conversations",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_EXPORT")] },
    async (req, reply) => {
      const u = req.user!;
      const chatType = req.query.chat_type;
      const operatorUserId = req.query.operator_user_id;
      if ((chatType !== "direct" && chatType !== "group") || !operatorUserId) return bad(reply, req);
      const grouped = await prisma.archivedMessage.groupBy({
        by: ["conversationRef"],
        where: { tenantId: u.tenant_id, chatType, operatorUserId, ...WA_PLATFORM_WHERE },
        _count: { _all: true },
        _max: { sentAt: true, capturedAt: true }
      });
      grouped.sort((a, b) => {
        const at = (b._max.sentAt || b._max.capturedAt)?.getTime() ?? 0;
        const bt = (a._max.sentAt || a._max.capturedAt)?.getTime() ?? 0;
        return at - bt;
      });
      const capped = grouped.slice(0, 300);
      const names = await operatorNameMap(u.tenant_id, [operatorUserId]);
      const operatorName = names.get(operatorUserId) ?? null;
      const csLabel = displayPersonLabel(operatorName, "客服");
      const data = await Promise.all(
        capped.map(async (g) => {
          const samples = await prisma.archivedMessage.findMany({
            where: {
              tenantId: u.tenant_id,
              chatType,
              operatorUserId,
              conversationRef: g.conversationRef,
              ...WA_PLATFORM_WHERE
            },
            orderBy: [{ sentAt: "desc" }, { capturedAt: "desc" }],
            take: 20
          });
          const sample = samples[0] ?? null;
          // 优先找带可读 peer_name 的样本（避免最新一条是出站、peer 为空时标题变成「对方」）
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
            if (!peerName && pn && !looksLikeWaId(pn) && (chatType !== "group" || pn !== (groupName || ""))) {
              peerName = pn;
            }
          }
          if (!peerName && sample) peerName = dec(sample.peerNameEnc);
          // 单聊标题：客服名称 + 对方名称（不用原始账号 id）
          const peerLabel = displayPersonLabel(peerName, "对方");
          const title =
            chatType === "group"
              ? `${displayPersonLabel(groupName, "群聊")}的聊天记录`
              : `${csLabel}和${peerLabel}的聊天记录`;
          const lastAt = g._max.sentAt || g._max.capturedAt;
          return {
            conversation_ref: g.conversationRef,
            chat_type: chatType,
            title,
            operator_user_id: operatorUserId,
            operator_name: operatorName,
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
      return reply.send({ ok: true, data });
    }
  );

  // ── 导出：拉取会话全文（微信式展示用） ──
  app.post(
    "/archive/export",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_EXPORT")] },
    async (req, reply) => {
      const parsed = z
        .object({
          chat_type: z.enum(CHAT_TYPES),
          operator_user_id: z.string().min(1).max(64),
          conversation_ref: z.string().min(1).max(128)
        })
        .safeParse(req.body);
      if (!parsed.success) return bad(reply, req);
      const u = req.user!;
      const { chat_type, operator_user_id, conversation_ref } = parsed.data;
      const rows = await prisma.archivedMessage.findMany({
        where: {
          tenantId: u.tenant_id,
          chatType: chat_type,
          operatorUserId: operator_user_id,
          conversationRef: conversation_ref,
          ...WA_PLATFORM_WHERE
        },
        orderBy: [{ sentAt: "asc" }, { capturedAt: "asc" }],
        take: 5000
      });
      if (rows.length === 0) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const sample = rows[rows.length - 1]!;
      let selfName = dec(sample.selfNameEnc);
      let peerName: string | null = null;
      let groupName = dec(sample.groupNameEnc);
      for (const row of rows) {
        selfName = selfName ?? dec(row.selfNameEnc);
        groupName = groupName ?? dec(row.groupNameEnc);
        const pn = dec(row.peerNameEnc);
        if (!peerName && pn && !looksLikeWaId(pn) && (chat_type !== "group" || pn !== (groupName || ""))) {
          peerName = pn;
        }
      }
      if (!peerName) peerName = dec(sample.peerNameEnc);
      const opNames = await operatorNameMap(u.tenant_id, [operator_user_id]);
      const operatorName = opNames.get(operator_user_id) ?? null;
      const csLabel = displayPersonLabel(operatorName, "客服");
      const peerLabel = displayPersonLabel(peerName, "对方");
      const groupLabel = displayPersonLabel(groupName, "群聊");
      const title =
        chat_type === "group"
          ? `${groupLabel}的聊天记录`
          : `${csLabel}和${peerLabel}的聊天记录`;
      const messages = rows.map((m) => {
        const direction = m.direction as "in" | "out";
        const pName = dec(m.peerNameEnc);
        const sName = dec(m.selfNameEnc);
        let sender_name: string;
        if (chat_type === "group") {
          // 群聊：发送者 = 该条消息的实际发言人名称（我方用 self_name，成员用 peer_name）
          if (direction === "out") {
            sender_name = displayPersonLabel(sName, "") || csLabel;
          } else {
            const candidate = displayPersonLabel(pName, "");
            sender_name = candidate && candidate !== groupLabel ? candidate : "群成员";
          }
        } else if (direction === "out") {
          // 单聊发送：客服名称
          sender_name = csLabel;
          if (sender_name === "客服") {
            const selfReadable = displayPersonLabel(sName, "");
            if (selfReadable) sender_name = selfReadable;
          }
        } else {
          sender_name = displayPersonLabel(pName, peerLabel);
        }
        if (looksLikeWaId(sender_name) || sender_name === groupLabel) {
          sender_name = direction === "out"
            ? (chat_type === "group" ? displayPersonLabel(sName, csLabel) : csLabel)
            : (chat_type === "group" ? "群成员" : "对方");
        }
        return {
          id: m.id,
          direction,
          type: m.type,
          sender_name,
          body: m.deleted ? "" : dec(m.edited ? m.editedBodyEnc : m.bodyEnc),
          deleted: m.deleted,
          edited: m.edited,
          edit_count: m.editCount,
          sent_at: m.sentAt ? m.sentAt.toISOString() : null,
          captured_at: m.capturedAt.toISOString(),
          revisions: [] as Array<{
            revision: number;
            op: string;
            operator_user_id: string | null;
            content: string | null;
            occurred_at: string;
          }>
        };
      });
      // 编辑/删除消息附带修订时间线，供导出展开查看
      const historyIds = rows.filter((m) => m.edited || m.deleted || m.editCount > 0).map((m) => m.id);
      if (historyIds.length > 0) {
        const revs = await prisma.archivedMessageRevision.findMany({
          where: { tenantId: u.tenant_id, messageId: { in: historyIds } },
          orderBy: [{ messageId: "asc" }, { revision: "asc" }]
        });
        const byMsg = new Map<string, typeof messages[number]["revisions"]>();
        for (const r of revs) {
          const list = byMsg.get(r.messageId) || [];
          list.push({
            revision: r.revision,
            op: r.op,
            operator_user_id: r.operatorUserId,
            content: dec(r.bodyEnc),
            occurred_at: r.occurredAt.toISOString()
          });
          byMsg.set(r.messageId, list);
        }
        for (const msg of messages) {
          msg.revisions = byMsg.get(msg.id) || [];
        }
      }
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "ARCHIVE_EXPORTED",
        resourceType: "archived_message",
        resourceId: conversation_ref.slice(0, 64),
        metadata: {
          success: true,
          message_count_involved: messages.length,
          conversation_fingerprint_hash: conversation_ref,
          no_chat_text_logged: true
        },
        ip: req.ip,
        userAgent: ua(req)
      });
      return reply.send({
        ok: true,
        data: {
          title,
          chat_type,
          operator_user_id,
          operator_name: operatorName,
          conversation_ref,
          self_name: selfName,
          peer_name: peerName,
          group_name: groupName,
          messages
        }
      });
    }
  );

  // ── 保留时长配置 ──
  app.get("/archive/retention", { preHandler: [requireAuth, requirePermission("SETTINGS_READ")] }, async (req, reply) => {
    const row = await prisma.systemSetting.findUnique({ where: { tenantId_key: { tenantId: req.user!.tenant_id, key: RETENTION_KEY } } });
    let days = DEFAULT_RETENTION;
    if (row) {
      try {
        days = decryptJson<{ days: number }>(row.valueEncrypted).days;
      } catch {
        /* default */
      }
    }
    return reply.send({ ok: true, data: { days } });
  });

  // ── 浏览：有归档数据的客服卡片（platform=whatsapp|telegram） ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/browse/operators",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const platform = parseExternalArchivePlatform(req.query.platform) ?? ARCHIVE_PLATFORM_WHATSAPP;
      const data = await listBrowseOperators({
        tenantId: req.user!.tenant_id,
        platformWhere: externalBrowsePlatformWhere(platform),
        platformLabel: platform
      });
      return reply.send({ ok: true, data });
    }
  );

  // ── 浏览：某客服下会话列表（单聊/群聊） ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/browse/conversations",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const chatType = req.query.chat_type;
      const operatorUserId = req.query.operator_user_id;
      if ((chatType !== "direct" && chatType !== "group") || !operatorUserId) return bad(reply, req);
      const platform = parseExternalArchivePlatform(req.query.platform) ?? ARCHIVE_PLATFORM_WHATSAPP;
      const data = await listBrowseConversations({
        tenantId: req.user!.tenant_id,
        platformWhere: externalBrowsePlatformWhere(platform),
        platformLabel: platform,
        operatorUserId,
        chatType,
        personFallback: "客服"
      });
      return reply.send({ ok: true, data });
    }
  );

  // ── 浏览：会话消息（向上滚动：before_sent_at + before_id） ──
  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/archive/browse/messages",
    { preHandler: [requireAuth, requirePermission("ARCHIVE_READ")] },
    async (req, reply) => {
      const operatorUserId = req.query.operator_user_id;
      const conversationRef = req.query.conversation_ref;
      if (!operatorUserId || !conversationRef) return bad(reply, req);
      const platform = parseExternalArchivePlatform(req.query.platform) ?? ARCHIVE_PLATFORM_WHATSAPP;
      const mergedRefs = String(req.query.conversation_refs || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const data = await listBrowseConversationMessages({
        tenantId: req.user!.tenant_id,
        platformWhere: externalBrowsePlatformWhere(platform),
        operatorUserId,
        conversationRef,
        conversationRefs: mergedRefs,
        limit: Number(req.query.limit) || 40,
        beforeSentAt: req.query.before_sent_at,
        beforeId: req.query.before_id
      });
      return reply.send({ ok: true, data });
    }
  );

  app.put("/archive/retention", { preHandler: [requireAuth, requirePermission("ARCHIVE_RETENTION_WRITE")] }, async (req, reply) => {
    const parsed = retentionSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    if (parsed.data.days === 0 && !parsed.data.reason_code) return bad(reply, req); // 0=永久需二次确认
    await prisma.systemSetting.upsert({
      where: { tenantId_key: { tenantId: u.tenant_id, key: RETENTION_KEY } },
      create: { tenantId: u.tenant_id, key: RETENTION_KEY, valueEncrypted: encryptJson({ days: parsed.data.days }), updatedBy: u.sub },
      update: { valueEncrypted: encryptJson({ days: parsed.data.days }), updatedBy: u.sub }
    });
    await writeAudit(prisma, {
      tenantId: u.tenant_id, userId: u.sub, role: u.role, actionType: "ARCHIVE_RETENTION_UPDATED",
      resourceType: "setting", resourceId: RETENTION_KEY, reasonCode: parsed.data.reason_code ?? null,
      metadata: { success: true, settings_keys: [RETENTION_KEY], reason_code: parsed.data.reason_code }, ip: req.ip, userAgent: ua(req)
    });
    return reply.send({ ok: true, data: { days: parsed.data.days } });
  });
}
