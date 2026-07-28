import type { AudioSegmentDraft } from "../types.js";

export interface SegmentStrategy {
  createSegments(inputPath: string, durationMs: number, taskId: string): Promise<AudioSegmentDraft[]>;
}
