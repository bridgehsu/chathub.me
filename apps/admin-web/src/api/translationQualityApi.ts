import { apiClient, type ApiClient } from "./apiClient.js";
import type {
  ApiEnvelope,
  GlossaryTermRow,
  ProtectedTermRow,
  BlockedTermRow,
  TranslationQualityStats
} from "./types.js";

// ── Glossary ──

export function getGlossaryTerms(
  query: { source_lang?: string; target_lang?: string; page?: number } = {},
  client: ApiClient = apiClient
): Promise<ApiEnvelope<GlossaryTermRow[]>> {
  return client.getEnvelope<GlossaryTermRow[]>("/translation/glossary", { query });
}

export function createGlossaryTerm(
  input: { source_term: string; target_term: string; source_lang: string; target_lang: string; category?: string; priority?: number },
  client: ApiClient = apiClient
): Promise<GlossaryTermRow> {
  return client.post<GlossaryTermRow>("/translation/glossary", input);
}

export function updateGlossaryTerm(
  id: string,
  input: { target_term?: string; category?: string; priority?: number; enabled?: boolean },
  client: ApiClient = apiClient
): Promise<GlossaryTermRow> {
  return client.patch<GlossaryTermRow>(`/translation/glossary/${encodeURIComponent(id)}`, input);
}

export function disableGlossaryTerm(id: string, client: ApiClient = apiClient): Promise<{ id: string; disabled: boolean }> {
  return client.del<{ id: string; disabled: boolean }>(`/translation/glossary/${encodeURIComponent(id)}`);
}

// ── Protected Terms ──

export function getProtectedTerms(
  query: { category?: string; page?: number } = {},
  client: ApiClient = apiClient
): Promise<ApiEnvelope<ProtectedTermRow[]>> {
  return client.getEnvelope<ProtectedTermRow[]>("/translation/protected-terms", { query });
}

export function createProtectedTerm(
  input: { term: string; match_type?: "exact" | "contains" | "regex"; category?: string },
  client: ApiClient = apiClient
): Promise<ProtectedTermRow> {
  return client.post<ProtectedTermRow>("/translation/protected-terms", input);
}

export function updateProtectedTerm(
  id: string,
  input: { category?: string; enabled?: boolean },
  client: ApiClient = apiClient
): Promise<ProtectedTermRow> {
  return client.patch<ProtectedTermRow>(`/translation/protected-terms/${encodeURIComponent(id)}`, input);
}

export function disableProtectedTerm(id: string, client: ApiClient = apiClient): Promise<{ id: string; disabled: boolean }> {
  return client.del<{ id: string; disabled: boolean }>(`/translation/protected-terms/${encodeURIComponent(id)}`);
}

// ── Blocked Terms ──

export function getBlockedTerms(
  query: { severity?: string; page?: number } = {},
  client: ApiClient = apiClient
): Promise<ApiEnvelope<BlockedTermRow[]>> {
  return client.getEnvelope<BlockedTermRow[]>("/translation/blocked-terms", { query });
}

export function createBlockedTerm(
  input: { term: string; match_type?: "exact" | "contains" | "regex"; severity?: "low" | "medium" | "high" },
  client: ApiClient = apiClient
): Promise<BlockedTermRow> {
  return client.post<BlockedTermRow>("/translation/blocked-terms", input);
}

export function updateBlockedTerm(
  id: string,
  input: { severity?: "low" | "medium" | "high"; enabled?: boolean },
  client: ApiClient = apiClient
): Promise<BlockedTermRow> {
  return client.patch<BlockedTermRow>(`/translation/blocked-terms/${encodeURIComponent(id)}`, input);
}

export function disableBlockedTerm(id: string, client: ApiClient = apiClient): Promise<{ id: string; disabled: boolean }> {
  return client.del<{ id: string; disabled: boolean }>(`/translation/blocked-terms/${encodeURIComponent(id)}`);
}

// ── Quality Stats ──

export function getQualityStats(
  query: { date_from?: string; date_to?: string; provider?: string } = {},
  client: ApiClient = apiClient
): Promise<TranslationQualityStats> {
  return client.get<TranslationQualityStats>("/translation/quality-stats", { query });
}
