import { apiClient, type ApiClient } from "./apiClient.js";
import type {
  ApiEnvelope,
  GlossaryTermRow,
  ProtectedTermRow,
  BlockedTermRow,
  TranslationQualityStats,
} from "./types.js";

// ── Glossary ──

export function getGlossaryTerms(
  query: { source_lang?: string; target_lang?: string; enabled?: boolean; page?: number } = {},
  client: ApiClient = apiClient
): Promise<ApiEnvelope<GlossaryTermRow[]>> {
  return client.getEnvelope<GlossaryTermRow[]>("/translation/glossary", {
    query: {
      ...(query.source_lang ? { source_lang: query.source_lang } : {}),
      ...(query.target_lang ? { target_lang: query.target_lang } : {}),
      ...(query.enabled !== undefined ? { enabled: query.enabled ? "true" : "false" } : {}),
      ...(query.page !== undefined ? { page: query.page } : {}),
    },
  });
}

export function createGlossaryTerm(
  input: {
    source_term: string;
    target_term: string;
    source_lang: string;
    target_lang: string;
    category?: string;
    priority?: number;
  },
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

export function disableGlossaryTerm(
  id: string,
  client: ApiClient = apiClient
): Promise<GlossaryTermRow> {
  return updateGlossaryTerm(id, { enabled: false }, client);
}

export function deleteGlossaryTerm(
  id: string,
  client: ApiClient = apiClient
): Promise<{ id: string; deleted: boolean }> {
  return client.del<{ id: string; deleted: boolean }>(
    `/translation/glossary/${encodeURIComponent(id)}`
  );
}

// ── Protected Terms ──

export function getProtectedTerms(
  query: { category?: string; enabled?: boolean; page?: number } = {},
  client: ApiClient = apiClient
): Promise<ApiEnvelope<ProtectedTermRow[]>> {
  return client.getEnvelope<ProtectedTermRow[]>("/translation/protected-terms", {
    query: {
      ...(query.category ? { category: query.category } : {}),
      ...(query.enabled !== undefined ? { enabled: query.enabled ? "true" : "false" } : {}),
      ...(query.page !== undefined ? { page: query.page } : {}),
    },
  });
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
  return client.patch<ProtectedTermRow>(
    `/translation/protected-terms/${encodeURIComponent(id)}`,
    input
  );
}

export function disableProtectedTerm(
  id: string,
  client: ApiClient = apiClient
): Promise<ProtectedTermRow> {
  return updateProtectedTerm(id, { enabled: false }, client);
}

export function deleteProtectedTerm(
  id: string,
  client: ApiClient = apiClient
): Promise<{ id: string; deleted: boolean }> {
  return client.del<{ id: string; deleted: boolean }>(
    `/translation/protected-terms/${encodeURIComponent(id)}`
  );
}

// ── Blocked Terms ──

export function getBlockedTerms(
  query: { severity?: string; enabled?: boolean; page?: number } = {},
  client: ApiClient = apiClient
): Promise<ApiEnvelope<BlockedTermRow[]>> {
  return client.getEnvelope<BlockedTermRow[]>("/translation/blocked-terms", {
    query: {
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.enabled !== undefined ? { enabled: query.enabled ? "true" : "false" } : {}),
      ...(query.page !== undefined ? { page: query.page } : {}),
    },
  });
}

export function createBlockedTerm(
  input: {
    term: string;
    match_type?: "exact" | "contains" | "regex";
    severity?: "low" | "medium" | "high";
  },
  client: ApiClient = apiClient
): Promise<BlockedTermRow> {
  return client.post<BlockedTermRow>("/translation/blocked-terms", input);
}

export function updateBlockedTerm(
  id: string,
  input: { severity?: "low" | "medium" | "high"; enabled?: boolean },
  client: ApiClient = apiClient
): Promise<BlockedTermRow> {
  return client.patch<BlockedTermRow>(
    `/translation/blocked-terms/${encodeURIComponent(id)}`,
    input
  );
}

export function disableBlockedTerm(
  id: string,
  client: ApiClient = apiClient
): Promise<BlockedTermRow> {
  return updateBlockedTerm(id, { enabled: false }, client);
}

export function deleteBlockedTerm(
  id: string,
  client: ApiClient = apiClient
): Promise<{ id: string; deleted: boolean }> {
  return client.del<{ id: string; deleted: boolean }>(
    `/translation/blocked-terms/${encodeURIComponent(id)}`
  );
}

// ── Quality Stats ──

export function getQualityStats(
  query: { date_from?: string; date_to?: string; provider?: string } = {},
  client: ApiClient = apiClient
): Promise<TranslationQualityStats> {
  return client.get<TranslationQualityStats>("/translation/quality-stats", { query });
}
