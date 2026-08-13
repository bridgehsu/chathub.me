import { apiClient, type ApiClient } from "./apiClient.js";
import type { MediaFile, MediaFileUrl, MediaSizeConfig } from "./types.js";
import type { TokenStore } from "./tokenStore.js";

export interface ListMediaFilesParams {
  type?: string;
  keyword?: string;
  page?: number;
  page_size?: number;
}

export interface ListMediaFilesResult {
  data: MediaFile[];
  pagination: { page: number; page_size: number; returned: number; total: number };
}

export async function listMediaFiles(
  params: ListMediaFilesParams = {},
  client: ApiClient = apiClient
): Promise<ListMediaFilesResult> {
  const env = await client.getEnvelope<MediaFile[]>("/media-files", {
    query: {
      type: params.type,
      keyword: params.keyword,
      page: params.page,
      page_size: params.page_size,
    },
  });
  return {
    data: env.data ?? [],
    pagination: (env as unknown as { pagination: ListMediaFilesResult["pagination"] })
      .pagination ?? { page: 1, page_size: 10, returned: 0, total: 0 },
  };
}

export interface UploadMediaFileParams {
  file: File;
  accessMode: "public" | "presigned";
  remark?: string;
  /** txt 按换行拆分为多条文字素材 */
  splitTextLines?: boolean;
  /** 批量标注来源（默认取文件名） */
  sourceLabel?: string;
}

export interface UploadMediaFileResult {
  file?: MediaFile;
  files?: MediaFile[];
  batch?: boolean;
  total?: number;
}

/** 上传文件（multipart），直接用 fetch 发送 FormData，不经过 apiClient（不支持 FormData）*/
export async function uploadMediaFile(
  params: UploadMediaFileParams
): Promise<UploadMediaFileResult> {
  const form = new FormData();
  form.append("file", params.file, params.file.name);
  form.append("access_mode", params.accessMode);
  if (params.remark) form.append("remark", params.remark);
  if (params.splitTextLines) form.append("split_text_lines", "true");
  if (params.sourceLabel) form.append("source_label", params.sourceLabel);

  const tokens = apiClient.tokens as TokenStore;
  const access = tokens.getAccess();
  const baseUrl = apiClient.baseUrl;

  const res = await fetch(`${baseUrl}/media-files/upload`, {
    method: "POST",
    headers: access ? { authorization: `Bearer ${access}` } : {},
    body: form,
  });

  const json = (await res.json()) as {
    ok: boolean;
    data?: MediaFile | MediaFile[];
    batch?: boolean;
    total?: number;
    error?: string;
    message?: string;
  };
  if (!res.ok || !json.ok) {
    throw new Error(json.message ?? json.error ?? "上传失败");
  }

  if (json.batch && Array.isArray(json.data)) {
    return { files: json.data, batch: true, total: json.total ?? json.data.length };
  }
  return { file: json.data as MediaFile };
}

export interface PatchMediaFileParams {
  name?: string;
  remark?: string | null;
  access_mode?: "public" | "presigned";
  /** 文字素材正文（覆写 MinIO 中的 txt） */
  content?: string;
}

export async function fetchMediaFileText(
  id: string,
  client: ApiClient = apiClient
): Promise<string> {
  const blob = await client.fetchBlob(`/media-files/${encodeURIComponent(id)}/content`);
  const { readFileAsDecodedText } = await import("../textEncoding.js");
  return readFileAsDecodedText(blob);
}

export function patchMediaFile(
  id: string,
  body: PatchMediaFileParams,
  client: ApiClient = apiClient
): Promise<MediaFile> {
  return client.patch<MediaFile>(`/media-files/${id}`, body);
}

export function deleteMediaFile(id: string, client: ApiClient = apiClient): Promise<void> {
  return client.del(`/media-files/${id}`);
}

export function getMediaFileUrl(id: string, client: ApiClient = apiClient): Promise<MediaFileUrl> {
  return client.get<MediaFileUrl>(`/media-files/${id}/url`);
}

export function getSizeConfig(client: ApiClient = apiClient): Promise<MediaSizeConfig> {
  return client.get<MediaSizeConfig>("/media-files/size-config");
}

export function updateSizeConfig(
  body: Partial<MediaSizeConfig>,
  client: ApiClient = apiClient
): Promise<void> {
  return client.put("/media-files/size-config", body);
}
