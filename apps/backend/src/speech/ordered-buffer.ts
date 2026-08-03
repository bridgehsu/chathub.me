import type { SegmentResult } from "./types.js";

/** 有限并发下保证按 segmentIndex 有序向外发布。 */
export class OrderedSegmentBuffer {
  private nextExpectedIndex = 0;
  private readonly completedSegments = new Map<number, SegmentResult>();

  add(result: SegmentResult): SegmentResult[] {
    this.completedSegments.set(result.segment.index, result);
    const publishable: SegmentResult[] = [];
    while (this.completedSegments.has(this.nextExpectedIndex)) {
      publishable.push(this.completedSegments.get(this.nextExpectedIndex)!);
      this.completedSegments.delete(this.nextExpectedIndex);
      this.nextExpectedIndex += 1;
    }
    return publishable;
  }

  get pendingCount(): number {
    return this.completedSegments.size;
  }
}
