import { apiClient, type ApiClient } from "./apiClient.js";
import type { AppRelease } from "./types.js";

export function listReleases(
  filters: { platform?: "mac" | "win"; channel?: string } = {},
  client: ApiClient = apiClient
): Promise<AppRelease[]> {
  return client.get<AppRelease[]>("/releases", { query: filters });
}

export interface PublishReleaseReq {
  platform: "mac" | "win";
  version: string;
  download_url: string;
  sha256: string;
  file_size?: number;
  mandatory: boolean;
  min_supported_version?: string;
  release_notes?: string;
}

export function publishRelease(
  body: PublishReleaseReq,
  client: ApiClient = apiClient
): Promise<AppRelease> {
  return client.post<AppRelease>("/releases", body);
}

export function rollbackRelease(
  id: string,
  client: ApiClient = apiClient
): Promise<AppRelease> {
  return client.post<AppRelease>(`/releases/${id}/rollback`);
}
