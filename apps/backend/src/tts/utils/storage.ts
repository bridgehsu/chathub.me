import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";

const AUDIO_SUBDIR = "tts";

/** 音频文件本地存储目录（后续可换 OSS）。 */
export function ttsStorageRoot(): string {
  const base = process.env.HX_TTS_STORAGE_DIR || path.join(process.cwd(), "storage", "tts");
  if (!fs.existsSync(base)) fs.mkdirSync(base, { recursive: true });
  return base;
}

export function buildAudioFilePath(ext = "mp3", subdir = "generated"): { absPath: string; fileName: string; relativePath: string } {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const dir = path.join(ttsStorageRoot(), subdir, day);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const fileName = `${randomUUID()}.${ext}`;
  const absPath = path.join(dir, fileName);
  const relativePath = path.join(AUDIO_SUBDIR, subdir, day, fileName);
  return { absPath, fileName, relativePath: relativePath.replace(/\\/g, "/") };
}

export function saveAudioBuffer(buffer: Buffer, ext = "mp3", subdir = "generated"): { absPath: string; relativePath: string; size: number } {
  const { absPath, relativePath } = buildAudioFilePath(ext, subdir);
  fs.writeFileSync(absPath, buffer);
  return { absPath, relativePath, size: buffer.length };
}

/** 保存桌面端上传的克隆样本（成功后删除）。 */
export function saveSampleBuffer(buffer: Buffer, cloneId: string, originalName?: string): { absPath: string } {
  const ext = path.extname(originalName || ".webm") || ".webm";
  const dir = path.join(ttsStorageRoot(), "samples", cloneId);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const fileName = `${randomUUID()}${ext}`;
  const absPath = path.join(dir, fileName);
  fs.writeFileSync(absPath, buffer);
  return { absPath };
}

export function deleteSampleFiles(paths: string[]): void {
  for (const file of paths) {
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      /* ignore */
    }
  }
}

export function publicAudioUrl(relativePath: string, baseUrl: string): string {
  const clean = relativePath.replace(/^\/+/, "");
  return `${baseUrl.replace(/\/+$/, "")}/media/${clean}`;
}

/** 清理测试音频（超过 retention 小时）。 */
export function cleanupTestAudio(retentionHours = 24): number {
  const testRoot = path.join(ttsStorageRoot(), "test");
  if (!fs.existsSync(testRoot)) return 0;
  const cutoff = Date.now() - retentionHours * 3600_000;
  let removed = 0;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const stat = fs.statSync(full);
        if (stat.mtimeMs < cutoff) {
          fs.unlinkSync(full);
          removed += 1;
        }
      }
    }
  };
  walk(testRoot);
  return removed;
}
