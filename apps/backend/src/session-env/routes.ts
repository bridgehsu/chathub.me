import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPrisma } from "../common/db.js";
import { requireAuth } from "../auth/middleware.js";
import { writeAudit } from "../common/audit.js";
import { createHash } from "node:crypto";
import { getObjectStream, publicUrl, uploadObject } from "../media/minio.js";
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
import {
  readRegistryLoginCookies,
  resolveRegistryForUser,
  saveRegistryLoginState
} from "./protocol-registry.js";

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

const protocolCodeSchema = z
  .string()
  .trim()
  // 桌面端默认关闭协议号登录时会带 protocol_code:""；空串按未传处理。
  .transform((value) => (value === "" ? undefined : value))
  .pipe(z.string().regex(/^[a-fA-F0-9]{32}$/).optional());

const protocolSchema = z
  .object({
    enabled: z.boolean(),
    protocol_code: protocolCodeSchema.optional(),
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
    protocol: protocolSchema.optional(),
    partition_random_key: z.string().regex(/^[a-fA-F0-9]{32}$/).nullable().optional()
  })
  .strict();
const patchEnvBody = z
  .object({
    name: nameSchema.optional(),
    group_id: z.string().trim().min(1).max(128).optional(),
    fingerprint: fingerprintSchema.optional(),
    proxy: proxySchema.optional(),
    protocol: protocolSchema.optional(),
    partition_random_key: z.string().regex(/^[a-fA-F0-9]{32}$/).nullable().optional()
  })
  .strict()
  .refine(
    (v) =>
      v.name !== undefined ||
      v.group_id !== undefined ||
      v.fingerprint !== undefined ||
      v.proxy !== undefined ||
      v.protocol !== undefined ||
      v.partition_random_key !== undefined,
    { message: "name_or_group_id_required" }
  );

const loginStateBody = z.object({
  cookies: z.array(z.record(z.unknown())).max(256)
}).strict();
const protocolCodeParam = z.string().regex(/^[a-fA-F0-9]{32}$/);
// 仅保存 Electron 分区名中的原始 32 位随机码，不保存 hx-whatsapp- 等前缀。
const partitionSnapshotKeyParam = z.string().trim().regex(/^[a-fA-F0-9]{32}$/);
const partitionSnapshotPlatformParam = z.enum(["wa", "tg"]);

function partitionSnapshotObjectKey(tenantId: string, partitionKey: string): string {
  const keyHash = createHash("sha256").update(partitionKey).digest("hex");
  return `partition-snapshots/${tenantId}/${keyHash}.waenv.tgz`;
}

function readMultipartFieldText(
  fields: Record<string, unknown> | undefined,
  name: string
): string | undefined {
  if (!fields || !(name in fields)) return undefined;
  const raw = fields[name];
  const part = Array.isArray(raw) ? raw[0] : raw;
  if (!part || typeof part !== "object") return undefined;
  const value = (part as { value?: unknown }).value;
  return typeof value === "string" ? value.trim() : undefined;
}

/** 桌面端会话环境分组 / 环境 CRUD（按当前用户隔离）。 */
export async function sessionEnvRoutes(app: FastifyInstance): Promise<void> {
  const prisma = getPrisma();

  app.get("/session-env/bootstrap", { preHandler: [requireAuth] }, async (req, reply) => {
    const u = req.user!;
    const data = await bootstrapSessionEnv(prisma, u.tenant_id, u.sub);
    return reply.send({ ok: true, data });
  });

  // WhatsApp Web 登录态：存独立 ProtocolEnvRegistry，不依赖源 AccountEnv 是否存活。
  app.get("/session-env/login-state/:protocolCode", { preHandler: [requireAuth] }, async (req, reply) => {
    const code = protocolCodeParam.safeParse((req.params as { protocolCode?: string }).protocolCode);
    if (!code.success) return reply.status(400).send({ ok: false, error: "invalid_protocol_code", reqId: req.id });
    const u = req.user!;
    const registry = await resolveRegistryForUser(prisma, u.tenant_id, u.sub, code.data);
    if (!registry) return reply.status(404).send({ ok: false, error: "login_state_not_found", reqId: req.id });
    const cookies = readRegistryLoginCookies(registry);
    if (!cookies) return reply.status(404).send({ ok: false, error: "login_state_not_found", reqId: req.id });
    return reply.send({ ok: true, data: { cookies } });
  });

  app.put("/session-env/login-state/:protocolCode", { preHandler: [requireAuth] }, async (req, reply) => {
    const code = protocolCodeParam.safeParse((req.params as { protocolCode?: string }).protocolCode);
    const body = loginStateBody.safeParse(req.body);
    if (!code.success || !body.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });
    const u = req.user!;
    const registry = await resolveRegistryForUser(prisma, u.tenant_id, u.sub, code.data);
    if (!registry || registry.ownerUserId !== u.sub) {
      return reply.status(404).send({ ok: false, error: "protocol_code_not_found", reqId: req.id });
    }
    await saveRegistryLoginState(prisma, registry.id, body.data.cookies);
    return reply.send({ ok: true, data: { saved: true } });
  });

  // 完整 Chromium partition 快照：按 partition_persist_key 直接存对象存储，不依赖协议号登记。
  app.post("/session-env/partition-snapshots/:partitionKey", { preHandler: [requireAuth] }, async (req, reply) => {
    let stage = "request_parse";
    try {
      const partitionKey = partitionSnapshotKeyParam.safeParse((req.params as { partitionKey?: string }).partitionKey);
      const file = await req.file();
      if (!partitionKey.success) {
        return reply.status(400).send({ ok: false, error: "invalid_partition_key", reqId: req.id });
      }
      if (!file || file.fieldname !== "snapshot") {
        return reply.status(400).send({ ok: false, error: "snapshot_file_missing", reqId: req.id });
      }
      const platformFromFields = readMultipartFieldText(file.fields as Record<string, unknown> | undefined, "platform");
      const platformFromQuery =
        typeof (req.query as { platform?: unknown } | undefined)?.platform === "string"
          ? String((req.query as { platform?: string }).platform).trim().toLowerCase()
          : "";
      const platformParsed = partitionSnapshotPlatformParam.safeParse(
        (platformFromFields || platformFromQuery || "wa").toLowerCase()
      );
      if (!platformParsed.success) {
        return reply.status(400).send({ ok: false, error: "invalid_platform", reqId: req.id });
      }
      const platform = platformParsed.data;
      if (!platformFromFields && !platformFromQuery) {
        req.log.warn({ reqId: req.id, partition_key: partitionKey.data }, "partition_snapshot_platform_defaulted_to_wa");
      }
      const u = req.user!;
      stage = "snapshot_read";
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of file.file) {
        size += chunk.length;
        if (size > 512 * 1024 * 1024) {
          return reply.status(413).send({ ok: false, error: "snapshot_too_large", reqId: req.id });
        }
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      const key = partitionSnapshotObjectKey(u.tenant_id, partitionKey.data);
      stage = "storage_upload";
      try {
        await uploadObject(key, bytes, "application/gzip");
      } catch (error) {
        const err = error as { name?: unknown; message?: unknown };
        req.log.error({ reqId: req.id, size_bytes: size, error_name: typeof err.name === "string" ? err.name : "Error", error_message: typeof err.message === "string" ? err.message.slice(0, 160) : "storage_error" }, "partition_snapshot_storage_upload_failed");
        return reply.status(503).send({ ok: false, error: "snapshot_storage_unavailable", reqId: req.id });
      }
      stage = "mapping_save";
      const fileUrl = publicUrl(key);
      const now = new Date();
      try {
        await prisma.partitionSnapshotFile.upsert({
          where: { partitionRandomKey: partitionKey.data },
          create: {
            partitionRandomKey: partitionKey.data,
            fileUrl,
            platform,
            createdAt: now,
            updatedAt: now
          },
          update: {
            fileUrl,
            platform,
            updatedAt: now
          }
        });
      } catch (error) {
        const err = error as { name?: unknown; message?: unknown };
        req.log.error({
          reqId: req.id,
          error_name: typeof err.name === "string" ? err.name : "Error",
          error_message: typeof err.message === "string" ? err.message.slice(0, 800) : "mapping_error"
        }, "partition_snapshot_mapping_save_failed");
        return reply.status(500).send({ ok: false, error: "snapshot_mapping_save_failed", reqId: req.id });
      }
      return reply.status(201).send({
        ok: true,
        data: {
          partition_key: partitionKey.data,
          platform,
          file_url: fileUrl,
          size_bytes: size,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          created_at: now.toISOString(),
          updated_at: now.toISOString()
        }
      });
    } catch (error) {
      const err = error as { name?: unknown; message?: unknown };
      req.log.error(
        {
          reqId: req.id,
          stage,
          error_name: typeof err.name === "string" ? err.name : "Error",
          error_message: typeof err.message === "string" ? err.message.slice(0, 160) : "snapshot_upload_error"
        },
        "partition_snapshot_upload_failed"
      );
      return reply.status(500).send({ ok: false, error: `snapshot_${stage}_failed`, reqId: req.id });
    }
  });

  app.get("/session-env/partition-snapshots/:partitionKey", { preHandler: [requireAuth] }, async (req, reply) => {
    const partitionKey = partitionSnapshotKeyParam.safeParse((req.params as { partitionKey?: string }).partitionKey);
    if (!partitionKey.success) return reply.status(400).send({ ok: false, error: "invalid_partition_key", reqId: req.id });
    const u = req.user!;
    try {
      // 映射表确认该 32-hex 已上传过；对象仍按 tenant+key 取，不走 publicUrl（私有 bucket 会 403）。
      const mapping = await prisma.partitionSnapshotFile.findUnique({
        where: { partitionRandomKey: partitionKey.data },
        select: { fileUrl: true }
      });
      if (!mapping?.fileUrl) {
        return reply.status(404).send({ ok: false, error: "snapshot_not_found", reqId: req.id });
      }
      const stream = await getObjectStream(partitionSnapshotObjectKey(u.tenant_id, partitionKey.data));
      return reply.header("content-type", "application/gzip").send(stream);
    } catch (error) {
      req.log.warn({ reqId: req.id, error_name: error instanceof Error ? error.name : "Error" }, "partition_snapshot_download_failed");
      return reply.status(404).send({ ok: false, error: "snapshot_not_found", reqId: req.id });
    }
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
      const status =
        result.error === "id_conflict"
          ? 409
          : result.error === "protocol_source_forbidden"
            ? 403
            : result.error === "invalid_partition_random_key"
              ? 400
              : 404;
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
      const status = result.error === "invalid_partition_random_key" ? 400 : 404;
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
