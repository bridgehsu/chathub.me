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
    // 20s 片段：超时不宜过长，否则首段卡住时进度会长时间停在切片完成态
    const timeoutMs = Math.min(55_000, Math.max(25_000, Math.ceil(segment.durationMs * 2.5) + 8_000));
    const text = await sttWithGoogleSpeech({
      apiKey: this.apiKey,
      audioBase64: buf.toString("base64"),
      mimeType: "audio/wav",
      languageHint: options.languageCode === "auto" ? "zh-CN" : options.languageCode,
      timeoutMs,
      dispatcher: this.dispatcher
    });
    return { text: (text || "").trim() };
  }
}
