import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { writeAudit } from "../common/audit.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { computeUpdateCheck, isValidSemver, normalizeReleasePlatform } from "./check.js";
import { notifyReleaseChanged } from "./hub.js";
import { RELEASE_PLATFORMS } from "./platforms.js";

/*
 * MVP11/18 版本发布 · 强制更新。
 * 发布/回滚：Admin（RELEASE_PUBLISH）；列表：Admin/Manager（RELEASE_READ）。
 * /updates/check：免鉴权只读，按 platform+current_version 查全局最新版，返回强制更新判定，不含敏感字段。
 * 发布均为全局（tenantId=null），以便未登录客户端可查。
 */

const SEMVER = /^\d+\.\d+\.\d+$/;

const publishSchema = z
  .object({
    platform: z.enum(RELEASE_PLATFORMS),
    version: z.string().regex(SEMVER),
    channel: z.string().min(1).max(32).default("stable"),
    artifact_id: z.string().min(1),
    mandatory: z.boolean().default(false),
    min_supported_version: z.string().regex(SEMVER).optional(),
    release_notes: z.string().max(4096).optional()
  })
  .strict();

const bad = (reply: FastifyReply, req: FastifyRequest) =>
  reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";

interface ReleaseRow {
  id: string;
  platform: string;
  version: string;
  channel: string;
  downloadUrl: string;
  fileSize: number | null;
  sha256: string;
  mandatory: boolean;
  minSupportedVer: string | null;
  releaseNotes: string | null;
  status: string;
  publishedAt: Date;
  artifactId?: string | null;
}
function toDto(r: ReleaseRow): Record<string, unknown> {
  return {
    id: r.id,
    platform: r.platform,
    version: r.version,
    channel: r.channel,
    download_url: r.downloadUrl,
    file_size: r.fileSize,
    sha256: r.sha256,
    mandatory: r.mandatory,
    min_supported_version: r.minSupportedVer,
    release_notes: r.releaseNotes,
    status: r.status,
    published_at: r.publishedAt.toISOString(),
    artifact_id: r.artifactId ?? null
  };
}

export async function releaseRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  // ── 列表（Admin/Manager）──
  app.get<{ Querystring: { platform?: string; channel?: string } }>(
    "/releases",
    { preHandler: [requireAuth, requirePermission("RELEASE_READ")] },
    async (req, reply) => {
      const where: Record<string, unknown> = { tenantId: null };
      if (req.query.platform) where.platform = req.query.platform;
      if (req.query.channel) where.channel = req.query.channel;
      const rows = await prisma.appRelease.findMany({ where, orderBy: { publishedAt: "desc" } });
      return reply.send({ ok: true, data: (rows as ReleaseRow[]).map(toDto) });
    }
  );

  // ── 发布（Admin）──
  app.post(
    "/releases",
    { preHandler: [requireAuth, requirePermission("RELEASE_PUBLISH")] },
    async (req, reply) => {
      const parsed = publishSchema.safeParse(req.body);
      if (!parsed.success) return bad(reply, req);
      const u = req.user!;
      const d = parsed.data;
      const dup = await prisma.appRelease.findUnique({
        where: {
          platform_channel_version: { platform: d.platform, channel: d.channel, version: d.version }
        }
      });
      if (dup) return reply.status(409).send({ ok: false, error: "conflict", reqId: req.id });

      const artifact = await prisma.releaseArtifact.findUnique({ where: { id: d.artifact_id } });
      if (!artifact) {
        return reply.status(400).send({ ok: false, error: "artifact_not_found", reqId: req.id });
      }
      if ((normalizeReleasePlatform(artifact.platform) ?? artifact.platform) !== d.platform) {
        return reply.status(400).send({ ok: false, error: "artifact_platform_mismatch", reqId: req.id });
      }

      const created = await prisma.appRelease.create({
        data: {
          tenantId: null,
          platform: d.platform,
          version: d.version,
          channel: d.channel,
          downloadUrl: artifact.downloadUrl,
          fileSize: artifact.fileSize,
          sha256: artifact.sha256,
          artifactId: artifact.id,
          mandatory: d.mandatory,
          minSupportedVer: d.min_supported_version ?? null,
          releaseNotes: d.release_notes ?? null,
          status: "published",
          publishedBy: u.sub
        }
      });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "RELEASE_PUBLISHED",
        resourceType: "app_release",
        resourceId: created.id,
        metadata: { success: true, platform: d.platform },
        ip: req.ip,
        userAgent: ua(req)
      });
      notifyReleaseChanged(d.platform, d.channel);
      return reply.status(201).send({ ok: true, data: toDto(created as ReleaseRow) });
    }
  );

  // ── 回滚（Admin）──
  app.post<{ Params: { id: string } }>(
    "/releases/:id/rollback",
    { preHandler: [requireAuth, requirePermission("RELEASE_PUBLISH")] },
    async (req, reply) => {
      const u = req.user!;
      const r = await prisma.appRelease.findUnique({ where: { id: req.params.id } });
      if (!r) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      const updated = await prisma.appRelease.update({
        where: { id: r.id },
        data: { status: "rolled_back" }
      });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "RELEASE_ROLLED_BACK",
        resourceType: "app_release",
        resourceId: r.id,
        metadata: { success: true, platform: r.platform },
        ip: req.ip,
        userAgent: ua(req)
      });
      notifyReleaseChanged(r.platform, r.channel);
      return reply.send({ ok: true, data: toDto(updated as ReleaseRow) });
    }
  );

  // ── 删除（Admin）：仅已回滚版本 ──
  app.delete<{ Params: { id: string } }>(
    "/releases/:id",
    { preHandler: [requireAuth, requirePermission("RELEASE_PUBLISH")] },
    async (req, reply) => {
      const u = req.user!;
      const r = await prisma.appRelease.findUnique({ where: { id: req.params.id } });
      if (!r) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      if (r.status !== "rolled_back") {
        return reply.status(400).send({
          ok: false,
          error: "not_rolled_back",
          message: "只能删除已回滚的版本",
          reqId: req.id
        });
      }
      await prisma.appRelease.delete({ where: { id: r.id } });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "RELEASE_DELETED",
        resourceType: "app_release",
        resourceId: r.id,
        metadata: { success: true, platform: r.platform, version: r.version },
        ip: req.ip,
        userAgent: ua(req)
      });
      notifyReleaseChanged(r.platform, r.channel);
      return reply.send({ ok: true, data: { id: r.id } });
    }
  );

  // ── 客户端检查更新（免鉴权只读）──
  app.get<{ Querystring: { platform?: string; current_version?: string; channel?: string } }>(
    "/updates/check",
    async (req, reply) => {
      const platform = req.query.platform ?? "";
      const current = req.query.current_version ?? "";
      const channel = req.query.channel ?? "stable";
      const normalized = normalizeReleasePlatform(platform);
      if (!normalized || !isValidSemver(current)) {
        return bad(reply, req);
      }
      const data = await computeUpdateCheck(prisma, normalized, current, channel);
      return reply.send({ ok: true, data });
    }
  );
}
