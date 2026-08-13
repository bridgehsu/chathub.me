import type {FastifyInstance} from "fastify";
import {z} from "zod";
import {getPrisma} from "../common/db.js";
import {requireAuth} from "../auth/middleware.js";
import {requirePermission} from "../rbac/middleware.js";
import {writeAudit} from "../common/audit.js";
import {encryptJson, decryptJson} from "../common/utils/encryption.js";
import {
    buildObjectKey,
    uploadObject,
    deleteObject,
    presignedUrl,
    publicUrl,
    detectFileType,
    getObjectStream
} from "./minio.js";
import { decodeTextBytes, parseTextSegments, TEXT_PLAIN_UTF8, textMaterialName } from "./text-utils.js";
import { createTextMediaBatch, createTextMediaRecord } from "./text-service.js";

/** 默认文件大小限制（MB）*/
const DEFAULT_SIZE_LIMITS: Record<string, number> = {
    image: 10,
    video: 200,
    text: 5,
    file: 50
};

const SIZE_CONFIG_KEYS = {
    image: "MEDIA_MAX_SIZE_IMAGE",
    video: "MEDIA_MAX_SIZE_VIDEO",
    text: "MEDIA_MAX_SIZE_TEXT",
    file: "MEDIA_MAX_SIZE_FILE"
} as const;

async function getSizeLimitMb(prisma: ReturnType<typeof getPrisma>, tenantId: string, type: string): Promise<number> {
    const key = SIZE_CONFIG_KEYS[type as keyof typeof SIZE_CONFIG_KEYS];
    if (!key) return 50;
    try {
        const row = await prisma.systemSetting.findUnique({where: {tenantId_key: {tenantId, key}}});
        if (row) return decryptJson<number>(row.valueEncrypted);
    } catch { /* fallback */
    }
    return DEFAULT_SIZE_LIMITS[type] ?? 50;
}

const patchSchema = z.object({
    name: z.string().min(1).max(255).optional(),
    remark: z.string().max(500).nullable().optional(),
    access_mode: z.enum(["public", "presigned"]).optional(),
    content: z.string().min(1).max(100_000).optional()
});

const uploadTextSchema = z.object({
    content: z.string().min(1).max(100_000),
    remark: z.string().max(500).nullable().optional(),
    access_mode: z.enum(["public", "presigned"]).optional()
});

const sizeConfigSchema = z.object({
    image: z.number().int().min(1).max(2048).optional(),
    video: z.number().int().min(1).max(20480).optional(),
    text: z.number().int().min(1).max(100).optional(),
    file: z.number().int().min(1).max(2048).optional()
});

function toDto(f: {
    id: string; name: string; type: string; mimeType: string; size: number;
    bucketKey: string; accessMode: string; status: string; uploadedBy: string;
    remark: string | null; createdAt: Date; updatedAt: Date;
}) {
    return {
        id: f.id,
        name: f.name,
        type: f.type,
        mime_type: f.mimeType,
        size: f.size,
        bucket_key: f.bucketKey,
        access_mode: f.accessMode,
        status: f.status,
        uploaded_by: f.uploadedBy,
        remark: f.remark,
        created_at: f.createdAt.toISOString(),
        updated_at: f.updatedAt.toISOString()
    };
}

export async function mediaRoutes(app: FastifyInstance): Promise<void> {
    const prisma = getPrisma();

    // GET /media-files — 列表（分页 + type 筛选 + 关键词）
    app.get("/media-files", {preHandler: [requireAuth, requirePermission("MEDIA_READ")]}, async (req, reply) => {
        const u = req.user!;
        const query = req.query as { type?: string; keyword?: string; page?: string; page_size?: string };
        const page = Math.max(1, parseInt(query.page ?? "1"));
        const pageSize = Math.min(100, Math.max(1, parseInt(query.page_size ?? "10")));
        const where = {
            tenantId: u.tenant_id,
            status: "active",
            ...(query.type ? {type: query.type} : {}),
            ...(query.keyword ? {name: {contains: query.keyword}} : {})
        };
        const [total, rows] = await Promise.all([
            prisma.mediaFile.count({where}),
            prisma.mediaFile.findMany({
                where,
                orderBy: {createdAt: "desc"},
                skip: (page - 1) * pageSize,
                take: pageSize
            })
        ]);
        return reply.send({
            ok: true,
            data: rows.map(toDto),
            pagination: {page, page_size: pageSize, returned: rows.length, total}
        });
    });

    // POST /media-files/upload-text — 上传单条文字（兼容旧接口；推荐走 /upload multipart）
    app.post("/media-files/upload-text", { preHandler: [requireAuth, requirePermission("MEDIA_WRITE")] }, async (req, reply) => {
        const u = req.user!;
        const parsed = uploadTextSchema.safeParse(req.body);
        if (!parsed.success) return reply.status(400).send({ ok: false, error: "invalid_request", reqId: req.id });

        const content = parsed.data.content.trim();
        const buffer = Buffer.from(content, "utf8");
        const limitMb = await getSizeLimitMb(prisma, u.tenant_id, "text");
        if (buffer.length > limitMb * 1024 * 1024) {
            return reply.status(413).send({
                ok: false,
                error: "file_too_large",
                message: `超过 text 上限 ${limitMb}MB`,
                reqId: req.id
            });
        }

        const accessMode = parsed.data.access_mode === "public" ? "public" : "presigned";
        const record = await createTextMediaRecord(prisma, {
            tenantId: u.tenant_id,
            uploadedBy: u.sub,
            content,
            accessMode,
            remark: parsed.data.remark ?? null,
            sourceFilename: "typed-text.txt"
        });

        await writeAudit(prisma, {
            tenantId: u.tenant_id, userId: u.sub, role: u.role,
            actionType: "MEDIA_UPLOAD", reasonCode: "MEDIA_UPLOAD",
            resourceType: "media_file", resourceId: record.id,
            metadata: { success: true, type: "text", size: buffer.length },
            ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
        });

        return reply.status(201).send({ ok: true, data: toDto(record) });
    });

    // POST /media-files/upload — 上传文件
    app.post("/media-files/upload", {preHandler: [requireAuth, requirePermission("MEDIA_WRITE")]}, async (req, reply) => {
        const u = req.user!;
        const data = await req.file();
        if (!data) return reply.status(400).send({ok: false, error: "no_file", reqId: req.id});

        const filename = data.filename || "upload";
        let mimeType = data.mimetype || "application/octet-stream";
        // Windows 上传 .txt 时常无正确 mimetype，按扩展名归为文字
        if (filename.toLowerCase().endsWith(".txt") && !mimeType.toLowerCase().startsWith("text/")) {
          mimeType = "text/plain";
        }
        const fileType = detectFileType(mimeType);

        // 读取 buffer
        const chunks: Buffer[] = [];
        for await (const chunk of data.file) chunks.push(chunk as Buffer);
        const buffer = Buffer.concat(chunks);

        // 大小校验
        const limitMb = await getSizeLimitMb(prisma, u.tenant_id, fileType);
        if (buffer.length > limitMb * 1024 * 1024) {
            return reply.status(413).send({
                ok: false,
                error: "file_too_large",
                message: `超过 ${fileType} 上限 ${limitMb}MB`,
                reqId: req.id
            });
        }

        // accessMode / remark / 文字批量参数 从 fields 读取
        const fields = data.fields as Record<string, { value: string }> | undefined;
        const accessMode = fields?.access_mode?.value === "public" ? "public" : "presigned";
        const remark = fields?.remark?.value ?? null;
        const splitTextLines = fields?.split_text_lines?.value === "true";
        const sourceLabel = fields?.source_label?.value?.trim() || filename;

        // txt 按行拆分批量上传
        if (fileType === "text" && splitTextLines) {
            const segments = parseTextSegments(decodeTextBytes(buffer));
            if (segments.length === 0) {
                return reply.status(400).send({
                    ok: false,
                    error: "empty_text",
                    message: "txt 文件中没有有效文字段落",
                    reqId: req.id
                });
            }

            const records = await createTextMediaBatch(prisma, {
                tenantId: u.tenant_id,
                uploadedBy: u.sub,
                segments,
                accessMode,
                remark,
                sourceLabel
            });

            await writeAudit(prisma, {
                tenantId: u.tenant_id, userId: u.sub, role: u.role,
                actionType: "MEDIA_UPLOAD", reasonCode: "MEDIA_UPLOAD",
                resourceType: "media_file", resourceId: records[0]!.id,
                metadata: { success: true, type: "text", batch: true, total: records.length, source: sourceLabel },
                ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
            });

            return reply.status(201).send({
                ok: true,
                data: records.map(toDto),
                batch: true,
                total: records.length
            });
        }

        // 单条文字素材（输入框转 txt 或整份 txt 不拆分）
        if (fileType === "text") {
            const content = decodeTextBytes(buffer);
            const record = await createTextMediaRecord(prisma, {
                tenantId: u.tenant_id,
                uploadedBy: u.sub,
                content,
                accessMode,
                remark,
                sourceFilename: filename.replace(/\.txt$/i, "") || "text"
            });

            await writeAudit(prisma, {
                tenantId: u.tenant_id, userId: u.sub, role: u.role,
                actionType: "MEDIA_UPLOAD", reasonCode: "MEDIA_UPLOAD",
                resourceType: "media_file", resourceId: record.id,
                metadata: { success: true, type: "text", size: record.size },
                ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
            });

            return reply.status(201).send({ ok: true, data: toDto(record) });
        }

        const bucketKey = buildObjectKey(u.tenant_id, fileType, filename);
        await uploadObject(bucketKey, buffer, mimeType);

        const record = await prisma.mediaFile.create({
            data: {
                tenantId: u.tenant_id,
                name: filename,
                type: fileType,
                mimeType,
                size: buffer.length,
                bucketKey,
                accessMode,
                uploadedBy: u.sub,
                remark
            }
        });

        await writeAudit(prisma, {
            tenantId: u.tenant_id, userId: u.sub, role: u.role,
            actionType: "MEDIA_UPLOAD", reasonCode: "MEDIA_UPLOAD",
            resourceType: "media_file", resourceId: record.id,
            metadata: {success: true, type: fileType, size: buffer.length},
            ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
        });

        return reply.status(201).send({ok: true, data: toDto(record)});
    });

    // PATCH /media-files/:id — 修改名称 / 备注 / 访问模式
    app.patch<{
        Params: { id: string }
    }>("/media-files/:id", {preHandler: [requireAuth, requirePermission("MEDIA_WRITE")]}, async (req, reply) => {
        const u = req.user!;
        const parsed = patchSchema.safeParse(req.body);
        if (!parsed.success) return reply.status(400).send({ok: false, error: "invalid_request", reqId: req.id});

        const record = await prisma.mediaFile.findFirst({
            where: {
                id: req.params.id,
                tenantId: u.tenant_id,
                status: "active"
            }
        });
        if (!record) return reply.status(404).send({ok: false, error: "not_found", reqId: req.id});

        const patchData: {
            name?: string;
            remark?: string | null;
            accessMode?: string;
            size?: number;
            mimeType?: string;
        } = {
            ...(parsed.data.name !== undefined ? {name: parsed.data.name} : {}),
            ...(parsed.data.remark !== undefined ? {remark: parsed.data.remark} : {}),
            ...(parsed.data.access_mode !== undefined ? {accessMode: parsed.data.access_mode} : {})
        };

        if (record.type === "text" && parsed.data.content !== undefined) {
            const trimmed = parsed.data.content.trim();
            const buffer = Buffer.from(trimmed, "utf8");
            const limitMb = await getSizeLimitMb(prisma, u.tenant_id, "text");
            if (buffer.length > limitMb * 1024 * 1024) {
                return reply.status(413).send({
                    ok: false,
                    error: "file_too_large",
                    message: `超过 text 上限 ${limitMb}MB`,
                    reqId: req.id
                });
            }
            await uploadObject(record.bucketKey, buffer, TEXT_PLAIN_UTF8);
            patchData.size = buffer.length;
            patchData.mimeType = TEXT_PLAIN_UTF8;
            if (parsed.data.name === undefined) {
                patchData.name = textMaterialName(trimmed);
            }
        }

        const updated = await prisma.mediaFile.update({
            where: {id: record.id},
            data: patchData
        });

        return reply.send({ok: true, data: toDto(updated)});
    });

    // DELETE /media-files/:id — 软删除 + 同步删 MinIO object
    app.delete<{
        Params: { id: string }
    }>("/media-files/:id", {preHandler: [requireAuth, requirePermission("MEDIA_WRITE")]}, async (req, reply) => {
        const u = req.user!;
        const record = await prisma.mediaFile.findFirst({
            where: {
                id: req.params.id,
                tenantId: u.tenant_id,
                status: "active"
            }
        });
        if (!record) return reply.status(404).send({ok: false, error: "not_found", reqId: req.id});

        await prisma.mediaFile.update({where: {id: record.id}, data: {status: "deleted"}});

        try {
            await deleteObject(record.bucketKey);
        } catch { /* MinIO 删除失败不阻断响应 */
        }

        await writeAudit(prisma, {
            tenantId: u.tenant_id, userId: u.sub, role: u.role,
            actionType: "MEDIA_DELETE", reasonCode: "MEDIA_DELETE",
            resourceType: "media_file", resourceId: record.id,
            metadata: {success: true},
            ip: req.ip, userAgent: (req.headers["user-agent"] as string | undefined) ?? ""
        });

        return reply.send({ok: true});
    });

    // GET /media-files/:id/content — 鉴权代理下载（客户端走此后端 URL，避免直连 MinIO 内网地址）
    app.get<{ Params: { id: string } }>("/media-files/:id/content", { preHandler: [requireAuth, requirePermission("MEDIA_READ")] }, async (req, reply) => {
        const u = req.user!;
        const record = await prisma.mediaFile.findFirst({
            where: { id: req.params.id, tenantId: u.tenant_id, status: "active" }
        });
        if (!record) return reply.status(404).send({ ok: false, error: "not_found", reqId: req.id });

        try {
            const stream = await getObjectStream(record.bucketKey);
            const isText =
              record.type === "text"
              || (record.mimeType || "").startsWith("text/plain")
              || record.name.toLowerCase().endsWith(".txt");
            if (isText) {
              // 历史 ANSI/GBK 素材可能仍以错误 charset 落库：读出后统一解码再以 UTF-8 下发
              const chunks: Buffer[] = [];
              for await (const chunk of stream) chunks.push(Buffer.from(chunk));
              const text = decodeTextBytes(Buffer.concat(chunks));
              return reply
                .header("Content-Type", TEXT_PLAIN_UTF8)
                .header("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(record.name)}`)
                .send(Buffer.from(text, "utf8"));
            }
            return reply
                .header("Content-Type", record.mimeType || "application/octet-stream")
                .header("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(record.name)}`)
                .send(stream);
        } catch {
            return reply.status(404).send({ ok: false, error: "object_not_found", reqId: req.id });
        }
    });

    // GET /media-files/:id/url — 获取访问 URL
    app.get<{
        Params: { id: string }
    }>("/media-files/:id/url", {preHandler: [requireAuth, requirePermission("MEDIA_READ")]}, async (req, reply) => {
        const u = req.user!;
        const record = await prisma.mediaFile.findFirst({
            where: {
                id: req.params.id,
                tenantId: u.tenant_id,
                status: "active"
            }
        });
        if (!record) return reply.status(404).send({ok: false, error: "not_found", reqId: req.id});

        const url = record.accessMode === "public"
            ? publicUrl(record.bucketKey)
            : await presignedUrl(record.bucketKey, 3600);

        return reply.send({
            ok: true,
            data: {url, access_mode: record.accessMode, expires_in: record.accessMode === "presigned" ? 3600 : null}
        });
    });

    // GET /media-files/size-config — 读取文件大小限制配置
    app.get("/media-files/size-config", {preHandler: [requireAuth, requirePermission("MEDIA_READ")]}, async (req, reply) => {
        const u = req.user!;
        const result: Record<string, number> = {};
        for (const [type, key] of Object.entries(SIZE_CONFIG_KEYS)) {
            try {
                const row = await prisma.systemSetting.findUnique({
                    where: {
                        tenantId_key: {
                            tenantId: u.tenant_id,
                            key
                        }
                    }
                });
                result[type] = row ? decryptJson<number>(row.valueEncrypted) : DEFAULT_SIZE_LIMITS[type];
            } catch {
                result[type] = DEFAULT_SIZE_LIMITS[type];
            }
        }
        return reply.send({ok: true, data: result});
    });

    // PUT /media-files/size-config — 更新大小限制（Admin 专属）
    app.put("/media-files/size-config", {preHandler: [requireAuth, requirePermission("SETTINGS_UPDATE")]}, async (req, reply) => {
        const u = req.user!;
        const parsed = sizeConfigSchema.safeParse(req.body);
        if (!parsed.success) return reply.status(400).send({ok: false, error: "invalid_request", reqId: req.id});

        for (const [type, value] of Object.entries(parsed.data)) {
            if (value === undefined) continue;
            const key = SIZE_CONFIG_KEYS[type as keyof typeof SIZE_CONFIG_KEYS];
            await prisma.systemSetting.upsert({
                where: {tenantId_key: {tenantId: u.tenant_id, key}},
                update: {valueEncrypted: encryptJson(value), updatedBy: u.sub},
                create: {tenantId: u.tenant_id, key, valueEncrypted: encryptJson(value), updatedBy: u.sub}
            });
        }

        return reply.send({ok: true});
    });
}
