/** 长语音任务 API 客户端（桌面端）。 */
import { apiClient } from "./apiClient.js";

export interface CreateSpeechTaskInput {
  file: Blob;
  filename?: string;
  messageId: string;
  conversationId: string;
  sourceLanguage: string;
  targetLanguage: string;
  accountEnvId?: string;
}

export interface CreateSpeechTaskResult {
  taskId: string;
  messageId: string;
  status: string;
  durationMs: number;
  streamUrl: string;
}

export interface SpeechTaskSnapshot {
  taskId: string;
  messageId: string;
  status: string;
  progress: number;
  sourceLanguage: string;
  targetLanguage: string;
  recognizedText: string;
  translatedText: string;
  durationMs: number;
  segmentCount: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  segments: Array<{
    index: number;
    startMs: number;
    endMs: number;
    sourceText: string;
    translatedText: string;
    status: string;
  }>;
}

export async function createSpeechTask(input: CreateSpeechTaskInput): Promise<CreateSpeechTaskResult> {
  const form = new FormData();
  form.append("file", input.file, input.filename || "voice.wav");
  form.append("messageId", input.messageId);
  form.append("conversationId", input.conversationId);
  form.append("sourceLanguage", input.sourceLanguage);
  form.append("targetLanguage", input.targetLanguage);
  if (input.accountEnvId) form.append("accountEnvId", input.accountEnvId);

  const token = apiClient.tokens.getAccess();
  const res = await fetch(`${apiClient.baseUrl}/speech/tasks`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: form
  });
  const json = (await res.json()) as { ok?: boolean; data?: CreateSpeechTaskResult; error?: string };
  if (!res.ok || !json.ok || !json.data) {
    throw new Error(json.error || `speech_task_create_failed_${res.status}`);
  }
  return json.data;
}

export function getSpeechTask(taskId: string): Promise<SpeechTaskSnapshot> {
  return apiClient.get<SpeechTaskSnapshot>(`/speech/tasks/${taskId}`);
}

export function cancelSpeechTask(taskId: string): Promise<{ taskId: string; status: string }> {
  return apiClient.post(`/speech/tasks/${taskId}/cancel`);
}

export function retrySpeechTask(taskId: string): Promise<{ taskId: string; status: string }> {
  return apiClient.post(`/speech/tasks/${taskId}/retry`);
}
