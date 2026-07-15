import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { TTSError } from "../provider/index.js";
import { outboundFetch } from "../../http/proxy.js";

export interface TtsVoiceOption {
  voice_id: string;
  voice_name: string;
  category: string | null;
}

/** 从 ElevenLabs 拉取可用人声列表（密钥仅服务端使用）。 */
export async function listElevenLabsVoices(apiKey: string): Promise<TtsVoiceOption[]> {
  const client = new ElevenLabsClient({ apiKey, fetch: outboundFetch });
  try {
    const response = await client.voices.getAll({ showLegacy: true });
    const voices = response.voices ?? [];
    return voices
      .filter((v) => Boolean(v.voiceId))
      .map((v) => ({
        voice_id: v.voiceId,
        voice_name: (v.name?.trim() || v.voiceId).slice(0, 128),
        category: v.category ?? null
      }))
      .sort((a, b) => a.voice_name.localeCompare(b.voice_name, "zh-CN"));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    if (lower.includes("401") || lower.includes("unauthorized") || lower.includes("invalid api key")) {
      throw new TTSError("ElevenLabs API Key 无效", "invalid_api_key", 401);
    }
    throw new TTSError("拉取 ElevenLabs 人声列表失败", "voice_list_failed", 502);
  }
}
