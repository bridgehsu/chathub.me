import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { access, constants, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let ffmpegBin: string | null = null;

function unpackAsarPath(binPath: string): string {
  // asar 内无法 spawn；electron-builder asarUnpack 后需改用 app.asar.unpacked
  return binPath.replace(/app\.asar(?=[/\\])/g, "app.asar.unpacked");
}

async function isRunnable(binPath: string): Promise<boolean> {
  try {
    await access(binPath, constants.F_OK | constants.X_OK);
    return true;
  } catch {
    try {
      await access(binPath, constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }
}

async function resolveFfmpegBin(): Promise<string> {
  if (ffmpegBin && (ffmpegBin === "ffmpeg" || existsSync(ffmpegBin))) {
    return ffmpegBin;
  }

  const candidates: string[] = [];
  try {
    const mod = await import("ffmpeg-static");
    const bin = typeof mod.default === "string" ? mod.default : null;
    if (bin) {
      candidates.push(unpackAsarPath(bin), bin);
      // Mac 交叉打 Win 包时目录里可能同时有 ffmpeg 与 ffmpeg.exe
      if (process.platform === "win32") {
        if (!bin.toLowerCase().endsWith(".exe")) {
          candidates.unshift(unpackAsarPath(`${bin}.exe`), `${bin}.exe`);
        }
      }
    }
  } catch {
    /* optional dependency */
  }

  candidates.push("ffmpeg");

  for (const candidate of candidates) {
    if (candidate === "ffmpeg") {
      ffmpegBin = candidate;
      return candidate;
    }
    if (await isRunnable(candidate)) {
      ffmpegBin = candidate;
      return candidate;
    }
  }

  throw new Error("ffmpeg_binary_not_found");
}

function runFfmpeg(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    let stderr = "";
    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    proc.on("error", (err) => {
      reject(new Error(`ffmpeg spawn failed (${command}): ${err.message}`));
    });
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg failed (${code}): ${stderr.slice(-800)}`));
    });
  });
}

/** Convert arbitrary audio bytes to LINEAR16 WAV (mono 16kHz) for Google Speech-to-Text. */
export async function convertAnyAudioToLinear16Wav(audioBuffer: Buffer, hintExt = "ogg"): Promise<Buffer> {
  const safeExt = /^[a-z0-9]{1,8}$/i.test(hintExt) ? hintExt.toLowerCase() : "ogg";
  const dir = await mkdtemp(join(tmpdir(), "hx-stt-wav-"));
  const inPath = join(dir, `input.${safeExt}`);
  const outPath = join(dir, "speech.wav");
  try {
    await writeFile(inPath, audioBuffer);
    const ffmpeg = await resolveFfmpegBin();
    await runFfmpeg(ffmpeg, [
      "-y",
      "-i", inPath,
      "-vn",
      "-ac", "1",
      "-ar", "16000",
      "-c:a", "pcm_s16le",
      "-f", "wav",
      outPath
    ]);
    return await readFile(outPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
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
