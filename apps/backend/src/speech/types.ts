/** 长语音任务与 SSE 事件类型（中文注释：对外协议与内部状态）。 */

export const SPEECH_TASK_STATUSES = [
  "queued",
  "uploading",
  "normalizing",
  "segmenting",
  "processing",
  "partially_completed",
  "completed",
  "failed",
  "cancelled"
] as const;

export type SpeechTaskStatus = (typeof SPEECH_TASK_STATUSES)[number];

export const SPEECH_SEGMENT_STATUSES = [
  "pending",
  "recognizing",
  "recognized",
  "translating",
  "completed",
  "failed",
  "cancelled"
] as const;

export type SpeechSegmentStatus = (typeof SPEECH_SEGMENT_STATUSES)[number];

export type SpeechEventType =
  | "task.created"
  | "task.processing"
  | "audio.metadata"
  | "task.progress"
  | "transcript.segment"
  | "recognition.completed"
  | "translation.segment"
  | "segment.failed"
  | "task.completed"
  | "task.failed"
  | "task.cancelled"
  | "heartbeat";

export interface BaseSpeechEvent {
  eventId: string;
  taskId: string;
  sequence: number;
  timestamp: number;
}

export interface AudioSegmentDraft {
  id: string;
  taskId: string;
  index: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  filePath: string;
  storageUri?: string;
  status: SpeechSegmentStatus;
  retryCount: number;
}

export interface SegmentResult {
  segment: AudioSegmentDraft;
  sourceText: string;
  rawSourceText: string;
  confidence?: number;
}

export interface SpeechRecognitionOptions {
  languageCode: string;
  punctuation?: boolean;
  wordTimeOffsets?: boolean;
}

export interface SpeechRecognitionResult {
  text: string;
  confidence?: number;
}

export interface TranslationOptions {
  sourceLanguage: string;
  targetLanguage: string;
  glossaryId?: string;
}

export interface TranslationResult {
  text: string;
  detectedSourceLanguage?: string;
}

export interface TextMergeResult {
  appendText: string;
  duplicateText: string;
  confidence: number;
}
