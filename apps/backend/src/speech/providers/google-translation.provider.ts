import type { Dispatcher } from "undici";
import { translateWithGoogle } from "../../translation/google.js";
import type { TranslationOptions, TranslationResult } from "../types.js";
import type { TranslationProvider } from "./translation.provider.js";

/** Google Cloud Translation；glossaryId 预留，第一版可不传。 */
export class GoogleTranslationProvider implements TranslationProvider {
  constructor(
    private readonly apiKey: string,
    private readonly dispatcher?: Dispatcher
  ) {}

  async translate(text: string, options: TranslationOptions): Promise<TranslationResult> {
    if (!text.trim()) return { text: "" };
    const source =
      !options.sourceLanguage || options.sourceLanguage === "auto"
        ? undefined
        : options.sourceLanguage;
    const out = await translateWithGoogle({
      apiKey: this.apiKey,
      redactedText: text,
      targetLang: options.targetLanguage,
      sourceLang: source,
      timeoutMs: 30_000,
      dispatcher: this.dispatcher
    });
    return {
      text: out.translatedText,
      detectedSourceLanguage: out.detectedSourceLanguage
    };
  }
}
