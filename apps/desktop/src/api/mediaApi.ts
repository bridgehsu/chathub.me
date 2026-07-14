import { apiClient } from "./apiClient.js";
import type { MediaFile, MediaFileType, MediaFileUrl, MediaPagination } from "./types.js";

export interface ListMediaFilesParams {
  type?: MediaFileType;
  keyword?: string;
  page?: number;
  page_size?: number;
}

export interface ListMediaFilesResult {
  data: MediaFile[];
  pagination: MediaPagination;
}

export async function listMediaFiles(params: ListMediaFilesParams = {}): Promise<ListMediaFilesResult> {
  const env = await apiClient.getEnvelope<MediaFile[]>("/media-files", {
    query: {
      type: params.type,
      keyword: params.keyword,
      page: params.page,
      page_size: params.page_size
    }
  });
  return {
    data: env.data ?? [],
    pagination: env.pagination ?? { page: 1, page_size: 20, returned: 0, total: 0 }
  };
}

export function getMediaFileUrl(id: string): Promise<MediaFileUrl> {
  return apiClient.get<MediaFileUrl>(`/media-files/${encodeURIComponent(id)}/url`);
}

export function fetchMediaFileContent(id: string): Promise<Blob> {
  return apiClient.fetchBlob(`/media-files/${encodeURIComponent(id)}/content`);
}

export async function fetchMediaFileText(id: string): Promise<string> {
  const blob = await fetchMediaFileContent(id);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // 与后台一致：UTF-8 优先，失败再按 GB18030（兼容旧 ANSI txt）
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gb18030").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}
