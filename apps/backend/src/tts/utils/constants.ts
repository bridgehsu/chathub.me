/** API Key 脱敏：sk_xxxx******xxxx */
export function maskApiKey(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 8) return "******";
  const head = trimmed.slice(0, 4);
  const tail = trimmed.slice(-4);
  return `${head}******${tail}`;
}

export const TTS_MAX_TEXT_LENGTH = 1000;
export const TTS_RATE_LIMIT_PER_MINUTE = 20;
export const TTS_PROVIDERS = ["elevenlabs"] as const;
export const TTS_LANGUAGES = ["zh", "en"] as const;
export const TTS_DEFAULT_OUTPUT_FORMAT = "mp3_44100_128";
export const TTS_DEFAULT_MODEL_ID = "eleven_multilingual_v2";
