import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { TTSProvider, TTSOptions, TTSProviderResult, TTSError } from "./TTSProvider.js";
import { outboundFetch } from "../../http/proxy.js";

/** 将 ReadableStream 转为 Buffer */
async function streamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

function extractElevenLabsDetail(err: unknown): { code?: string; message?: string; statusCode?: number } {
  const e = err as { statusCode?: number; body?: { detail?: { code?: string; message?: string } } };
  const detail = e.body?.detail;
  return {
    statusCode: e.statusCode,
    code: detail?.code,
    message: detail?.message
  };
}

function mapElevenLabsError(err: unknown): TTSError {
  const detail = extractElevenLabsDetail(err);
  const msg = err instanceof Error ? err.message : String(err);
  const lower = `${msg} ${detail.message ?? ""} ${detail.code ?? ""}`.toLowerCase();

  if (detail.code === "paid_plan_required" || lower.includes("paid_plan_required") || lower.includes("upgrade your subscription")) {
    return new TTSError(
      detail.message ?? "免费账号无法通过 API 使用该人声，请升级 ElevenLabs 套餐或改用 premade 人声",
      "paid_plan_required",
      402
    );
  }
  if (lower.includes("401") || lower.includes("invalid api key") || lower.includes("unauthorized")) {
    return new TTSError("ElevenLabs API Key 无效", "invalid_api_key", 401);
  }
  if (lower.includes("quota") || lower.includes("credit") || detail.statusCode === 402) {
    return new TTSError(detail.message ?? "ElevenLabs 额度不足", "insufficient_credits", 402);
  }
  if (lower.includes("voice") && lower.includes("not found")) {
    return new TTSError("voiceId 不存在", "voice_not_found", 404);
  }
  if (lower.includes("model")) {
    return new TTSError("modelId 不支持", "model_not_supported", 400);
  }
  if (lower.includes("timeout") || lower.includes("timed out")) {
    return new TTSError("ElevenLabs 接口超时", "provider_timeout", 504);
  }
  if (detail.message) {
    return new TTSError(detail.message, detail.code ?? "provider_error", detail.statusCode ?? 502);
  }
  return new TTSError("ElevenLabs 合成失败", "provider_error", 502);
}

/** ElevenLabs 文字转语音 Provider（仅服务端调用，密钥不出后端）。 */
export class ElevenLabsProvider implements TTSProvider {
  readonly name = "elevenlabs";

  constructor(private readonly apiKey: string) {}

  async synthesize(text: string, options: TTSOptions): Promise<TTSProviderResult> {
    const client = new ElevenLabsClient({ apiKey: this.apiKey, fetch: outboundFetch });
    try {
      const response = await client.textToSpeech.convert(options.voiceId, {
        text,
        modelId: options.modelId,
        outputFormat: options.outputFormat as "mp3_44100_128",
        voiceSettings: {
          stability: options.stability,
          similarityBoost: options.similarityBoost,
          style: options.style,
          speed: options.speed,
          useSpeakerBoost: options.useSpeakerBoost
        }
      });
      const buffer = await streamToBuffer(await response);
      return {
        buffer,
        mimeType: "audio/mpeg",
        fileExtension: "mp3"
      };
    } catch (err) {
      throw mapElevenLabsError(err);
    }
  }
}

export function createTtsProvider(provider: string, apiKey: string): TTSProvider {
  if (provider === "elevenlabs") return new ElevenLabsProvider(apiKey);
  throw new TTSError(`不支持的 TTS Provider: ${provider}`, "unsupported_provider", 400);
}
