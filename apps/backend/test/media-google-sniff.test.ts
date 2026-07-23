import { describe, expect, it, vi } from "vitest";
import { sniffAudioFormat, ocrWithGoogleVision, speechRecognizeTimeoutMs } from "../src/translation/media-google.js";

describe("speechRecognizeTimeoutMs", () => {
  it("uses at least 45s floor for short clips", () => {
    expect(speechRecognizeTimeoutMs(32_000, 8000)).toBeGreaterThanOrEqual(45_000);
  });

  it("scales up for ~42s LINEAR16 WAV (~1.34MB)", () => {
    const bytes = 42 * 32_000;
    const ms = speechRecognizeTimeoutMs(bytes, 8000);
    expect(ms).toBeGreaterThanOrEqual(80_000);
    expect(ms).toBeLessThanOrEqual(120_000);
  });

  it("caps at 120s", () => {
    expect(speechRecognizeTimeoutMs(20 * 32_000 * 60, 8000)).toBe(120_000);
  });
});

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

describe("ocrWithGoogleVision", () => {
  it("returns text from combined DOCUMENT+TEXT feature request", async () => {
    const fetchFn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          responses: [{ fullTextAnnotation: { text: "Seeddream 5.0 Pro" } }]
        }),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    const text = await ocrWithGoogleVision({
      apiKey: "test-key",
      imageBase64: Buffer.from("fake-image").toString("base64"),
      fetchFn
    });
    expect(text).toBe("Seeddream 5.0 Pro");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const mockFetch = fetchFn as unknown as { mock: { calls: Array<[string, RequestInit?]> } };
    const body = JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body || "{}")) as {
      requests?: Array<{ features?: Array<{ type?: string }>; imageContext?: { languageHints?: string[] } }>;
    };
    expect(body.requests?.[0]?.features?.map((f) => f.type)).toEqual([
      "DOCUMENT_TEXT_DETECTION",
      "TEXT_DETECTION"
    ]);
    expect(body.requests?.[0]?.imageContext?.languageHints).toContain("zh");
  });

  it("falls back to TEXT_DETECTION when earlier feature sets are empty", async () => {
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || "{}")) as {
        requests?: Array<{ features?: Array<{ type?: string }> }>;
      };
      const features = body.requests?.[0]?.features || [];
      if (features.length > 1 || features[0]?.type === "DOCUMENT_TEXT_DETECTION") {
        return new Response(JSON.stringify({ responses: [{}] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          responses: [{ textAnnotations: [{ description: "从前有一座山" }] }]
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const text = await ocrWithGoogleVision({
      apiKey: "test-key",
      imageBase64: Buffer.from("fake-image").toString("base64"),
      fetchFn
    });
    expect(text).toBe("从前有一座山");
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});
