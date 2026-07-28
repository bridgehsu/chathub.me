import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseBuffer } from "music-metadata";
import { SPEECH_UPLOAD_LIMITS } from "../constants.js";
import { parseWavInfo, wavDurationMs } from "./wav-slice.js";

const require = createRequire(import.meta.url);

export interface AudioProbeResult {
  durationMs: number;
  bitRate?: number;
  codecName?: string;
  sampleRate?: number;
  channels?: number;
  fileSize: number;
  format: string;
}

function resolveBinary(pkg: string, fallback: string): string {
  try {
    const mod = require(pkg) as { path?: string; default?: string } | string;
    const p = typeof mod === "string" ? mod : (mod.path || mod.default);
    if (typeof p === "string" && existsSync(p)) return p;
  } catch {
    /* ignore */
  }
  return fallback;
}

export function resolveFfmpegBin(): string {
  return resolveBinary("ffmpeg-static", "ffmpeg");
}

export function resolveFfprobeBin(): string {
  return resolveBinary("ffprobe-static", "ffprobe");
}

function runCmd(bin: string, args: string[], timeoutMs = 120_000): Promise<{ code: number; stderr: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("ffmpeg_timeout"));
    }, timeoutMs);
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stderr, stdout });
    });
  });
}

/** 使用 music-metadata / WAV 头 / ffprobe 探测真实时长（不信任客户端 duration）。 */
export async function probeAudioFile(filePath: string, fileSize: number): Promise<AudioProbeResult> {
  const buf = await readFile(filePath);
  // 优先 WAV 头（桌面端常见 LINEAR16）
  try {
    if (buf.toString("ascii", 0, 4) === "RIFF") {
      const info = parseWavInfo(buf);
      return {
        durationMs: wavDurationMs(info),
        sampleRate: info.sampleRate,
        channels: info.numChannels,
        fileSize,
        codecName: "pcm_s16le",
        format: "wav"
      };
    }
  } catch {
    /* fall through */
  }

  try {
    const meta = await parseBuffer(buf);
    const durationMs = Math.round((meta.format.duration || 0) * 1000);
    return {
      durationMs,
      bitRate: meta.format.bitrate,
      codecName: meta.format.codec,
      sampleRate: meta.format.sampleRate,
      channels: meta.format.numberOfChannels,
      fileSize,
      format: meta.format.container || "unknown"
    };
  } catch {
    /* fall through to ffprobe */
  }

  const ffprobe = resolveFfprobeBin();
  const { code, stdout, stderr } = await runCmd(ffprobe, [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath
  ]);
  if (code !== 0) throw new Error(`ffprobe_failed:${stderr.slice(0, 200)}`);
  const json = JSON.parse(stdout) as {
    format?: { duration?: string; bit_rate?: string; format_name?: string };
    streams?: Array<{ codec_type?: string; codec_name?: string; sample_rate?: string; channels?: number }>;
  };
  const audio = (json.streams || []).find((s) => s.codec_type === "audio");
  const durationMs = Math.round(Number(json.format?.duration || 0) * 1000);
  return {
    durationMs,
    bitRate: Number(json.format?.bit_rate || 0) || undefined,
    codecName: audio?.codec_name,
    sampleRate: audio?.sample_rate ? Number(audio.sample_rate) : undefined,
    channels: audio?.channels,
    fileSize,
    format: json.format?.format_name || "unknown"
  };
}

export function validateAudioMetadata(meta: AudioProbeResult): void {
  if (!meta.durationMs || meta.durationMs < 200) throw Object.assign(new Error("audio_too_short"), { code: "AUDIO_TOO_SHORT" });
  if (meta.durationMs > SPEECH_UPLOAD_LIMITS.maxDurationSeconds * 1000) {
    throw Object.assign(new Error("audio_too_long"), { code: "AUDIO_TOO_LONG" });
  }
  if (meta.fileSize > SPEECH_UPLOAD_LIMITS.maxFileSizeBytes) {
    throw Object.assign(new Error("file_too_large"), { code: "FILE_TOO_LARGE" });
  }
}

/**
 * 标准化为单声道 16kHz LINEAR16 WAV。
 * 已是目标格式则直接复用；否则调用 ffmpeg。
 */
export async function normalizeToWav16kMono(inputPath: string, workDir: string): Promise<{ path: string; reused: boolean }> {
  const outPath = join(workDir, "normalized.wav");
  try {
    const buf = await readFile(inputPath);
    if (buf.toString("ascii", 0, 4) === "RIFF") {
      const info = parseWavInfo(buf);
      if (info.numChannels === 1 && info.sampleRate === 16000 && info.bitsPerSample === 16) {
        await writeFile(outPath, buf);
        return { path: outPath, reused: true };
      }
    }
  } catch {
    /* need ffmpeg */
  }

  const ffmpeg = resolveFfmpegBin();
  const { code, stderr } = await runCmd(ffmpeg, [
    "-y",
    "-i",
    inputPath,
    "-ac",
    "1",
    "-ar",
    "16000",
    "-c:a",
    "pcm_s16le",
    outPath
  ]);
  if (code !== 0 || !existsSync(outPath)) {
    throw Object.assign(new Error(`normalize_failed:${stderr.slice(0, 240)}`), { code: "NORMALIZE_FAILED" });
  }
  return { path: outPath, reused: false };
}

export async function createSpeechWorkDir(taskId: string): Promise<string> {
  const base = join(tmpdir(), "hx-speech");
  await mkdir(base, { recursive: true });
  return mkdtemp(join(base, `${taskId}-`));
}

export async function cleanupWorkDir(dir: string | null | undefined): Promise<void> {
  if (!dir) return;
  try {
    await rm(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}
