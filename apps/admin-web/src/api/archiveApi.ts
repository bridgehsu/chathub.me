import { apiClient, type ApiClient } from "./apiClient.js";
import type { ArchivedMessageRow, RevisionRow } from "./types.js";

export interface ArchiveFilters {
  operator_user_id?: string;
  env_id?: string;
  chat_type?: "group" | "direct";
  direction?: "in" | "out";
  deleted?: boolean;
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}

export function listArchivedMessages(
  filters: ArchiveFilters = {},
  client: ApiClient = apiClient
) {
  const query: Record<string, string | number | undefined> = {
    ...filters,
    deleted: filters.deleted !== undefined ? String(filters.deleted) as unknown as string : undefined
  };
  return client.getEnvelope<ArchivedMessageRow[]>("/archive/messages", { query });
}

export function getArchivedMessage(
  id: string,
  client: ApiClient = apiClient
): Promise<ArchivedMessageRow> {
  return client.get<ArchivedMessageRow>(`/archive/messages/${id}`);
}

export function getMessageRevisions(
  id: string,
  client: ApiClient = apiClient
): Promise<RevisionRow[]> {
  return client.get<RevisionRow[]>(`/archive/messages/${id}/revisions`);
}
