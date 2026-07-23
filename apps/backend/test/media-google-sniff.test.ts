import { describe, expect, it } from "vitest";
import { sniffAudioFormat } from "../src/translation/media-google.js";

describe("sniffAudioFormat", () => {
  it("detects Ogg container", () => {
    const ogg = Buffer.from([0x4f, 0x67, 0x67, 0x53, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const hit = sniffAudioFormat(ogg.toString("base64"));
    expect(hit?.encoding).toBe("OGG_OPUS");
    expect(hit?.mime).toBe("audio/ogg");
  });

  it("detects WAV / RIFF", () => {
    const wav = Buffer.from("RIFF____WAVEfmt ", "ascii");
    const hit = sniffAudioFormat(wav.toString("base64"));
    expect(hit?.encoding).toBe("LINEAR16");
    expect(hit?.mime).toBe("audio/wav");
  });

  it("returns null for unknown bytes", () => {
    expect(sniffAudioFormat(Buffer.from("not-audio!!!!").toString("base64"))).toBeNull();
  });
});
