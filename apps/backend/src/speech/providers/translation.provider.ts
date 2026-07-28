import type { TranslationOptions, TranslationResult } from "../types.js";

export interface TranslationProvider {
  translate(text: string, options: TranslationOptions): Promise<TranslationResult>;
}
