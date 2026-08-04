import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../db.js";
import { requireAuth } from "../auth/middleware.js";
import { writeAudit } from "../audit/write.js";
import { createHash } from "node:crypto";
import { decryptJson, encryptJson } from "../crypto/encryption.js";
import { buildObjectKey, getObjectStream, uploadObject } from "../media/minio.js";
import {
  bootstrapSessionEnv,
  createEnvironment,
  createGroup,
  deleteEnvironment,
  deleteGroup,
  fingerprintAuditMetadata,
  patchEnvironment,
  renameGroup
} from "./service.js";

const nameSchema = z.string().trim().min(1).max(64);
const idSchema = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_.:-]+$/);
const cpuSettingSchema = z.union([z.literal("system_default"), z.literal(2), z.literal(4), z.literal(8), z.literal(12)]);
const memorySettingSchema = z.union([z.literal("system_default"), z.literal(4), z.literal(8), z.literal(16), z.literal(32)]);
const fingerprintSnapshotSchema = z.object({
  instance_id: z.string().min(8).max(128), generated_at: z.string().datetime(), status: z.enum(["pending", "prepared", "verified", "mismatch", "failed"]),
  captured_at: z.string().datetime().optional(), error: z.string().max(128).optional(), user_agent: z.string().max(512).optional(),
  platform: z.string().max(128).optional(), language: z.string().max(32).optional(), languages: z.array(z.string().max(32)).max(8).optional(), timezone: z.string().max(128).optional(),
  hardware_concurrency: z.number().int().positive().nullable().optional(), device_memory: z.number().positive().nullable().optional(),
  webgl_vendor: z.string().max(256).nullable().optional(), webgl_renderer: z.string().max(512).nullable().optional(),
  webgpu: z.enum(["present", "absent", "unknown"]).optional(), do_not_track: z.string().max(16).nullable().optional(), speech_voices_count: z.number().int().nonnegative().nullable().optional(),
  battery: z.object({ charging: z.boolean().nullable(), level: z.number().min(0).max(1).nullable() }).strict().nullable().optional(),
  client_rect_sample: z.object({ width: z.number().nonnegative(), height: z.number().nonnegative() }).strict().nullable().optional(),
  screen: z.object({ width: z.number().int().nonnegative(), height: z.number().int().nonnegative(), color_depth: z.number().int().nonnegative(), device_pixel_ratio: z.number().positive() }).strict().optional()
}).strict();
const fingerprintSchema = z
  .object({
    enabled: z.boolean(),
    browser: z.string().max(64),
    os: z.string().max(32),
    user_agent: z.string().max(512),
    cpu_cores: cpuSettingSchema,
    memory: memorySettingSchema,
    webgl_metadata: z.enum(["system_default", "software_renderer"]),
    webgl_vendor: z.string().max(256),
    webgl_renderer: z.string().max(512),
    webgpu: z.enum(["system_default", "disabled"]),
    webgl_image: z.literal("system_default"),
    speech_voices: z.enum(["system_default", "restrict"]),
    bluetooth: z.enum(["system_default", "deny"]),
    battery: z.enum(["system_default", "restrict"]),
    do_not_track: z.enum(["enabled", "disabled"]),
    client_rects: z.literal("system_default"),
    webrtc: z.enum(["system_default", "restrict_local_addresses", "disabled"]),
    port_scan_protection: z.enum(["system_default", "restrict_local_probing"]),
    allowed_port_range: z.literal("blocked_all")
    ,snapshot: fingerprintSnapshotSchema
  })
  .strict();

const proxySchema = z
  .object({
    enabled: z.boolean(),
    type: z.enum(["http", "https", "socks5"]),
    host: z.string().max(253),
    port: z.string().max(5),
    username: z.string().max(128),
    password: z.string().max(128)
  })
  .strict();

const protocolSchema = z
  .object({
    enabled: z.boolean(),
    protocol_code: z.string().regex(/^[a-fA-F0-9]{32}$/).optional(),
    source_env_id: z.string().max(128).optional()
  })
  .strict();

const createGroupBody = z.object({ name: nameSchema }).strict();
const patchGroupBody = z.object({ name: nameSchema }).strict();
const createEnvBody = z
  .object({
    id: idSchema.optional(),
    name: nameSchema,
    group_id: z.string().trim().min(1).max(128).optional(),
    platform: z.enum(["whatsapp", "telegram"]).optional(),
    fingerprint: fingerprintSchema.optional(),
    proxy: proxySchema.optional(),
    protocol: protocolSchema.optional()
  })
  .strict();
const patchEnvBody = z
  .object({
    name: nameSchema.optional(),
    group_id: z.string().trim().min(1).max(128).optional(),
    fingerprint: fingerprintSchema.optional(),
    proxy: proxySchema.optional(),
    protocol: protocolSchema.optional()
  })
  .strict()
  .refine(
    (v) =>
      v.name !== undefined ||
      v.group_id !== undefined ||
      v.fingerprint !== undefined ||
      v.proxy !== undefined ||
      v.protocol !== undefined,
    { message: "name_or_group_id_required" }
  );

const loginStateBody = z.object({
  cookies: z.array(z.record(z.unknown())).max(256)
}).strict();
const protocolCodeParam = z.string().regex(/^[a-fA-F0-9]{32}$/);

function codeHash(code: string): string {
  return createHash("sha256").update(code.toLowerCase()).digest("hex");
}

async function protocolSourceForUser(prisma: ReturnType<typeof getPrisma>, tenantId: string, userId: string, code: string) {
  return prisma.accountEnv.findFirst({
    where: {
      tenantId,
      protocolCodeHash: codeHash(code),
      OR: [{ ownerUserId: userId }, { assignedUserId: userId }]
    }
  });
}

/** 桌面端会话环境分组 / 环境 CRUD（按当前用户隔离）。 */
export async function sessionEnvRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.get("/session-env/bootstrap", { preHandler: [requireAuth] }, async (req, reply) => {
    const u = req.user!;
    const data = await bootstrapSessionEnv(prisma, u.tenant_id, u.sub);
    return reply.send({ ok: true, data });
  });

  // WhatsApp Web 登录态快照仅经此接口读写；存入 account_env metadata 的 AES-GCM 密文，
  // 不会出现在 bootstrap DTO 或日志中。
  app.get("/session-env/login-state/:protocolCode", { preHandler: [requireAuth] }, async (req, reply) => {
    const code = protocolCodeParam.safeParse((req.params as { protocolCode?: string }).protocolCode);
    if (!code.success) return reply.status(400).send({ ok: false, error: "invalid_protocol_code", reqId: req.id });
    const u = req.user!;
    const source = await protocolSourceForUser(prisma, u.tenant_id, u.sub, code.data);
    if (!source?.metadataEncrypted) return reply.status(404).send({ ok: false, error: "login_state_not_found", reqId: req.id });
    try {
      const meta = decryptJson<{ wa_login_state?: { cookies?: unknown[] } }>(source.metadataEncrypted);
      const cookies = meta.wa_login_state?.cookies;
      if (!Array.isArray(cookies) || cookies.length === 0) return reply.status(404).send({ ok: false, error: "login_state_not_found", reqId: req.id });
      return reply.send({ ok: true, data: { cookies } });
    } catch {
      return reply.status(404).send({ ok: false, error: "login_state_not_found", reqId: req.id });
    }
  });

  app.put("/session-env/login-state/:protocolCode", { preHandler: [requireAuth] }, async (req, reply) => {
    const code = protocolCodeParam.safeParse((req.params as { protocolCode?: string }).protocolCode);
    const body = loginStateBody.safeParse(req.body);
    if (!code.success || !body.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const source = await protocolSourceForUser(prisma, u.tenant_id, u.sub, code.data);
    if (!source) return reply.status(404).send({ ok: false, error: "protocol_code_not_found", reqId: req.id });
    let meta: Record<string, unknown> = {};
    if (source.metadataEncrypted) {
      try { meta = decryptJson<Record<string, unknown>>(source.metadataEncrypted); } catch { /* replace corrupt snapshot safely */ }
    }
    await prisma.accountEnv.update({
      where: { id: source.id },
      data: { metadataEncrypted: encryptJson({ ...meta, wa_login_state: { cookies: body.data.cookies, updated_at: new Date().toISOString() } }) }
    });
    return reply.send({ ok: true, data: { saved: true } });
  });

  // 完整 Chromium partition 快照：仅实验开关启用，二进制存对象存储；数据库只保存加密 metadata 索引。
  app.post("/session-env/partition-snapshots/:protocolCode", { preHandler: [requireAuth] }, async (req, reply) => {
    if (process.env.HX_PARTITION_MIGRATION_EXPERIMENT !== "1") return reply.status(404).send({ ok: false, error: "experiment_disabled", reqId: req.id });
    const code = protocolCodeParam.safeParse((req.params as { protocolCode?: string }).protocolCode);
    const file = await req.file();
    if (!code.success || !file) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const source = await protocolSourceForUser(prisma, u.tenant_id, u.sub, code.data);
    if (!source) return reply.status(404).send({ ok: false, error: "protocol_code_not_found", reqId: req.id });
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of file.file) { size += chunk.length; if (size > 512 * 1024 * 1024) return reply.status(413).send({ ok: false, error: "snapshot_too_large", reqId: req.id }); chunks.push(chunk); }
    const bytes = Buffer.concat(chunks);
    const key = buildObjectKey(u.tenant_id, "partition-snapshots", `${source.id}.tgz`);
    await uploadObject(key, bytes, "application/gzip");
    let meta: Record<string, unknown> = {};
    if (source.metadataEncrypted) try { meta = decryptJson<Record<string, unknown>>(source.metadataEncrypted); } catch { /* replace corrupt index */ }
    const snapshot = { storage_key: key, size_bytes: size, sha256: createHash("sha256").update(bytes).digest("hex"), platform: "desktop", created_at: new Date().toISOString() };
    await prisma.accountEnv.update({ where: { id: source.id }, data: { metadataEncrypted: encryptJson({ ...meta, partition_snapshot: snapshot }) } });
    return reply.status(201).send({ ok: true, data: { size_bytes: size, created_at: snapshot.created_at } });
  });

  app.get("/session-env/partition-snapshots/:protocolCode", { preHandler: [requireAuth] }, async (req, reply) => {
    if (process.env.HX_PARTITION_MIGRATION_EXPERIMENT !== "1") return reply.status(404).send({ ok: false, error: "experiment_disabled", reqId: req.id });
    const code = protocolCodeParam.safeParse((req.params as { protocolCode?: string }).protocolCode);
    if (!code.success) return reply.status(400).send({ ok: false, error: "invalid_protocol_code", reqId: req.id });
    const u = req.user!; const source = await protocolSourceForUser(prisma, u.tenant_id, u.sub, code.data);
    if (!source?.metadataEncrypted) return reply.status(404).send({ ok: false, error: "snapshot_not_found", reqId: req.id });
    try {
      const meta = decryptJson<{ partition_snapshot?: { storage_key?: string; sha256?: string } }>(source.metadataEncrypted);
      const snapshot = meta.partition_snapshot;
      if (!snapshot?.storage_key) return reply.status(404).send({ ok: false, error: "snapshot_not_found", reqId: req.id });
      const stream = await getObjectStream(snapshot.storage_key);
      return reply.header("content-type", "application/gzip").header("x-hx-snapshot-sha256", snapshot.sha256 || "").send(stream);
    } catch { return reply.status(404).send({ ok: false, error: "snapshot_not_found", reqId: req.id }); }
  });

  app.post("/session-env/groups", { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = createGroupBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    }
    const u = req.user!;
    const group = await createGroup(prisma, u.tenant_id, u.sub, parsed.data.name);
    return reply.status(201).send({ ok: true, data: group });
  });

  app.patch("/session-env/groups/:id", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = z.string().min(1).max(128).safeParse((req.params as { id?: string }).id);
    const parsed = patchGroupBody.safeParse(req.body);
    if (!id.success || !parsed.success) {
      return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    }
    const u = req.user!;
    const group = await renameGroup(prisma, u.tenant_id, u.sub, id.data, parsed.data.name);
    if (!group) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    return reply.send({ ok: true, data: group });
  });

  app.delete("/session-env/groups/:id", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = z.string().min(1).max(128).safeParse((req.params as { id?: string }).id);
    if (!id.success) {
      return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    }
    const u = req.user!;
    const result = await deleteGroup(prisma, u.tenant_id, u.sub, id.data);
    if (result === "not_found") return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });
    if (result === "default_forbidden") {
      return reply.status(400).send({ ok: false, error: "default_group_forbidden", message: "默认分组不可删除", reqId: req.id });
    }
    return reply.send({ ok: true, data: { deleted: true } });
  });

  app.post("/session-env/environments", { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = createEnvBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    }
    const u = req.user!;
    const result = await createEnvironment(prisma, u.tenant_id, u.sub, parsed.data);
    if (!result.ok) {
      const status = result.error === "id_conflict" ? 409 : result.error === "protocol_source_forbidden" ? 403 : 404;
      return reply.status(status).send({ ok: false, error: result.error, reqId: req.id });
    }
    if (parsed.data.fingerprint) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "SESSION_ENV_FINGERPRINT_CREATED",
        reasonCode: "SESSION_ENV_FINGERPRINT_CREATED",
        resourceType: "account_env",
        resourceId: result.env.id,
        metadata: {
          ...fingerprintAuditMetadata(parsed.data.fingerprint),
          account_env_id: result.env.id
        },
        ip: req.ip,
        userAgent: String(req.headers["user-agent"] ?? "")
      });
    }
    return reply.status(201).send({ ok: true, data: result.env });
  });

  app.patch("/session-env/environments/:id", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = z.string().min(1).max(128).safeParse((req.params as { id?: string }).id);
    const parsed = patchEnvBody.safeParse(req.body);
    if (!id.success || !parsed.success) {
      return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    }
    const u = req.user!;
    const result = await patchEnvironment(prisma, u.tenant_id, u.sub, id.data, parsed.data);
    if (!result.ok) {
      const status = result.error === "not_found" ? 404 : 404;
      return reply.status(status).send({ ok: false, error: result.error, reqId: req.id });
    }
    if (parsed.data.fingerprint) {
      await writeAudit(prisma, {
        tenantId: u.tenant_id,
        userId: u.sub,
        role: u.role,
        actionType: "SESSION_ENV_FINGERPRINT_UPDATED",
        reasonCode: "SESSION_ENV_FINGERPRINT_UPDATED",
        resourceType: "account_env",
        resourceId: result.env.id,
        metadata: {
          ...fingerprintAuditMetadata(parsed.data.fingerprint),
          account_env_id: result.env.id
        },
        ip: req.ip,
        userAgent: String(req.headers["user-agent"] ?? "")
      });
    }
    return reply.send({ ok: true, data: result.env });
  });

  app.delete("/session-env/environments/:id", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = z.string().min(1).max(128).safeParse((req.params as { id?: string }).id);
    if (!id.success) {
      return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    }
    const u = req.user!;
    await deleteEnvironment(prisma, u.tenant_id, u.sub, id.data);
    return reply.send({ ok: true, data: { deleted: true } });
  });

  // 网关/OpenResty 可能对 DELETE 返回 404/405；桌面端优先走 POST
  app.post("/session-env/environments/:id/delete", { preHandler: [requireAuth] }, async (req, reply) => {
    const id = z.string().min(1).max(128).safeParse((req.params as { id?: string }).id);
    if (!id.success) {
      return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    }
    const u = req.user!;
    await deleteEnvironment(prisma, u.tenant_id, u.sub, id.data);
    return reply.send({ ok: true, data: { deleted: true } });
  });
}
