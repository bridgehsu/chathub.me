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
  is_voice_clone?: boolean;
  is_personal?: boolean;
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

export interface TtsVoiceCloneResult {
  clone_id: string;
  template_id: string;
  template_name: string;
  voice_id: string;
  voice_name: string;
  language: TtsLanguage;
}

export interface TtsVoiceCloneRecord {
  id: string;
  voice_name: string;
  voice_id: string | null;
  language: TtsLanguage;
  status: string;
  error_message: string | null;
  sample_count: number;
  template_id: string | null;
  template_name: string | null;
  created_at: string;
}

export function listTtsVoiceClones(client: ApiClient = apiClient): Promise<TtsVoiceCloneRecord[]> {
  return client.get<TtsVoiceCloneRecord[]>("/tts/voice-clones");
}

export function cloneTtsVoice(input: {
  voiceName: string;
  language: TtsLanguage;
  consentConfirmed: boolean;
  durationSec: number;
  samples: File[];
}, client: ApiClient = apiClient): Promise<TtsVoiceCloneResult> {
  const form = new FormData();
  form.append("voice_name", input.voiceName);
  form.append("language", input.language);
  form.append("consent_confirmed", input.consentConfirmed ? "true" : "false");
  form.append("duration_sec", String(input.durationSec));
  for (const file of input.samples) {
    form.append("files", file, file.name);
  }
  return client.postForm<TtsVoiceCloneResult>("/tts/voice-clone", form);
}
