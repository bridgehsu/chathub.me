/*
 * 管理端翻译调用：与桌面端一致走 POST /translate/received（source_lang=auto 自动检测）。
 */
import { apiClient, type ApiClient } from "./apiClient.js";

export interface TranslateReceivedInput {
  redacted_text: string;
  target_lang: string;
  source_lang?: string;
  fallback_provider?: "mock" | "none";
  retry_count_limit?: number;
  direction?: "inbound" | "outbound_preview";
  platform?: "whatsapp" | "desktop";
}

export interface TranslateReceivedResult {
  translated_text: string;
  target_lang: string;
  detected_source_lang: string | null;
  no_sensitive_original_restored: boolean;
  retry_count?: number;
  fallback_used?: boolean;
  cache_hit?: boolean;
}

export function translateReceived(
  input: TranslateReceivedInput,
  client: ApiClient = apiClient
): Promise<TranslateReceivedResult> {
  return client.post<TranslateReceivedResult>("/translate/received", input);
}

/** 与桌面端翻译面板「接收语言」一致，并含发送侧日语选项。 */
export const ARCHIVE_EXPORT_TARGET_LANGS = [
  { value: "zh-cn", label: "简体中文" },
  { value: "en", label: "英语" },
  { value: "ms", label: "马来语" },
  { value: "id", label: "印尼语" },
  { value: "ja", label: "日语" },
] as const;
