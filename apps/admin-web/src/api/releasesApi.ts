import { apiClient, type ApiClient } from "./apiClient.js";
import type { AppRelease, ReleaseArtifact } from "./types.js";
import type { ReleasePlatform } from "./releasePlatforms.js";
import { TokenStore } from "./tokenStore.js";

export function listReleases(
  filters: { platform?: ReleasePlatform; channel?: string } = {},
  client: ApiClient = apiClient
): Promise<AppRelease[]> {
  return client.get<AppRelease[]>("/releases", { query: filters });
}

export function listReleaseArtifacts(
  filters: { platform?: ReleasePlatform } = {},
  client: ApiClient = apiClient
): Promise<ReleaseArtifact[]> {
  return client.get<ReleaseArtifact[]>("/release-artifacts", { query: filters });
}

export interface UploadReleaseArtifactParams {
  file: File;
  platform: ReleasePlatform;
}

export async function uploadReleaseArtifact(params: UploadReleaseArtifactParams): Promise<ReleaseArtifact> {
  const form = new FormData();
  form.append("platform", params.platform);
  form.append("file", params.file, params.file.name);

  const tokens = apiClient.tokens as TokenStore;
  const access = tokens.getAccess();
  const baseUrl = apiClient.baseUrl;

  const res = await fetch(`${baseUrl}/release-artifacts/upload`, {
    method: "POST",
    headers: access ? { authorization: `Bearer ${access}` } : {},
    body: form
  });

  const json = await res.json() as {
    ok: boolean;
    data?: ReleaseArtifact;
    error?: string;
    message?: string;
  };
  if (!res.ok || !json.ok || !json.data) {
    throw new Error(json.message ?? json.error ?? "上传失败");
  }
  return json.data;
}

export interface PublishReleaseReq {
  platform: ReleasePlatform;
  version: string;
  artifact_id: string;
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

/** 仅已回滚版本可删 */
export function deleteRelease(
  id: string,
  client: ApiClient = apiClient
): Promise<{ id: string }> {
  return client.del<{ id: string }>(`/releases/${id}`);
}

/** 仅未被版本关联的安装包可删 */
export function deleteReleaseArtifact(
  id: string,
  client: ApiClient = apiClient
): Promise<{ id: string }> {
  return client.del<{ id: string }>(`/release-artifacts/${id}`);
}
