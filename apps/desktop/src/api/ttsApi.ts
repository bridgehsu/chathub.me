import { apiClient, type ApiClient } from "./apiClient.js";

export type TtsLanguage = "zh" | "en";

export interface TtsTemplateOption {
  id: string;
  template_name: string;
  provider: string;
  model_id: string;
  voice_id: string;
  voice_name: string;
  language: TtsLanguage;
  stability: number;
  similarity_boost: number;
  style: number;
  speed: number;
  output_format: string;
}

export interface TtsGenerateResult {
  success: boolean;
  audioUrl: string | null;
  duration: number | null;
  size: number | null;
  messageId: string | null;
  autoSend?: boolean;
  pendingDesktopSend?: boolean;
}

export interface TtsGenerateInput {
  templateId: string;
  language: TtsLanguage;
  text: string;
  chatId?: string;
  autoSend?: boolean;
}

export function listTtsTemplates(client: ApiClient = apiClient): Promise<TtsTemplateOption[]> {
  return client.get<TtsTemplateOption[]>("/tts/templates");
}

export function generateTts(input: TtsGenerateInput, client: ApiClient = apiClient): Promise<TtsGenerateResult> {
  return client.post<TtsGenerateResult>("/tts/generate", input);
}
