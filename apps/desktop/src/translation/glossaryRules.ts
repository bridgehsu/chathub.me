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

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes（主动 sync 会 force 刷新，TTL 仅作兜底）
/** 管理端改保护词/黑名单后，桌面轮询拉取间隔 */
export const TRANSLATION_RULES_SYNC_MS = 15_000;

interface RulesCache {
  glossary: GlossaryTermRule[];
  protectedTerms: ProtectedTermRule[];
  blockedTerms: BlockedTermPattern[];
  fetchedAt: number;
}

let rulesCache: RulesCache | null = null;
let lastSyncedRulesFingerprint = "norules";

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

/** 登出或单测重置同步指纹，避免跨会话误判「未变更」。 */
export function resetTranslationRulesSyncState(): void {
  rulesCache = null;
  lastSyncedRulesFingerprint = "norules";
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

/**
 * 强制拉取最新保护词/黑名单/术语表，并在变更时把黑名单注入 WA/TG 页。
 * 供桌面端定时同步；不依赖用户点刷新或触发翻译。
 */
export async function syncTranslationRulesFromBackend(
  client: ApiClient = apiClient
): Promise<{ fingerprint: string; changed: boolean; blocked_count: number }> {
  invalidateRulesCache();
  const rules = await fetchGlossaryRules(client);
  const fingerprint = getRulesFingerprint(rules);
  const changed = fingerprint !== lastSyncedRulesFingerprint;
  lastSyncedRulesFingerprint = fingerprint;
  if (changed && typeof window !== "undefined") {
    const payload = {
      terms: rules.blockedTerms.map((t) => ({
        term: t.term,
        match_type: t.matchType,
        term_hash: t.termHash
      }))
    };
    const bridges = [window.hx?.wa?.translation, window.hx?.tg?.translation].filter(Boolean);
    await Promise.all(
      bridges.map(async (bridge) => {
        try {
          await bridge?.configureBlockedTerms?.(payload);
        } catch {
          /* 某一端视图未就绪时忽略 */
        }
      })
    );
  }
  return { fingerprint, changed, blocked_count: rules.blockedTerms.length };
}
