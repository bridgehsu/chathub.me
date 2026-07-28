/** 长语音任务配置与限制（可通过环境变量覆盖）。 */

export const AUDIO_SEGMENT_CONFIG = {
  targetDurationSeconds: Number(process.env.SPEECH_SEGMENT_DURATION_SECONDS || 20),
  minDurationSeconds: 8,
  maxDurationSeconds: 30,
  overlapMilliseconds: 500,
  maxConcurrency: Number(process.env.SPEECH_SEGMENT_MAX_CONCURRENCY || 2)
};

export const SPEECH_UPLOAD_LIMITS = {
  maxDurationSeconds: Number(process.env.SPEECH_MAX_DURATION_SECONDS || 300),
  maxFileSizeBytes: Number(process.env.SPEECH_MAX_FILE_SIZE_MB || 50) * 1024 * 1024,
  maxActiveTasksPerUser: 3
};

export const SPEECH_RECOGNITION_CONCURRENCY = AUDIO_SEGMENT_CONFIG.maxConcurrency;

export const TEXT_OVERLAP_CONFIG = {
  maxCompareCharacters: 40,
  minimumOverlapCharacters: 3,
  similarityThreshold: 0.85
};

export const RETRY_CONFIG = {
  maxAttempts: 3,
  delaysMs: [1000, 3000, 8000] as const
};

export const ALLOWED_AUDIO_MIMES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/webm",
  "audio/ogg",
  "audio/opus",
  "application/octet-stream"
]);

/** 短语音同步通道阈值：超过则走异步分段任务。 */
export const LONG_SPEECH_THRESHOLD_MS = 55_000;
