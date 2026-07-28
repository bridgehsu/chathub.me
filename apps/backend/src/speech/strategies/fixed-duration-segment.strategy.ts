import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { AUDIO_SEGMENT_CONFIG } from "../constants.js";
import type { AudioSegmentDraft } from "../types.js";
import type { SegmentStrategy } from "./segment-strategy.js";
import { sliceWavFile } from "../services/wav-slice.js";

/**
 * 第一版：固定约 20 秒切片 + 500ms 重叠。
 * 结构上实现 SegmentStrategy，后续可替换为静音感知策略。
 */
export class FixedDurationSegmentStrategy implements SegmentStrategy {
  constructor(
    private readonly opts = {
      targetMs: AUDIO_SEGMENT_CONFIG.targetDurationSeconds * 1000,
      maxMs: AUDIO_SEGMENT_CONFIG.maxDurationSeconds * 1000,
      overlapMs: AUDIO_SEGMENT_CONFIG.overlapMilliseconds
    }
  ) {}

  async createSegments(inputPath: string, durationMs: number, taskId: string): Promise<AudioSegmentDraft[]> {
    const target = Math.min(this.opts.maxMs, Math.max(8000, this.opts.targetMs));
    const overlap = Math.max(0, this.opts.overlapMs);
    const segments: AudioSegmentDraft[] = [];
    let start = 0;
    let index = 0;
    const outDir = join(dirname(inputPath), "segments");
    await mkdir(outDir, { recursive: true });

    while (start < durationMs) {
      const end = Math.min(durationMs, start + target);
      const filePath = join(outDir, `seg_${String(index).padStart(4, "0")}.wav`);
      await sliceWavFile(inputPath, filePath, start, end);
      segments.push({
        id: `seg_${randomUUID().slice(0, 12)}`,
        taskId,
        index,
        startMs: start,
        endMs: end,
        durationMs: end - start,
        filePath,
        status: "pending",
        retryCount: 0
      });
      if (end >= durationMs) break;
      start = Math.max(0, end - overlap);
      index += 1;
      // 防止 overlap 导致死循环
      if (start >= end) start = end;
    }
    return segments;
  }
}

/** 预留：静音感知切片（第五阶段实现，当前委托固定策略）。 */
export class SilenceAwareSegmentStrategy implements SegmentStrategy {
  private readonly fallback = new FixedDurationSegmentStrategy();

  createSegments(inputPath: string, durationMs: number, taskId: string): Promise<AudioSegmentDraft[]> {
    return this.fallback.createSegments(inputPath, durationMs, taskId);
  }
}
