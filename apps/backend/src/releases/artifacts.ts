import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import * as path from "node:path";
import { getPrisma } from "../db.js";
import { writeAudit } from "../audit/write.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { buildReleaseObjectKey, publicUrl, uploadObject } from "../media/minio.js";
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

function toDto(r: ArtifactRow): Record<string, unknown> {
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
    created_at: r.createdAt.toISOString()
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
      return reply.send({ ok: true, data: (rows as ArtifactRow[]).map(toDto) });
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

      const chunks: Buffer[] = [];
      const hash = createHash("sha256");
      for await (const chunk of data.file) {
        const buf = chunk as Buffer;
        chunks.push(buf);
        hash.update(buf);
      }
      const buffer = Buffer.concat(chunks);
      if (buffer.length === 0) {
        return reply.status(400).send({ ok: false, error: "empty_file", reqId: req.id });
      }
      if (buffer.length > MAX_INSTALLER_BYTES) {
        return reply.status(413).send({
          ok: false,
          error: "file_too_large",
          message: "安装包不能超过 512MB",
          reqId: req.id
        });
      }

      const sha256 = hash.digest("hex");
      const mimeType = data.mimetype || "application/octet-stream";
      const bucketKey = buildReleaseObjectKey(platform, filename);
      await uploadObject(bucketKey, buffer, mimeType);
      const downloadUrl = publicUrl(bucketKey);

      const created = await prisma.releaseArtifact.create({
        data: {
          tenantId: null,
          platform,
          filename,
          bucketKey,
          downloadUrl,
          sha256,
          fileSize: buffer.length,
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
        metadata: { success: true, platform, filename, file_size: buffer.length },
        ip: req.ip,
        userAgent: ua(req)
      });

      return reply.status(201).send({ ok: true, data: toDto(created as ArtifactRow) });
    }
  );
}
