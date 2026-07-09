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

export type TtsLanguage = (typeof TTS_LANGUAGES)[number];
export type TtsTemplateKind = "premade" | "voice_clone";

/** 模板创建时的默认合成参数（按模板类型 + 语言区分） */
export interface TtsSynthesisProfile {
  stability: number;
  similarity_boost: number;
  style: number;
  speed: number;
  use_speaker_boost: boolean;
}

const TTS_SYNTHESIS_PROFILES: Record<TtsTemplateKind, Record<TtsLanguage, TtsSynthesisProfile>> = {
  /** 后台手动配置的 premade / library 人声模板 */
  premade: {
    zh: { stability: 0.55, similarity_boost: 0.78, style: 0, speed: 1, use_speaker_boost: true },
    en: { stability: 0.5, similarity_boost: 0.75, style: 0, speed: 1, use_speaker_boost: true }
  },
  /** 客户端录制克隆专属模板 */
  voice_clone: {
    zh: { stability: 0.75, similarity_boost: 0.9, style: 0, speed: 1, use_speaker_boost: false },
    en: { stability: 0.7, similarity_boost: 0.85, style: 0, speed: 1, use_speaker_boost: true }
  }
};

export function ttsSynthesisProfile(kind: TtsTemplateKind, language: TtsLanguage): TtsSynthesisProfile {
  return TTS_SYNTHESIS_PROFILES[kind][language];
}

export function ttsSpeakerBoostForTemplate(isVoiceClone: boolean, language: string): boolean {
  const kind: TtsTemplateKind = isVoiceClone ? "voice_clone" : "premade";
  const lang: TtsLanguage = language === "en" ? "en" : "zh";
  return ttsSynthesisProfile(kind, lang).use_speaker_boost;
}

export const TTS_CLONE_MAX_FILES = 5;
export const TTS_CLONE_MIN_FILES = 3;
export const TTS_CLONE_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const TTS_CLONE_MIN_DURATION_SEC = 10;
export const TTS_CLONE_RECOMMENDED_DURATION_SEC = 30;
export const TTS_CLONE_ALLOWED_MIME = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/m4a"
]);
