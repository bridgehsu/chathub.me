/*
 * 翻译质量事件上报（metadata-only）。
 * 仅上报 score / flags / term hash，绝不上传聊天原文或译文正文。
 */
import { apiClient, type ApiClient } from "./apiClient.js";

export interface QualityEventInput {
  provider: string;
  direction: "inbound" | "outbound_preview";
  source_lang?: string;
  target_lang: string;
  message_fingerprint_hash?: string;
  conversation_fingerprint_hash?: string;
  score: number;
  quality_flags: string[];
  blocked_term_ids?: string[];
  protected_term_missing_ids?: string[];
}

export function reportTranslationQualityEvent(
  input: QualityEventInput,
  client: ApiClient = apiClient
): Promise<{ id: string; score: number; quality_flags: string[]; no_chat_text_logged: true }> {
  return client.post("/translation/quality-events", {
    ...input,
    blocked_term_ids: input.blocked_term_ids ?? [],
    protected_term_missing_ids: input.protected_term_missing_ids ?? [],
    no_chat_text_logged: true as const
  });
}
