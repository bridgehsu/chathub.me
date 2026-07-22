// Desktop glossary rule cache (MVP5.6).
//
// Fetches glossary / protected / blocked rules from the backend and caches them
// locally. No raw chat text enters or leaves this module. The rules themselves
// are configuration values (brand names, product names etc.) — they are
// NOT stored chat content.
//
// DLP / sensitive detection always takes priority: isSensitiveAsTerm must be
// checked before applying any protected term.

import { apiClient, type ApiClient } from "../api/apiClient.js";
import type { ProtectedTermRule, GlossaryTermRule, BlockedTermPattern } from "@hx/translation-core";

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

interface RulesCache {
  glossary: GlossaryTermRule[];
  protectedTerms: ProtectedTermRule[];
  blockedTerms: BlockedTermPattern[];
  fetchedAt: number;
}

let rulesCache: RulesCache | null = null;

interface GlossaryApiRow { id: string; source_term: string; target_term: string; source_lang: string; target_lang: string; category: string; priority: number }
interface ProtectedApiRow { id: string; term: string; match_type: "exact" | "contains" | "regex"; category: string }
interface BlockedApiRow { id: string; term: string; match_type: "exact" | "contains" | "regex"; severity: string; term_hash: string }

export async function fetchGlossaryRules(client: ApiClient = apiClient): Promise<RulesCache> {
  const now = Date.now();
  if (rulesCache && now - rulesCache.fetchedAt < CACHE_TTL_MS) {
    return rulesCache;
  }

  const [glossaryRows, protectedRows, blockedRows] = await Promise.all([
    client.get<GlossaryApiRow[]>("/translation/glossary/rules"),
    client.get<ProtectedApiRow[]>("/translation/protected-terms/rules"),
    client.get<BlockedApiRow[]>("/translation/blocked-terms/rules")
  ]);

  rulesCache = {
    glossary: (glossaryRows ?? []).map((r): GlossaryTermRule => ({
      id: r.id,
      sourceTerm: r.source_term,
      targetTerm: r.target_term,
      sourceLang: r.source_lang,
      targetLang: r.target_lang,
      priority: r.priority
    })),
    protectedTerms: (protectedRows ?? []).map((r): ProtectedTermRule => ({
      id: r.id,
      term: r.term,
      matchType: r.match_type,
      category: r.category
    })),
    blockedTerms: (blockedRows ?? []).map((r): BlockedTermPattern => ({
      id: r.id,
      term: r.term,
      matchType: r.match_type,
      severity: r.severity,
      termHash: r.term_hash
    })),
    fetchedAt: now
  };

  return rulesCache;
}

export function invalidateRulesCache(): void {
  rulesCache = null;
}

export function getCachedRules(): RulesCache | null {
  return rulesCache;
}

/** 用于翻译本地缓存失效：规则变更后旧译文不得继续命中。 */
export function getRulesFingerprint(rules: RulesCache | null = rulesCache): string {
  if (!rules) return "norules";
  const parts = [
    ...rules.protectedTerms.map((r) => `p:${r.id}:${r.term}:${r.matchType}`),
    ...rules.blockedTerms.map((r) => `b:${r.id}:${r.termHash}`),
    ...rules.glossary.map((r) => `g:${r.id}:${r.sourceTerm}:${r.targetTerm}`)
  ];
  let h = 5381;
  const raw = parts.sort().join("|");
  for (let i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0;
  return ("00000000" + h.toString(16)).slice(-8);
}
