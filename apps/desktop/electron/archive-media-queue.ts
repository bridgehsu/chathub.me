/*
 * 归档媒体本地队列：落盘 → 串行上传 /archive/upload-file → 再入库。
 * 与消息 drain 解耦，避免大文件上传拖死主流程。
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, unlink, readdir, rename } from "node:fs/promises";
import path from "node:path";
import { app } from "electron";

export type ArchiveMediaJobMeta = {
  id: string;
  fingerprint: string;
  filename: string;
  mime: string;
  chat_type: "group" | "direct";
  conversation_id: string;
  env_id: string;
  platform: string;
  remark?: string;
  /** 上传成功后写入 /archive/messages 的字段 */
  ingest: {
    group_name?: string;
    direction: "in" | "out";
    type: "text" | "image" | "video" | "file" | "voice" | "emoji" | "sticker" | "system";
    self_account?: string;
    self_name?: string;
    peer_account?: string;
    peer_name?: string;
    caption?: string;
    sent_at?: string;
  };
  attempts: number;
  created_at: string;
  last_error?: string;
};

export type ArchiveUploadConfig = {
  baseUrl: string;
  accessToken: string;
};

type UploadResult = {
  url: string;
  bucket_key: string;
  filename: string;
  mime_type: string;
};

function queueRoot(): string {
  return path.join(app.getPath("userData"), "archive-upload-queue");
}

function jobDir(id: string): string {
  return path.join(queueRoot(), id);
}

async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

export function mediaFingerprint(parts: string[]): string {
  return `wa:media:${createHash("sha256").update(parts.join("|")).digest("hex")}`;
}

type ArchiveMediaConsumer = {
  config: ArchiveUploadConfig;
  onIngest: (meta: ArchiveMediaJobMeta, body: string) => Promise<void>;
  onError?: (err: string) => void;
};

export class ArchiveMediaUploadQueue {
  private pumping = false;
  /** WA / TG 可同时注册，避免互相 clearConfig 后断上传 */
  private consumers = new Map<string, ArchiveMediaConsumer>();

  configure(
    config: ArchiveUploadConfig,
    hooks: {
      onIngest: (meta: ArchiveMediaJobMeta, url: string) => Promise<void>;
      onError?: (err: string) => void;
    },
    consumerId = "default"
  ): void {
    this.consumers.set(consumerId, {
      config,
      onIngest: hooks.onIngest,
      onError: hooks.onError
    });
  }

  clearConfig(consumerId = "default"): void {
    this.consumers.delete(consumerId);
  }

  updateAccessToken(accessToken: string, consumerId?: string): void {
    const token = accessToken.trim();
    if (!token) return;
    if (consumerId) {
      const c = this.consumers.get(consumerId);
      if (!c) return;
      this.consumers.set(consumerId, { ...c, config: { ...c.config, accessToken: token } });
      return;
    }
    for (const [id, c] of this.consumers) {
      this.consumers.set(id, { ...c, config: { ...c.config, accessToken: token } });
    }
  }

  private pickConsumer(platform?: string): ArchiveMediaConsumer | null {
    if (platform === "telegram") {
      return this.consumers.get("tg") || this.consumers.get("default") || [...this.consumers.values()][0] || null;
    }
    if (platform === "whatsapp") {
      return this.consumers.get("wa") || this.consumers.get("default") || [...this.consumers.values()][0] || null;
    }
    return this.consumers.get("default") || this.consumers.get("wa") || this.consumers.get("tg") || [...this.consumers.values()][0] || null;
  }

  /** 字节落盘并入队，立即返回（不上传）。 */
  async enqueue(input: {
    fingerprint: string;
    bytes: Buffer;
    filename: string;
    mime: string;
    chat_type: "group" | "direct";
    conversation_id: string;
    env_id: string;
    platform?: string;
    remark?: string;
    ingest: ArchiveMediaJobMeta["ingest"];
  }): Promise<string> {
    const id = randomUUID();
    const dir = jobDir(id);
    await ensureDir(dir);
    const filePath = path.join(dir, "payload.bin");
    const metaPath = path.join(dir, "meta.json");
    const meta: ArchiveMediaJobMeta = {
      id,
      fingerprint: input.fingerprint,
      filename: input.filename,
      mime: input.mime,
      chat_type: input.chat_type,
      conversation_id: input.conversation_id,
      env_id: input.env_id,
      platform: input.platform || "whatsapp",
      remark: input.remark,
      ingest: input.ingest,
      attempts: 0,
      created_at: new Date().toISOString()
    };
    await writeFile(filePath, input.bytes);
    await writeFile(metaPath, JSON.stringify(meta), "utf8");
    void this.pump();
    return id;
  }

  /** 启动时恢复未完成任务。 */
  async resumePending(): Promise<number> {
    await ensureDir(queueRoot());
    const entries = await readdir(queueRoot()).catch(() => [] as string[]);
    let n = 0;
    for (const id of entries) {
      try {
        await readFile(path.join(jobDir(id), "meta.json"), "utf8");
        n++;
      } catch {
        /* skip */
      }
    }
    if (n > 0) void this.pump();
    return n;
  }

  async pump(): Promise<void> {
    if (this.pumping) return;
    if (this.consumers.size === 0) return;
    this.pumping = true;
    try {
      await ensureDir(queueRoot());
      const entries = (await readdir(queueRoot()).catch(() => [] as string[])).sort();
      for (const id of entries) {
        if (this.consumers.size === 0) break;
        const dir = jobDir(id);
        const metaPath = path.join(dir, "meta.json");
        const filePath = path.join(dir, "payload.bin");
        let meta: ArchiveMediaJobMeta;
        try {
          meta = JSON.parse(await readFile(metaPath, "utf8")) as ArchiveMediaJobMeta;
        } catch {
          continue;
        }
        const consumer = this.pickConsumer(meta.platform);
        if (!consumer) continue;
        try {
          const bytes = await readFile(filePath);
          const uploaded = await this.uploadFile(consumer.config, meta, bytes);
          const url = uploaded.url;
          const caption = (meta.ingest.caption || "").trim();
          const body = caption ? `${url}\n${caption}` : url;
          await consumer.onIngest(meta, body);
          await this.removeJob(dir);
        } catch (error) {
          meta.attempts += 1;
          meta.last_error = String(error);
          await writeFile(metaPath, JSON.stringify(meta), "utf8").catch(() => undefined);
          // 仅首次失败与最终放弃时回调，避免每 8s 重试把归档「失败」计数刷爆
          if (meta.attempts === 1 || meta.attempts >= 8) {
            consumer.onError?.(meta.last_error);
          }
          // 失败任务稍后重试；本轮跳过，避免堵死后续
          if (meta.attempts >= 8) {
            const failedDir = path.join(queueRoot(), `_failed_${id}`);
            await rename(dir, failedDir).catch(() => undefined);
          }
          // 短暂让出事件循环
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    } finally {
      this.pumping = false;
    }
  }

  private async uploadFile(config: ArchiveUploadConfig, meta: ArchiveMediaJobMeta, bytes: Buffer): Promise<UploadResult> {
    if (!config) throw new Error("archive_upload_not_configured");
    const form = new FormData();
    form.append("chat_type", meta.chat_type);
    form.append("conversation_id", meta.conversation_id);
    form.append("platform", meta.platform);
    form.append("env_id", meta.env_id);
    form.append("remark", meta.remark || "归档附件");
    const fileBytes = new Uint8Array(bytes);
    const file =
      typeof File !== "undefined"
        ? new File([fileBytes], meta.filename, { type: meta.mime || "application/octet-stream" })
        : new Blob([fileBytes], { type: meta.mime || "application/octet-stream" });
    form.append("file", file, meta.filename);

    const res = await fetch(`${config.baseUrl}/archive/upload-file`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.accessToken}` },
      body: form
    });
    if (!res.ok) throw new Error(`archive_upload_failed:${res.status}`);
    const json = (await res.json()) as { ok?: boolean; data?: UploadResult };
    if (!json?.ok || !json.data?.url) throw new Error("archive_upload_invalid_response");
    return json.data;
  }

  private async removeJob(dir: string): Promise<void> {
    for (const name of ["payload.bin", "meta.json"]) {
      await unlink(path.join(dir, name)).catch(() => undefined);
    }
    try {
      const { rmdir } = await import("node:fs/promises");
      await rmdir(dir).catch(() => undefined);
    } catch {
      /* ignore */
    }
  }
}

export const archiveMediaUploadQueue = new ArchiveMediaUploadQueue();
