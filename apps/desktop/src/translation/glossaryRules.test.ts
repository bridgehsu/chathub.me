import { describe, it, expect, beforeEach } from "vitest";
import { ApiClient } from "../api/apiClient.js";
import { TokenStore } from "../api/tokenStore.js";
import { fetchGlossaryRules, invalidateRulesCache, getCachedRules, syncTranslationRulesFromBackend, resetTranslationRulesSyncState } from "./glossaryRules.js";

function makeDesktopClient(handler: (url: string) => unknown) {
  const fetchFn = async (input: string): Promise<Response> => {
    const body = handler(input);
    return new Response(JSON.stringify({ ok: true, data: body }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
  const tokens = new TokenStore();
  return new ApiClient({ baseUrl: "http://test.local", fetchFn, tokens });
}

const GLOSSARY_ROW = { id: "g1", source_term: "invoice", target_term: "发票", source_lang: "en", target_lang: "zh-cn", category: "finance", priority: 10 };
const PROTECTED_ROW = { id: "p1", term: "HX-Brand", match_type: "exact" as const, category: "brand" };
const BLOCKED_ROW = { id: "b1", term: "scam", match_type: "contains" as const, severity: "high", term_hash: "bh123" };

beforeEach(() => {
  resetTranslationRulesSyncState();
});

describe("MVP5.6 Desktop — glossaryRules", () => {
  it("1. fetchGlossaryRules 返回映射后的 glossary/protected/blocked 规则", async () => {
    const client = makeDesktopClient((url) => {
      if (url.includes("glossary/rules")) return [GLOSSARY_ROW];
      if (url.includes("protected-terms/rules")) return [PROTECTED_ROW];
      if (url.includes("blocked-terms/rules")) return [BLOCKED_ROW];
      return [];
    });

    const rules = await fetchGlossaryRules(client);
    expect(rules.glossary).toHaveLength(1);
    expect(rules.glossary[0].sourceTerm).toBe("invoice");
    expect(rules.glossary[0].targetTerm).toBe("发票");
    expect(rules.protectedTerms).toHaveLength(1);
    expect(rules.protectedTerms[0].term).toBe("HX-Brand");
    expect(rules.blockedTerms).toHaveLength(1);
    expect(rules.blockedTerms[0].term).toBe("scam");
    expect(rules.blockedTerms[0].termHash).toBe("bh123");
  });

  it("2. 第二次调用命中缓存（不重新 fetch）", async () => {
    let callCount = 0;
    const client = makeDesktopClient((url) => {
      if (url.includes("glossary/rules")) { callCount++; return [GLOSSARY_ROW]; }
      if (url.includes("protected-terms/rules")) return [PROTECTED_ROW];
      if (url.includes("blocked-terms/rules")) return [BLOCKED_ROW];
      return [];
    });

    await fetchGlossaryRules(client);
    const firstCount = callCount;
    await fetchGlossaryRules(client);
    expect(callCount).toBe(firstCount); // no additional calls
  });

  it("3. invalidateRulesCache 使缓存失效，下次重新 fetch", async () => {
    let callCount = 0;
    const client = makeDesktopClient((url) => {
      if (url.includes("glossary/rules")) { callCount++; return [GLOSSARY_ROW]; }
      if (url.includes("protected-terms/rules")) return [];
      if (url.includes("blocked-terms/rules")) return [];
      return [];
    });

    await fetchGlossaryRules(client);
    invalidateRulesCache();
    expect(getCachedRules()).toBeNull();
    await fetchGlossaryRules(client);
    expect(callCount).toBe(2);
  });

  it("4. getCachedRules 在 fetch 前返回 null", () => {
    expect(getCachedRules()).toBeNull();
  });

  it("5. getCachedRules 在 fetch 后返回非 null 缓存", async () => {
    const client = makeDesktopClient((url) => {
      if (url.includes("glossary/rules")) return [GLOSSARY_ROW];
      if (url.includes("protected-terms/rules")) return [PROTECTED_ROW];
      if (url.includes("blocked-terms/rules")) return [BLOCKED_ROW];
      return [];
    });

    await fetchGlossaryRules(client);
    const cached = getCachedRules();
    expect(cached).not.toBeNull();
    expect(cached!.glossary).toHaveLength(1);
  });

  it("6. syncTranslationRulesFromBackend 强制刷新并检测变更", async () => {
    let glossaryCalls = 0;
    const client = makeDesktopClient((url) => {
      if (url.includes("glossary/rules")) {
        glossaryCalls += 1;
        return glossaryCalls === 1 ? [GLOSSARY_ROW] : [{ ...GLOSSARY_ROW, target_term: "发票-新" }];
      }
      if (url.includes("protected-terms/rules")) return [PROTECTED_ROW];
      if (url.includes("blocked-terms/rules")) return [BLOCKED_ROW];
      return [];
    });

    const first = await syncTranslationRulesFromBackend(client);
    expect(first.changed).toBe(true);
    expect(glossaryCalls).toBe(1);
    const second = await syncTranslationRulesFromBackend(client);
    expect(second.changed).toBe(true);
    expect(glossaryCalls).toBe(2);
    const third = await syncTranslationRulesFromBackend(client);
    expect(third.changed).toBe(false);
    expect(glossaryCalls).toBe(3);
  });
});
