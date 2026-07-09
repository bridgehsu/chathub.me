import { describe, expect, it } from "vitest";
import { validateCloneSamples } from "../src/tts/service/voice-clone.service.js";
import { TTSError } from "../src/tts/provider/index.js";

describe("validateCloneSamples", () => {
  it("rejects empty samples", () => {
    expect(() => validateCloneSamples([])).toThrowError(TTSError);
  });

  it("rejects fewer than 3 samples", () => {
    expect(() => validateCloneSamples([{
      buffer: Buffer.alloc(2048, 1),
      filename: "sample.webm",
      mimetype: "audio/webm"
    }])).toThrowError(TTSError);
  });

  it("accepts valid webm sample", () => {
    const sample = {
      buffer: Buffer.alloc(2048, 1),
      filename: "sample.webm",
      mimetype: "audio/webm"
    };
    expect(() => validateCloneSamples([sample, sample, sample])).not.toThrow();
  });

  it("rejects unsupported mime", () => {
    expect(() => validateCloneSamples([{
      buffer: Buffer.alloc(2048, 1),
      filename: "sample.txt",
      mimetype: "text/plain"
    }])).toThrowError(TTSError);
  });
});
