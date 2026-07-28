import { readFile, writeFile } from "node:fs/promises";

interface WavInfo {
  audioFormat: number;
  numChannels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataOffset: number;
  dataSize: number;
}

function readUInt16LE(buf: Buffer, offset: number): number {
  return buf.readUInt16LE(offset);
}
function readUInt32LE(buf: Buffer, offset: number): number {
  return buf.readUInt32LE(offset);
}

/** 解析 PCM WAV 头（仅支持常见 RIFF/WAVE）。 */
export function parseWavInfo(buf: Buffer): WavInfo {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("unsupported_wav");
  }
  let offset = 12;
  let fmt: Omit<WavInfo, "dataOffset" | "dataSize"> | null = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = readUInt32LE(buf, offset + 4);
    const chunkStart = offset + 8;
    if (id === "fmt ") {
      fmt = {
        audioFormat: readUInt16LE(buf, chunkStart),
        numChannels: readUInt16LE(buf, chunkStart + 2),
        sampleRate: readUInt32LE(buf, chunkStart + 4),
        bitsPerSample: readUInt16LE(buf, chunkStart + 14)
      };
    } else if (id === "data") {
      dataOffset = chunkStart;
      dataSize = size;
      break;
    }
    offset = chunkStart + size + (size % 2);
  }
  if (!fmt || dataOffset < 0) throw new Error("invalid_wav_chunks");
  if (fmt.audioFormat !== 1) throw new Error("wav_not_pcm");
  return { ...fmt, dataOffset, dataSize };
}

export function wavDurationMs(info: WavInfo): number {
  const bytesPerSec = (info.sampleRate * info.numChannels * info.bitsPerSample) / 8;
  if (bytesPerSec <= 0) return 0;
  return Math.round((info.dataSize / bytesPerSec) * 1000);
}

function buildWavHeader(dataSize: number, info: Pick<WavInfo, "numChannels" | "sampleRate" | "bitsPerSample">): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = (info.sampleRate * info.numChannels * info.bitsPerSample) / 8;
  const blockAlign = (info.numChannels * info.bitsPerSample) / 8;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(info.numChannels, 22);
  header.writeUInt32LE(info.sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(info.bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  return header;
}

/** 按毫秒切 PCM WAV 片段（含端点）。 */
export async function sliceWavFile(inputPath: string, outputPath: string, startMs: number, endMs: number): Promise<void> {
  const buf = await readFile(inputPath);
  const info = parseWavInfo(buf);
  const bytesPerMs = ((info.sampleRate * info.numChannels * info.bitsPerSample) / 8 / 1000);
  const blockAlign = (info.numChannels * info.bitsPerSample) / 8;
  let startByte = Math.floor(startMs * bytesPerMs);
  let endByte = Math.floor(endMs * bytesPerMs);
  startByte -= startByte % blockAlign;
  endByte -= endByte % blockAlign;
  startByte = Math.max(0, Math.min(info.dataSize, startByte));
  endByte = Math.max(startByte, Math.min(info.dataSize, endByte));
  const pcm = buf.subarray(info.dataOffset + startByte, info.dataOffset + endByte);
  const header = buildWavHeader(pcm.length, info);
  await writeFile(outputPath, Buffer.concat([header, pcm]));
}
