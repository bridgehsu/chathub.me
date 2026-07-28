import { readFile } from "node:fs/promises";
import type { Dispatcher } from "undici";
import { sttWithGoogleSpeech } from "../../translation/media-google.js";
import type { AudioSegmentDraft, SpeechRecognitionOptions, SpeechRecognitionResult } from "../types.js";
import type { SpeechRecognitionProvider } from "./speech-recognition.provider.js";

/** Google 短语音 recognize：每个片段 ≤30s，复用现有 STT 实现。 */
export class GoogleSpeechProvider implements SpeechRecognitionProvider {
  constructor(
    private readonly apiKey: string,
    private readonly dispatcher?: Dispatcher
  ) {}

  async recognize(segment: AudioSegmentDraft, options: SpeechRecognitionOptions): Promise<SpeechRecognitionResult> {
    const buf = await readFile(segment.filePath);
    const text = await sttWithGoogleSpeech({
      apiKey: this.apiKey,
      audioBase64: buf.toString("base64"),
      mimeType: "audio/wav",
      languageHint: options.languageCode,
      timeoutMs: 90_000,
      dispatcher: this.dispatcher
    });
    return { text: (text || "").trim() };
  }
}
