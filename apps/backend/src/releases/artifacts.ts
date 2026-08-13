import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import * as path from "node:path";
import { Transform } from "node:stream";
import { getPrisma } from "../common/db.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { buildReleaseObjectKey, deleteObject, publicUrl, uploadObject } from "../media/minio.js";
import {
  type ReleasePlatform,
  RELEASE_PLATFORM_EXTENSIONS,
  isValidReleasePlatform,
  normalizeReleasePlatform
} from "./platforms.js";

const MAX_INSTALLER_BYTES = 512 * 1024 * 1024;

interface ArtifactRow {
  id: string;
  platform: string;
  filename: string;
  bucketKey: string;
  downloadUrl: string;
  sha256: string;
  fileSize: number;
  mimeType: string;
  uploadedBy: string;
  createdAt: Date;
}

function toDto(r: ArtifactRow, inUse = false): Record<string, unknown> {
  return {
    id: r.id,
    platform: normalizeReleasePlatform(r.platform) ?? r.platform,
    filename: r.filename,
    bucket_key: r.bucketKey,
    download_url: r.downloadUrl,
    sha256: r.sha256,
    file_size: r.fileSize,
    mime_type: r.mimeType,
    uploaded_by: r.uploadedBy,
    created_at: r.createdAt.toISOString(),
    in_use: inUse
  };
}

function fieldValue(
  fields: Record<string, { value?: string } | Array<{ value?: string }> | undefined> | undefined,
  key: string
): string {
  const raw = fields?.[key];
  if (!raw) return "";
  const part = Array.isArray(raw) ? raw[0] : raw;
  return typeof part?.value === "string" ? part.value.trim() : "";
}

function extensionAllowed(platform: ReleasePlatform, filename: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  return RELEASE_PLATFORM_EXTENSIONS[platform].includes(ext);
}

const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";

export async function releaseArtifactRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.get<{ Querystring: { platform?: string } }>(
    "/release-artifacts",
    { preHandler: [requireAuth, requirePermission("RELEASE_READ")] },
    async (req, reply) => {
      const where: Record<string, unknown> = { tenantId: null };
      if (req.query.platform) {
        if (!isValidReleasePlatform(req.query.platform)) {
          return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
        }
        where.platform = req.query.platform;
      }
      const rows = await prisma.releaseArtifact.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 100
      });
      const ids = rows.map((r) => r.id);
      const linked = ids.length
        ? await prisma.appRelease.findMany({
            where: { artifactId: { in: ids } },
            select: { artifactId: true }
          })
        : [];
      const inUseIds = new Set(
        linked.map((r) => r.artifactId).filter((id): id is string => Boolean(id))
      );
      return reply.send({
        ok: true,
        data: (rows as ArtifactRow[]).map((r) => toDto(r, inUseIds.has(r.id)))
      });
    }
  );

  app.post(
    "/release-artifacts/upload",
    { preHandler: [requireAuth, requirePermission("RELEASE_PUBLISH")] },
    async (req, reply) => {
      const u = req.user!;
      const data = await req.file();
      if (!data) {
        return reply.status(400).send({ ok: false, error: "no_file", reqId: req.id });
      }

      const fields = data.fields as Record<string, { value?: string } | Array<{ value?: string }> | undefined> | undefined;
      const platformRaw = fieldValue(fields, "platform");
      if (!isValidReleasePlatform(platformRaw)) {
        return reply.status(400).send({
          ok: false,
          error: "invalid_platform",
          message: "请选择有效目标平台：mac_arm64 / mac_x64 / win_x64",
          reqId: req.id
        });
      }
      const platform = platformRaw;

      const filename = data.filename || "installer.bin";
      if (!extensionAllowed(platform, filename)) {
        return reply.status(400).send({
          ok: false,
          error: "invalid_extension",
          message: `平台 ${platform} 仅支持 ${RELEASE_PLATFORM_EXTENSIONS[platform].join(", ")}`,
          reqId: req.id
        });
      }

      const hash = createHash("sha256");
      let fileSize = 0;
      const sizeLimit = MAX_INSTALLER_BYTES;
      let sizeExceeded = false;
      const source = data.file as NodeJS.ReadableStream;
      const tee = new Transform({
        transform(chunk, _enc, callback) {
          const buf = chunk as Buffer;
          fileSize += buf.length;
          if (fileSize > sizeLimit) {
            sizeExceeded = true;
            callback(new Error("file_too_large"));
            return;
          }
          hash.update(buf);
          callback(null, buf);
        }
      });

      const uploadPromise = (async () => {
        const bucketKey = buildReleaseObjectKey(platform, filename);
        const mimeType = data.mimetype || "application/octet-stream";
        await uploadObject(bucketKey, source.pipe(tee), mimeType);
        return { bucketKey, mimeType };
      })();

      let bucketKey: string;
      let mimeType: string;
      try {
        ({ bucketKey, mimeType } = await uploadPromise);
      } catch (err) {
        if (sizeExceeded || (err instanceof Error && err.message === "file_too_large")) {
          return reply.status(413).send({
            ok: false,
            error: "file_too_large",
            message: "安装包不能超过 512MB",
            reqId: req.id
          });
        }
        throw err;
      }

      const sha256 = hash.digest("hex");
      const downloadUrl = publicUrl(bucketKey);

      const created = await prisma.releaseArtifact.create({
        data: {
          tenantId: null,
          platform,
          filename,
          bucketKey,
          downloadUrl,
          sha256,
          fileSize,
          mimeType,
          uploadedBy: u.sub
        }
      });

      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "RELEASE_ARTIFACT_UPLOADED",
        resourceType: "release_artifact",
        resourceId: created.id,
        metadata: { success: true, platform, filename, file_size: fileSize },
        ip: req.ip,
        userAgent: ua(req)
      });

      return reply.status(201).send({ ok: true, data: toDto(created as ArtifactRow, false) });
    }
  );

  // 删除安装包：仅未被任何版本关联时可删；同时删除 MinIO 对象
  app.delete<{ Params: { id: string } }>(
    "/release-artifacts/:id",
    { preHandler: [requireAuth, requirePermission("RELEASE_PUBLISH")] },
    async (req, reply) => {
      const u = req.user!;
      const artifact = await prisma.releaseArtifact.findUnique({ where: { id: req.params.id } });
      if (!artifact) {
        return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      }
      const linked = await prisma.appRelease.count({ where: { artifactId: artifact.id } });
      if (linked > 0) {
        return reply.status(400).send({
          ok: false,
          error: "artifact_in_use",
          message: "该安装包已被版本关联，无法删除",
          reqId: req.id
        });
      }

      try {
        await deleteObject(artifact.bucketKey);
      } catch {
        // MinIO 删除失败不阻断 DB 清理（对象可能已不存在）
        req.log.warn({ bucketKey: artifact.bucketKey }, "release_artifact_minio_delete_failed");
      }

      await prisma.releaseArtifact.delete({ where: { id: artifact.id } });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "RELEASE_ARTIFACT_DELETED",
        resourceType: "release_artifact",
        resourceId: artifact.id,
        metadata: { success: true, platform: artifact.platform, filename: artifact.filename },
        ip: req.ip,
        userAgent: ua(req)
      });
      return reply.send({ ok: true, data: { id: artifact.id } });
    }
  );
}
