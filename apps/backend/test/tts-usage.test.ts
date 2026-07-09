import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fetchElevenLabsPlatformUsage } from "../src/tts/service/usage.service.js";

describe("fetchElevenLabsPlatformUsage", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.stubGlobal("fetch", originalFetch);
  });

  it("maps subscription response to platform usage dto", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        tier: "free",
        status: "free",
        character_count: 149,
        character_limit: 10000,
        next_character_count_reset_unix: 1738356858
      })
    } as Response);

    const usage = await fetchElevenLabsPlatformUsage("test-key");
    expect(usage.tier).toBe("free");
    expect(usage.character_count).toBe(149);
    expect(usage.character_limit).toBe(10000);
    expect(usage.characters_remaining).toBe(9851);
    expect(usage.usage_percent).toBe(1);
    expect(usage.next_reset_at).toBe(new Date(1738356858 * 1000).toISOString());
  });

  it("throws invalid_api_key on 401", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => "invalid api key"
    } as Response);

    await expect(fetchElevenLabsPlatformUsage("bad-key")).rejects.toMatchObject({
      code: "invalid_api_key"
    });
  });
});
