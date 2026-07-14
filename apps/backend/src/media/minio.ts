import {Client} from "minio";
import {randomUUID} from "node:crypto";
import * as path from "node:path";
import {Readable} from "node:stream";

let _client: Client | null = null;

function parseEndpoint(endpoint: string): { host: string; port: number; ssl: boolean } {
    const url = new URL(endpoint);
    const ssl = url.protocol === "https:";
    const port = url.port ? parseInt(url.port) : ssl ? 443 : 9000;
    return {host: url.hostname, port, ssl};
}

export function getMinioClient(): Client {
    if (_client) return _client;
    const endpoint = process.env.MINIO_ENDPOINT ?? "http://minio:9000";
    const {host, port, ssl} = parseEndpoint(endpoint);
    _client = new Client({
        endPoint: host,
        port,
        useSSL: ssl,
        accessKey: process.env.MINIO_ROOT_USER ?? "root",
        secretKey: process.env.MINIO_ROOT_PASSWORD ?? "",
        region: process.env.MINIO_REGION ?? "us-east-1"
    });
    return _client;
}

export function getBucket(): string {
    return process.env.MINIO_BUCKET ?? "hx-translator";
}

/** 公开访问时的 base URL（外部可达）。默认回退到 MINIO_ENDPOINT。 */
function publicBase(): string {
    return (process.env.MINIO_PUBLIC_URL ?? process.env.MINIO_ENDPOINT ?? "http://minio:9000").replace(/\/+$/, "");
}

/** 生成 object key：media/{tenantId}/{type}/{YYYYMM}/{uuid}.{ext} */
export function buildObjectKey(tenantId: string, type: string, filename: string): string {
    const ext = path.extname(filename) || "";
    const ym = new Date().toISOString().slice(0, 7).replace("-", "");
    return `media/${tenantId}/${type}/${ym}/${randomUUID()}${ext}`;
}

/** 内部 IM 附件 key：im/{tenantId}/{kind}/{YYYYMM}/{uuid}.{ext} */
export function buildImObjectKey(tenantId: string, kind: string, filename: string): string {
    const ext = path.extname(filename) || "";
    const ym = new Date().toISOString().slice(0, 7).replace("-", "");
    const safeKind = ["image", "video", "file"].includes(kind) ? kind : "file";
    return `im/${tenantId}/${safeKind}/${ym}/${randomUUID()}${ext}`;
}

/** 生成安装包 object key：releases/{platform}/{YYYYMM}/{uuid}-{filename} */
export function buildReleaseObjectKey(platform: string, filename: string): string {
    const ext = path.extname(filename) || "";
    const base = path.basename(filename, ext).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "installer";
    const ym = new Date().toISOString().slice(0, 7).replace("-", "");
    return `releases/${platform}/${ym}/${randomUUID()}-${base}${ext}`;
}

/** 生成归档附件 object key：archive/{YYYYMM}/{uuid}-{filename} */
export function buildArchiveObjectKey(filename: string): string {
    const ext = path.extname(filename) || "";
    const base = path.basename(filename, ext).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "archive";
    const ym = new Date().toISOString().slice(0, 7).replace("-", "");
    return `archive/${ym}/${randomUUID()}-${base}${ext}`;
}

function toNodeReadable(input: Buffer | Readable | globalThis.ReadableStream<Uint8Array>): Buffer | Readable {
    if (Buffer.isBuffer(input)) return input;
    if (input instanceof Readable) return input;
    return Readable.fromWeb(input);
}

/** 上传文件到 MinIO。支持 Buffer、Node 可读流或 Web ReadableStream。 */
export async function uploadObject(
    key: string,
    input: Buffer | Readable | globalThis.ReadableStream<Uint8Array>,
    mimeType: string,
    size?: number
): Promise<void> {
    const client = getMinioClient();
    const bucket = getBucket();
    await ensureBucket(client, bucket);
    const readable = toNodeReadable(input);
    if (Buffer.isBuffer(readable)) {
        await client.putObject(bucket, key, readable, readable.length, {"Content-Type": mimeType});
        return;
    }
    await client.putObject(bucket, key, readable, size, {"Content-Type": mimeType});
}

/** 删除 MinIO object */
export async function deleteObject(key: string): Promise<void> {
    const client = getMinioClient();
    await client.removeObject(getBucket(), key);
}

/** 从 MinIO 读取 object 流（供后端代理下载）。 */
export async function getObjectStream(key: string): Promise<NodeJS.ReadableStream> {
  const client = getMinioClient();
  return client.getObject(getBucket(), key);
}

/** 生成 presigned 临时访问 URL（默认 1 小时）*/
export async function presignedUrl(key: string, expirySeconds = 3600): Promise<string> {
    const client = getMinioClient();
    return client.presignedGetObject(getBucket(), key, expirySeconds);
}

/** 公开访问 URL（需要 bucket 已配置公开读策略） */
export function publicUrl(key: string): string {
    return `${publicBase()}/${getBucket()}/${key}`;
}

/** 根据 MIME 类型推断文件分类 */
export function detectFileType(mimeType: string): "image" | "video" | "text" | "file" {
    const mime = (mimeType || "").toLowerCase();
    if (mime.startsWith("image/")) return "image";
    if (mime.startsWith("video/")) return "video";
    if (mime.startsWith("text/plain") || mime === "text/plain") return "text";
    return "file";
}

/** 按需创建 bucket */
async function ensureBucket(client: Client, bucket: string): Promise<void> {
    const exists = await client.bucketExists(bucket);
    if (!exists) {
        await client.makeBucket(bucket, process.env.MINIO_REGION ?? "us-east-1");
    }
}
