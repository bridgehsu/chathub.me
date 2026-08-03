import { describe, expect, it } from "vitest";
import { OrderedSegmentBuffer } from "../src/speech/ordered-buffer.js";
import { removeTextOverlap } from "../src/speech/text-overlap.js";
import { calculateProgress } from "../src/speech/progress.js";
import { speechTaskStateMachine } from "../src/speech/state-machine.js";

describe("OrderedSegmentBuffer", () => {
  it("holds later segments until earlier ones arrive", () => {
    const buf = new OrderedSegmentBuffer();
    const mk = (index: number) => ({
      segment: {
        id: `s${index}`,
        taskId: "t",
        index,
        startMs: index * 1000,
        endMs: (index + 1) * 1000,
        durationMs: 1000,
        filePath: "",
        status: "completed" as const,
        retryCount: 0
      },
      sourceText: `t${index}`,
      rawSourceText: `t${index}`
    });
    expect(buf.add(mk(1))).toEqual([]);
    expect(buf.add(mk(2))).toEqual([]);
    const out = buf.add(mk(0));
    expect(out.map((x: { segment: { index: number } }) => x.segment.index)).toEqual([0, 1, 2]);
  });
});

describe("removeTextOverlap", () => {
  it("strips overlapping prefix", () => {
    const r = removeTextOverlap("今天下午我们讨论一下这个项目", "这个项目目前主要有三个问题");
    expect(r.appendText).toContain("目前主要有三个问题");
    expect(r.appendText.startsWith("这个项目目前")).toBe(false);
  });

  it("keeps text when overlap is weak", () => {
    const r = removeTextOverlap("完全无关的上一句", "今天天气很好");
    expect(r.appendText).toBe("今天天气很好");
  });
});

describe("calculateProgress", () => {
  it("never decreases", () => {
    const a = calculateProgress({
      stage: "recognize",
      recognizedSegments: 2,
      translatedSegments: 0,
      totalSegments: 10,
      previous: 40
    });
    const b = calculateProgress({
      stage: "recognize",
      recognizedSegments: 1,
      translatedSegments: 0,
      totalSegments: 10,
      previous: a
    });
    expect(b).toBeGreaterThanOrEqual(a);
  });
});

describe("SpeechTaskStateMachine", () => {
  it("allows queued -> normalizing", () => {
    expect(speechTaskStateMachine.canTransition("queued", "normalizing")).toBe(true);
  });
  it("rejects completed -> processing", () => {
    expect(speechTaskStateMachine.canTransition("completed", "processing")).toBe(false);
  });
});
