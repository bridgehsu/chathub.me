/** TTS 统一 Provider 抽象；后续可扩展 OpenAI / Azure / 腾讯云等。 */
export interface TTSOptions {
  modelId: string;
  voiceId: string;
  language: "zh" | "en";
  stability: number;
  similarityBoost: number;
  style: number;
  speed: number;
  useSpeakerBoost: boolean;
  outputFormat: string;
}

export interface TTSProviderResult {
  buffer: Buffer;
  mimeType: string;
  fileExtension: string;
}

export interface TTSProvider {
  readonly name: string;
  synthesize(text: string, options: TTSOptions): Promise<TTSProviderResult>;
}

export class TTSError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode = 502
  ) {
    super(message);
    this.name = "TTSError";
  }
}
