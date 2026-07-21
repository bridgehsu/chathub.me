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
  if (status === 400) return new GoogleMediaError(fallback, "UNSUPPORTED_AUDIO", status);
  return new GoogleMediaError(fallback, "PROVIDER_NETWORK_ERROR", status);
}

function stripDataUrl(base64: string): string {
  const idx = base64.indexOf("base64,");
  return idx >= 0 ? base64.slice(idx + 7) : base64.replace(/\s+/g, "");
}

/** Google Cloud Vision TEXT_DETECTION（复用租户 Google API Key） */
export async function ocrWithGoogleVision(input: GoogleOcrInput): Promise<string> {
  const fetchImpl = input.fetchFn ?? fetch;
  const url = new URL("https://vision.googleapis.com/v1/images:annotate");
  url.searchParams.set("key", input.apiKey);
  const init: FetchInitWithDispatcher = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      requests: [
        {
          image: { content: stripDataUrl(input.imageBase64) },
          features: [{ type: "TEXT_DETECTION", maxResults: 1 }]
        }
      ]
    })
  };
  if (input.timeoutMs && input.timeoutMs > 0) init.signal = AbortSignal.timeout(input.timeoutMs);
  if (input.dispatcher) init.dispatcher = input.dispatcher;
  const res = await fetchImpl(url.toString(), init as RequestInit);
  const json = (await res.json().catch(() => null)) as {
    responses?: Array<{
      fullTextAnnotation?: { text?: string };
      textAnnotations?: Array<{ description?: string }>;
      error?: { message?: string; status?: string };
    }>;
    error?: { message?: string };
  } | null;
  if (!res.ok) throw mapHttpError(res.status, "vision_request_failed");
  const first = json?.responses?.[0];
  if (first?.error?.message) {
    const msg = first.error.message;
    if (/API has not been used|PERMISSION_DENIED|not been enabled|API_KEY_SERVICE_BLOCKED/i.test(msg)) {
      throw new GoogleMediaError(msg, "PROVIDER_AUTH_FAILED", res.status);
    }
    throw new GoogleMediaError(msg, "PROVIDER_NETWORK_ERROR", res.status);
  }
  const text =
    first?.fullTextAnnotation?.text?.trim()
    || first?.textAnnotations?.[0]?.description?.trim()
    || "";
  return text;
}

function speechEncodingForMime(mimeType: string): { encoding: string; sampleRateHertz?: number } {
  const mime = mimeType.toLowerCase().split(";")[0].trim();
  if (mime.includes("ogg") || mime.includes("opus")) return { encoding: "OGG_OPUS" };
  if (mime.includes("webm")) return { encoding: "WEBM_OPUS" };
  if (mime.includes("mpeg") || mime.includes("mp3")) return { encoding: "MP3" };
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) return { encoding: "MP3" };
  if (mime.includes("wav") || mime.includes("wave")) return { encoding: "LINEAR16", sampleRateHertz: 16000 };
  // WhatsApp 语音常见 ogg/opus；未知时按 OGG_OPUS 尝试
  return { encoding: "OGG_OPUS" };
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

/** Google Cloud Speech-to-Text recognize（复用租户 Google API Key） */
export async function sttWithGoogleSpeech(input: GoogleSttInput): Promise<string> {
  const fetchImpl = input.fetchFn ?? fetch;
  const url = new URL("https://speech.googleapis.com/v1/speech:recognize");
  url.searchParams.set("key", input.apiKey);
  const langs = speechLanguageCode(input.languageHint);
  const primary = speechEncodingForMime(input.mimeType);
  // WA 语音偶发 mime 不准：主编码失败后再试 OGG_OPUS / WEBM_OPUS
  const encodings = [primary];
  for (const alt of [
    { encoding: "OGG_OPUS" },
    { encoding: "WEBM_OPUS" }
  ] as Array<{ encoding: string; sampleRateHertz?: number }>) {
    if (!encodings.some((e) => e.encoding === alt.encoding)) encodings.push(alt);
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
      if (/invalid|encoding|audio|recognition|decode/i.test(msg)) {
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
