import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPrisma } from "../db.js";
import { requireAuth } from "../auth/middleware.js";
import { requirePermission } from "../rbac/middleware.js";
import { writeAudit } from "../audit/write.js";

const PLATFORMS = ["mac", "win"] as const;

const publishSchema = z
  .object({
    platform: z.enum(PLATFORMS),
    version: z.string().min(1).max(32),
    download_url: z.string().url().max(2048),
    sha256: z.string().min(32).max(128),
    file_size: z.number().int().positive().optional(),
    mandatory: z.boolean().default(false),
    min_supported_version: z.string().min(1).max(32).optional(),
    release_notes: z.string().max(8192).optional(),
    channel: z.string().min(1).max(32).default("stable")
  })
  .strict();

const listQuerySchema = z
  .object({
    platform: z.enum(PLATFORMS).optional(),
    channel: z.string().min(1).max(32).optional()
  })
  .strict();

const updateCheckSchema = z
  .object({
    platform: z.enum(PLATFORMS),
    current_version: z.string().min(1).max(32),
    channel: z.string().min(1).max(32).default("stable")
  })
  .strict();

const bad = (reply: FastifyReply, req: FastifyRequest) =>
  reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });

function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}

function releaseDto(row: {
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
  publishedBy: string | null;
  publishedAt: Date;
}) {
  return {
    id: row.id,
    platform: row.platform,
    version: row.version,
    channel: row.channel,
    download_url: row.downloadUrl,
    file_size: row.fileSize,
    sha256: row.sha256,
    mandatory: row.mandatory,
    min_supported_version: row.minSupportedVer,
    release_notes: row.releaseNotes,
    status: row.status,
    published_by: row.publishedBy,
    published_at: row.publishedAt.toISOString()
  };
}

export async function releaseRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.get("/releases", { preHandler: [requireAuth, requirePermission("RELEASE_READ")] }, async (req, reply) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) return bad(reply, req);
    const { platform, channel } = parsed.data;
    const rows = await prisma.appRelease.findMany({
      where: {
        tenantId: null,
        ...(platform ? { platform } : {}),
        ...(channel ? { channel } : {})
      },
      orderBy: { publishedAt: "desc" },
      take: 100
    });
    return reply.send({ ok: true, data: rows.map(releaseDto) });
  });

  app.post("/releases", { preHandler: [requireAuth, requirePermission("RELEASE_PUBLISH")] }, async (req, reply) => {
    const parsed = publishSchema.safeParse(req.body);
    if (!parsed.success) return bad(reply, req);
    const u = req.user!;
    const body = parsed.data;
    const row = await prisma.appRelease.create({
      data: {
        tenantId: null,
        platform: body.platform,
        version: body.version,
        channel: body.channel,
        downloadUrl: body.download_url,
        fileSize: body.file_size ?? null,
        sha256: body.sha256,
        mandatory: body.mandatory,
        minSupportedVer: body.min_supported_version ?? null,
        releaseNotes: body.release_notes ?? null,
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
      resourceId: row.id,
      reasonCode: "RELEASE_PUBLISHED",
      metadata: {
        success: true,
        reason_code: "RELEASE_PUBLISHED",
        platform: row.platform,
        version: row.version,
        channel: row.channel
      }
    });
    return reply.status(201).send({ ok: true, data: releaseDto(row) });
  });

  app.post(
    "/releases/:id/rollback",
    { preHandler: [requireAuth, requirePermission("RELEASE_PUBLISH")] },
    async (req, reply) => {
      const u = req.user!;
      const id = (req.params as { id?: string }).id;
      if (!id) return bad(reply, req);
      const existing = await prisma.appRelease.findUnique({ where: { id } });
      if (!existing || existing.tenantId !== null) {
        return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
      }
      const row = await prisma.appRelease.update({
        where: { id },
        data: { status: "rolled_back" }
      });
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "RELEASE_ROLLED_BACK",
        resourceType: "app_release",
        resourceId: row.id,
        reasonCode: "RELEASE_ROLLED_BACK",
        metadata: {
          success: true,
          reason_code: "RELEASE_ROLLED_BACK",
          platform: row.platform,
          version: row.version,
          channel: row.channel
        }
      });
      return reply.send({ ok: true, data: releaseDto(row) });
    }
  );

  app.get("/updates/check", async (req, reply) => {
    const parsed = updateCheckSchema.safeParse(req.query);
    if (!parsed.success) return bad(reply, req);
    const { platform, current_version, channel } = parsed.data;
    const latest = await prisma.appRelease.findFirst({
      where: { tenantId: null, platform, channel, status: "published" },
      orderBy: { publishedAt: "desc" }
    });
    if (!latest) {
      return reply.send({
        ok: true,
        data: {
          latest_version: current_version,
          must_update: false,
          download_url: "",
          sha256: "",
          file_size: null,
          release_notes: null
        }
      });
    }
    const belowMin =
      latest.minSupportedVer != null && compareSemver(current_version, latest.minSupportedVer) < 0;
    const belowLatestMandatory =
      latest.mandatory && compareSemver(current_version, latest.version) < 0;
    return reply.send({
      ok: true,
      data: {
        latest_version: latest.version,
        must_update: belowMin || belowLatestMandatory,
        download_url: latest.downloadUrl,
        sha256: latest.sha256,
        file_size: latest.fileSize,
        release_notes: latest.releaseNotes
      }
    });
  });
}
