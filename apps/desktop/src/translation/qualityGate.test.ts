import { describe, it, expect, beforeEach } from "vitest";
import { ApiClient } from "../api/apiClient.js";
import { TokenStore } from "../api/tokenStore.js";
import { gateTranslatedText } from "./qualityGate.js";
import { invalidateRulesCache } from "./glossaryRules.js";

function makeClient(handler: (url: string, init?: RequestInit) => unknown) {
  const tokens = new TokenStore();
  tokens.set("access-a", "refresh-a");
  return new ApiClient({
    baseUrl: "http://test.local",
    tokens,
    fetchFn: async (input, init) => {
      const body = handler(String(input), init);
      return new Response(JSON.stringify({ ok: true, data: body }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });
}

beforeEach(() => {
  invalidateRulesCache();
});

describe("qualityGate — blocked terms", () => {
  it("命中黑名单：canAutoInsert=false，并上报 BLOCKED_TERM_DETECTED", async () => {
    const posted: unknown[] = [];
    const client = makeClient((url, init) => {
      if (url.includes("blocked-terms/rules")) {
        return [{ id: "b1", term: "scam", match_type: "contains", severity: "high", term_hash: "hash_scam_001" }];
      }
      if (url.includes("glossary/rules") || url.includes("protected-terms/rules")) return [];
      if (url.includes("quality-events") && init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return { id: "qe1", score: 0, quality_flags: ["BLOCKED_TERM_DETECTED"], no_chat_text_logged: true };
      }
      return [];
    });

    const out = await gateTranslatedText(
      {
        translatedText: "This is a scam offer",
        targetLang: "en",
        originalCharCount: 20,
        direction: "outbound_preview",
        provider: "google"
      },
      client
    );

    expect(out.blocked).toBe(true);
    expect(out.canAutoInsert).toBe(false);
    expect(out.displayResult.status).toBe("blocked_term_detected");
    expect(posted).toHaveLength(1);
    const event = posted[0] as { quality_flags: string[]; blocked_term_ids: string[]; no_chat_text_logged: boolean };
    expect(event.quality_flags).toContain("BLOCKED_TERM_DETECTED");
    expect(event.blocked_term_ids).toContain("hash_scam_001");
    expect(event.no_chat_text_logged).toBe(true);
    expect((posted[0] as { score: number }).score).toBeLessThan(70);
    expect(JSON.stringify(posted)).not.toMatch(/scam offer|This is/i);
  });

  it("未命中黑名单：可自动插入，且不上报质量事件", async () => {
    const posted: unknown[] = [];
    const client = makeClient((url, init) => {
      if (url.includes("blocked-terms/rules")) {
        return [{ id: "b1", term: "scam", match_type: "contains", severity: "high", term_hash: "hash_scam_001" }];
      }
      if (url.includes("glossary/rules") || url.includes("protected-terms/rules")) return [];
      if (url.includes("quality-events") && init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return { id: "qe1" };
      }
      return [];
    });

    const out = await gateTranslatedText(
      {
        translatedText: "Hello, nice to meet you",
        targetLang: "en",
        originalCharCount: 22,
        direction: "outbound_preview"
      },
      client
    );

    expect(out.blocked).toBe(false);
    expect(out.canAutoInsert).toBe(true);
    expect(posted).toHaveLength(0);
  });
});
