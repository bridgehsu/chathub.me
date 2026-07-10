import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma } from "../db.js";
import { writeAudit } from "../audit/write.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";

/*
 * MVP11/18 版本发布 · 强制更新。
 * 发布/回滚：Admin（RELEASE_PUBLISH）；列表：Admin/Manager（RELEASE_READ）。
 * /updates/check：免鉴权只读，按 platform+current_version 查全局最新版，返回强制更新判定，不含敏感字段。
 * 发布均为全局（tenantId=null），以便未登录客户端可查。
 */

const PLATFORMS = ["mac", "win"] as const;
const SEMVER = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[a-f0-9]{64}$/i;

const publishSchema = z
  .object({
    platform: z.enum(PLATFORMS),
    version: z.string().regex(SEMVER),
    channel: z.string().min(1).max(32).default("stable"),
    download_url: z.string().min(1).max(2048),
    sha256: z.string().regex(SHA256),
    file_size: z.number().int().positive().optional(),
    mandatory: z.boolean().default(false),
    min_supported_version: z.string().regex(SEMVER).optional(),
    release_notes: z.string().max(4096).optional()
  })
  .strict();

const bad = (reply: FastifyReply, req: FastifyRequest) =>
  reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
const ua = (req: FastifyRequest) => (req.headers["user-agent"] as string | undefined) ?? "";

function parseVer(v: string): [number, number, number] {
  const p = v.split(".").map((n) => parseInt(n, 10));
  return [p[0] || 0, p[1] || 0, p[2] || 0];
}
/** semver 比较：a<b→-1, a=b→0, a>b→1。 */
function cmpVer(a: string, b: string): number {
  const A = parseVer(a);
  const B = parseVer(b);
  for (let i = 0; i < 3; i++) if (A[i] !== B[i]) return A[i] < B[i] ? -1 : 1;
  return 0;
}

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
    published_at: r.publishedAt.toISOString()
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
      const created = await prisma.appRelease.create({
        data: {
          tenantId: null,
          platform: d.platform,
          version: d.version,
          channel: d.channel,
          downloadUrl: d.download_url,
          fileSize: d.file_size ?? null,
          sha256: d.sha256,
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
      return reply.send({ ok: true, data: toDto(updated as ReleaseRow) });
    }
  );

  // ── 客户端检查更新（免鉴权只读）──
  app.get<{ Querystring: { platform?: string; current_version?: string; channel?: string } }>(
    "/updates/check",
    async (req, reply) => {
      const platform = req.query.platform;
      const current = req.query.current_version;
      const channel = req.query.channel ?? "stable";
      if (
        !platform ||
        !PLATFORMS.includes(platform as (typeof PLATFORMS)[number]) ||
        !current ||
        !SEMVER.test(current)
      ) {
        return bad(reply, req);
      }
      const published = await prisma.appRelease.findMany({
        where: { tenantId: null, platform, channel, status: "published" }
      });
      if (published.length === 0) {
        return reply.send({ ok: true, data: { update_available: false, must_update: false } });
      }
      const latest = published.reduce((a, b) => (cmpVer(a.version, b.version) >= 0 ? a : b));
      const updateAvailable = cmpVer(current, latest.version) < 0;
      const belowMin = latest.minSupportedVer ? cmpVer(current, latest.minSupportedVer) < 0 : false;
      const mustUpdate = belowMin || (latest.mandatory && updateAvailable);
      return reply.send({
        ok: true,
        data: {
          update_available: updateAvailable,
          must_update: mustUpdate,
          latest_version: latest.version,
          download_url: latest.downloadUrl,
          sha256: latest.sha256,
          file_size: latest.fileSize,
          release_notes: latest.releaseNotes
        }
      });
    }
  );
}
