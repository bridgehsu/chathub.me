import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let ffmpegBin: string | null = null;

async function resolveFfmpegBin(): Promise<string> {
  if (ffmpegBin) return ffmpegBin;
  try {
    const mod = await import("ffmpeg-static");
    const bin = typeof mod.default === "string" ? mod.default : (mod as { default?: string }).default;
    if (bin) {
      ffmpegBin = bin;
      return bin;
    }
  } catch {
    /* optional dependency fallback */
  }
  ffmpegBin = "ffmpeg";
  return ffmpegBin;
}

function runFfmpeg(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg failed (${code}): ${stderr.slice(-800)}`));
    });
  });
}

/** Convert MP3 to WhatsApp voice-note compatible OGG/Opus (mono 16kHz, no metadata). */
export async function convertMp3ToWhatsAppVoiceOgg(mp3Buffer: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "hx-tts-voice-"));
  const inPath = join(dir, "input.mp3");
  const outPath = join(dir, "voice.ogg");
  try {
    await writeFile(inPath, mp3Buffer);
    const ffmpeg = await resolveFfmpegBin();
    await runFfmpeg(ffmpeg, [
      "-y",
      "-i", inPath,
      "-vn",
      "-map_metadata", "-1",
      "-c:a", "libopus",
      "-ac", "1",
      "-ar", "16000",
      "-b:a", "16k",
      "-application", "voip",
      "-avoid_negative_ts", "make_zero",
      outPath
    ]);
    return await readFile(outPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
