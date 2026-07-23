import type { Dispatcher } from "undici";

type FetchInitWithDispatcher = RequestInit & { dispatcher?: Dispatcher };

export class GoogleMediaError extends Error {
  readonly status?: number;
  readonly code: string;

  constructor(message: string, code: string, status?: number) {
    super(message);
    this.name = "GoogleMediaError";
    this.code = code;
    this.status = status;
  }
}

export interface GoogleOcrInput {
  apiKey: string;
  imageBase64: string;
  timeoutMs?: number;
  dispatcher?: Dispatcher;
  fetchFn?: typeof fetch;
}

export interface GoogleSttInput {
  apiKey: string;
  audioBase64: string;
  mimeType: string;
  languageHint?: string;
  timeoutMs?: number;
  dispatcher?: Dispatcher;
  fetchFn?: typeof fetch;
}

function mapHttpError(status: number, fallback: string): GoogleMediaError {
  if (status === 401 || status === 403) return new GoogleMediaError("provider_auth_failed", "PROVIDER_AUTH_FAILED", status);
  if (status === 408 || status === 504) return new GoogleMediaError("provider_timeout", "PROVIDER_TIMEOUT", status);
  if (status === 429) return new GoogleMediaError("provider_rate_limited", "PROVIDER_RATE_LIMITED", status);
  if (status === 400) return new GoogleMediaError(fallback, "PROVIDER_BAD_REQUEST", status);
  return new GoogleMediaError(fallback, "PROVIDER_NETWORK_ERROR", status);
}

function stripDataUrl(base64: string): string {
  const idx = base64.indexOf("base64,");
  return idx >= 0 ? base64.slice(idx + 7) : base64.replace(/\s+/g, "");
}

/** 根据文件头纠正 MIME / STT encoding（WA 常把 Opus 标成 octet-stream）。 */
export function sniffAudioFormat(base64: string): { mime: string; encoding: string; sampleRateHertz?: number } | null {
  const raw = stripDataUrl(base64);
  let buf: Buffer;
  try {
    buf = Buffer.from(raw.slice(0, 96), "base64");
  } catch {
    return null;
  }
  if (buf.length < 12) return null;
  // OggS
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
    return { mime: "audio/ogg", encoding: "OGG_OPUS" };
  }
  // RIFF....WAVE
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) {
    return { mime: "audio/wav", encoding: "LINEAR16", sampleRateHertz: 16000 };
  }
  // ID3 / MPEG frame sync
  if ((buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) {
    return { mime: "audio/mpeg", encoding: "MP3" };
  }
  // EBML (WebM/Matroska)
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { mime: "audio/webm", encoding: "WEBM_OPUS" };
  }
  // ....ftyp
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    return { mime: "audio/mp4", encoding: "MP3" };
  }
  return null;
}

function speechEncodingForMime(mimeType: string): { encoding: string; sampleRateHertz?: number } {
  const mime = mimeType.toLowerCase().split(";")[0].trim();
  if (mime.includes("wav") || mime.includes("wave") || mime.includes("linear16") || mime.includes("l16")) {
    return { encoding: "LINEAR16", sampleRateHertz: 16000 };
  }
  if (mime.includes("ogg") || mime.includes("opus")) return { encoding: "OGG_OPUS" };
  if (mime.includes("webm")) return { encoding: "WEBM_OPUS" };
  if (mime.includes("mpeg") || mime.includes("mp3")) return { encoding: "MP3" };
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) return { encoding: "MP3" };
  // WhatsApp 语音常见 ogg/opus；未知时按 OGG_OPUS 尝试
  return { encoding: "OGG_OPUS" };
}

function isUnsupportedAudioMessage(msg: string): boolean {
  return /bad encoding|unsupported(?:\s+\w+)?(?:\s+encoding|\s+audio)?|invalid(?:\s+\w+)?\s+encoding|could not decode|decode(?:d)? audio|malformed audio|audio(?:\s+\w+)?(?:\s+is)?(?:\s+not)?(?:\s+supported|corrupt)/i.test(
    msg
  );
}

/** Google Cloud Vision OCR（复用租户 Google API Key） */
export async function ocrWithGoogleVision(input: GoogleOcrInput): Promise<string> {
  const fetchImpl = input.fetchFn ?? fetch;
  const url = new URL("https://vision.googleapis.com/v1/images:annotate");
  url.searchParams.set("key", input.apiKey);
  // 同请求带两种特征；失败再拆开重试。languageHints 对中英 UI 截图更稳
  const featureSets: Array<Array<{ type: string; maxResults: number }>> = [
    [
      { type: "DOCUMENT_TEXT_DETECTION", maxResults: 1 },
      { type: "TEXT_DETECTION", maxResults: 1 }
    ],
    [{ type: "DOCUMENT_TEXT_DETECTION", maxResults: 1 }],
    [{ type: "TEXT_DETECTION", maxResults: 1 }]
  ];
  let lastError: GoogleMediaError | null = null;
  for (const features of featureSets) {
    const init: FetchInitWithDispatcher = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requests: [
          {
            image: { content: stripDataUrl(input.imageBase64) },
            features,
            imageContext: {
              languageHints: ["zh", "zh-CN", "en", "ja", "id", "ms"]
            }
          }
        ]
      })
    };
    if (input.timeoutMs && input.timeoutMs > 0) init.signal = AbortSignal.timeout(input.timeoutMs);
    if (input.dispatcher) init.dispatcher = input.dispatcher;
    let res: Response;
    try {
      res = await fetchImpl(url.toString(), init as RequestInit);
    } catch {
      lastError = new GoogleMediaError("vision_network_error", "PROVIDER_NETWORK_ERROR");
      continue;
    }
    const json = (await res.json().catch(() => null)) as {
      responses?: Array<{
        fullTextAnnotation?: { text?: string };
        textAnnotations?: Array<{ description?: string }>;
        error?: { message?: string; status?: string };
      }>;
      error?: { message?: string };
    } | null;
    if (!res.ok) {
      lastError = mapHttpError(res.status, "vision_request_failed");
      continue;
    }
    const first = json?.responses?.[0];
    if (first?.error?.message) {
      const msg = first.error.message;
      if (/API has not been used|PERMISSION_DENIED|not been enabled|API_KEY_SERVICE_BLOCKED/i.test(msg)) {
        throw new GoogleMediaError(msg, "PROVIDER_AUTH_FAILED", res.status);
      }
      lastError = new GoogleMediaError(msg, "PROVIDER_NETWORK_ERROR", res.status);
      continue;
    }
    const text =
      first?.fullTextAnnotation?.text?.trim()
      || first?.textAnnotations?.[0]?.description?.trim()
      || "";
    if (text) return text;
  }
  if (lastError) throw lastError;
  return "";
}

function speechLanguageCode(hint?: string): { languageCode: string; alternativeLanguageCodes: string[] } {
  const raw = String(hint || "auto").trim().toLowerCase();
  if (raw === "zh" || raw.startsWith("zh")) {
    return { languageCode: "zh-CN", alternativeLanguageCodes: ["en-US", "ms-MY", "id-ID"] };
  }
  if (raw === "en" || raw.startsWith("en")) {
    return { languageCode: "en-US", alternativeLanguageCodes: ["zh-CN", "ms-MY", "id-ID"] };
  }
  if (raw === "ms" || raw.startsWith("ms")) {
    return { languageCode: "ms-MY", alternativeLanguageCodes: ["en-US", "zh-CN", "id-ID"] };
  }
  if (raw === "id" || raw.startsWith("id")) {
    return { languageCode: "id-ID", alternativeLanguageCodes: ["en-US", "zh-CN", "ms-MY"] };
  }
  // auto：以中英为主，兼顾区域常用语
  return { languageCode: "zh-CN", alternativeLanguageCodes: ["en-US", "ms-MY", "id-ID", "ja-JP"] };
}

/**
 * 同步 Speech recognize 超时：按预估时长放大。
 * 桌面端常把语音转成 16kHz mono LINEAR16 WAV（约 32KB/s）。
 */
export function speechRecognizeTimeoutMs(byteLength: number, settingTimeoutMs = 8000): number {
  const bytes = Math.max(0, Math.floor(byteLength));
  // WAV/PCM 粗估；压缩格式会偏大估（更宽松）
  const durationSec = Math.max(1, Math.ceil(bytes / 32_000));
  // 经验：Google 处理常接近「时长本身」，再加网络余量
  const scaled = 20_000 + durationSec * 1_500;
  const floor = Math.max(settingTimeoutMs, 45_000);
  return Math.min(120_000, Math.max(floor, scaled));
}

/** Google Cloud Speech-to-Text recognize（复用租户 Google API Key） */
export async function sttWithGoogleSpeech(input: GoogleSttInput): Promise<string> {
  const fetchImpl = input.fetchFn ?? fetch;
  const url = new URL("https://speech.googleapis.com/v1/speech:recognize");
  url.searchParams.set("key", input.apiKey);
  const langs = speechLanguageCode(input.languageHint);
  const sniffed = sniffAudioFormat(input.audioBase64);
  const primary = sniffed
    ? { encoding: sniffed.encoding, sampleRateHertz: sniffed.sampleRateHertz }
    : speechEncodingForMime(input.mimeType);
  const mimeLower = String(input.mimeType || sniffed?.mime || "").toLowerCase();
  const likelyWav =
    primary.encoding === "LINEAR16"
    || mimeLower.includes("wav")
    || mimeLower.includes("wave")
    || mimeLower.includes("linear16");

  // WA 语音偶发 mime 不准：按探测结果 + 常见编码/采样率组合重试。
  // 已是 WAV/LINEAR16 时不要连环试 OGG（每次超时会把总耗时拖垮）。
  const encodings: Array<{ encoding: string; sampleRateHertz?: number }> = [primary];
  const pushEnc = (enc: { encoding: string; sampleRateHertz?: number }) => {
    if (!encodings.some((e) => e.encoding === enc.encoding && e.sampleRateHertz === enc.sampleRateHertz)) {
      encodings.push(enc);
    }
  };
  if (likelyWav) {
    pushEnc({ encoding: "LINEAR16", sampleRateHertz: 16000 });
  } else {
    pushEnc({ encoding: "LINEAR16", sampleRateHertz: 16000 });
    pushEnc({ encoding: "OGG_OPUS" });
    pushEnc({ encoding: "OGG_OPUS", sampleRateHertz: 16000 });
    pushEnc({ encoding: "OGG_OPUS", sampleRateHertz: 48000 });
    pushEnc({ encoding: "WEBM_OPUS" });
    pushEnc({ encoding: "MP3" });
  }

  let lastError: GoogleMediaError | null = null;
  for (const enc of encodings) {
    const config: Record<string, unknown> = {
      encoding: enc.encoding,
      languageCode: langs.languageCode,
      alternativeLanguageCodes: langs.alternativeLanguageCodes,
      enableAutomaticPunctuation: true,
      model: "default"
    };
    if (enc.sampleRateHertz) config.sampleRateHertz = enc.sampleRateHertz;
    // OGG/WEBM Opus：优先不传 sampleRate（由容器头决定）；显式变体另有条目
    if ((enc.encoding === "OGG_OPUS" || enc.encoding === "WEBM_OPUS") && enc.sampleRateHertz == null) {
      delete config.sampleRateHertz;
    }
    const init: FetchInitWithDispatcher = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        config,
        audio: { content: stripDataUrl(input.audioBase64) }
      })
    };
    if (input.timeoutMs && input.timeoutMs > 0) init.signal = AbortSignal.timeout(input.timeoutMs);
    if (input.dispatcher) init.dispatcher = input.dispatcher;
    let res: Response;
    try {
      res = await fetchImpl(url.toString(), init as RequestInit);
    } catch {
      lastError = new GoogleMediaError("speech_network_error", "PROVIDER_NETWORK_ERROR");
      continue;
    }
    const json = (await res.json().catch(() => null)) as {
      results?: Array<{ alternatives?: Array<{ transcript?: string }> }>;
      error?: { message?: string; status?: string; code?: number };
    } | null;
    if (!res.ok) {
      const msg = json?.error?.message || "speech_request_failed";
      if (/API has not been used|PERMISSION_DENIED|CONSUMER_INVALID|API_KEY_SERVICE_BLOCKED|not been enabled/i.test(msg)) {
        throw new GoogleMediaError(msg, "PROVIDER_AUTH_FAILED", res.status);
      }
      if (isUnsupportedAudioMessage(msg) || res.status === 400) {
        lastError = new GoogleMediaError(msg, "UNSUPPORTED_AUDIO", res.status);
        continue;
      }
      throw mapHttpError(res.status, msg);
    }
    const parts = (json?.results || [])
      .map((r) => r.alternatives?.[0]?.transcript?.trim() || "")
      .filter(Boolean);
    return parts.join(" ").trim();
  }
  throw lastError || new GoogleMediaError("speech_request_failed", "PROVIDER_NETWORK_ERROR");
}
