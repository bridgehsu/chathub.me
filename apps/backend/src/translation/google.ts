export interface GoogleTranslateInput {
  apiKey: string;
  redactedText: string;
  targetLang: string;
  sourceLang?: string;
  fetchFn?: typeof fetch;
}

export interface GoogleTranslateOutput {
  translatedText: string;
  detectedSourceLanguage?: string;
}

export class GoogleTranslateError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "GoogleTranslateError";
    this.status = status;
  }
}

interface GoogleTranslateResponse {
  data?: {
    translations?: Array<{
      translatedText?: string;
      detectedSourceLanguage?: string;
    }>;
  };
  error?: unknown;
}

export async function translateWithGoogle(input: GoogleTranslateInput): Promise<GoogleTranslateOutput> {
  const fetchImpl = input.fetchFn ?? fetch;
  const url = new URL("https://translation.googleapis.com/language/translate/v2");
  url.searchParams.set("key", input.apiKey);
  const body: Record<string, unknown> = {
    q: input.redactedText,
    target: input.targetLang,
    format: "text"
  };
  if (input.sourceLang) body.source = input.sourceLang;
  const res = await fetchImpl(url.toString(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  let json: GoogleTranslateResponse | undefined;
  try {
    json = (await res.json()) as GoogleTranslateResponse;
  } catch {
    json = undefined;
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new GoogleTranslateError("provider_auth_failed", res.status);
    if (res.status === 408 || res.status === 504) throw new GoogleTranslateError("provider_timeout", res.status);
    if (res.status === 429) throw new GoogleTranslateError("provider_rate_limited", res.status);
    throw new GoogleTranslateError("provider_network_error", res.status);
  }
  const first = json?.data?.translations?.[0];
  if (!first?.translatedText) throw new GoogleTranslateError("provider_empty_response", res.status);
  return {
    translatedText: first.translatedText,
    detectedSourceLanguage: first.detectedSourceLanguage
  };
}
