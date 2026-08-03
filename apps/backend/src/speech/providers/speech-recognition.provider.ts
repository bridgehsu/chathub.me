import type { AudioSegmentDraft, SpeechRecognitionOptions, SpeechRecognitionResult } from "../types.js";

export interface SpeechRecognitionProvider {
  recognize(segment: AudioSegmentDraft, options: SpeechRecognitionOptions): Promise<SpeechRecognitionResult>;
}
