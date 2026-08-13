import type { FastifyInstance } from "fastify";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { buildImObjectKey, detectFileType, getObjectStream, uploadObject } from "../media/minio.js";

/*
 * 内部 IM 附件：上传到 MinIO，下载走鉴权代理（会话成员可读）。
 * 大小：图片 10MB / 视频 200MB / 其他文件 50MB。
 */

const SIZE_LIMIT_BYTES: Record<"image" | "video" | "file", number> = {
  image: 10 * 1024 * 1024,
  video: 200 * 1024 * 1024,
  file: 50 * 1024 * 1024
};

function imKindOf(mimeType: string): "image" | "video" | "file" {
  const t = detectFileType(mimeType);
  if (t === "image") return "image";
  if (t === "video") return "video";
  return "file";
}

export async function imAttachmentRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();
  const guard = { preHandler: [requireAuth, requirePermission("IM_ACCESS")] };

  // POST /im/attachments — multipart 上传，返回 storage_key 供发消息引用
  app.post("/im/attachments", guard, async (req, reply) => {
    const u = req.user!;
    const file = await req.file();
    if (!file) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });

    const filename = (file.filename || "file").slice(0, 255);
    const mimeType = (file.mimetype || "application/octet-stream").slice(0, 128);
    const kind = imKindOf(mimeType);
    const limit = SIZE_LIMIT_BYTES[kind];

    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of file.file) {
      total += chunk.length;
      if (total > limit) {
        return reply.status(413).send({
          ok: false,
          error: "file_too_large",
          reason_code: "IM_ATTACHMENT_TOO_LARGE",
          reqId: req.id
        });
      }
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    const storageKey = buildImObjectKey(u.tenant_id, kind, filename);
    await uploadObject(storageKey, buffer, mimeType);

    return reply.status(201).send({
      ok: true,
      data: {
        storage_key: storageKey,
        kind,
        mime_type: mimeType,
        size_bytes: buffer.length,
        file_name: filename
      }
    });
  });

  // GET /im/messages/:id/content — 会话成员拉取附件二进制（图片/视频预览或文件下载）
  app.get<{ Params: { id: string } }>("/im/messages/:id/content", guard, async (req, reply) => {
    const u = req.user!;
    const msg = await prisma.imMessage.findFirst({
      where: { id: req.params.id, tenantId: u.tenant_id }
    });
    if (!msg || !msg.storageKey || msg.deleted) {
      return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    }
    const mem = await prisma.imMembership.findUnique({
      where: { conversationId_userId: { conversationId: msg.conversationId, userId: u.sub } }
    });
    if (!mem || mem.leftAt) {
      return reply.status(403).send({ ok: false, error: "forbidden", reqId: req.id });
    }

    try {
      const stream = await getObjectStream(msg.storageKey);
      const filename = msg.fileName || "attachment";
      const disposition =
        msg.type === "image" || msg.type === "video"
          ? `inline; filename*=UTF-8''${encodeURIComponent(filename)}`
          : `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`;
      return reply
        .header("content-type", msg.mimeType || "application/octet-stream")
        .header("content-disposition", disposition)
        .header("cache-control", "private, max-age=3600")
        .send(stream);
    } catch {
      return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    }
  });
}
