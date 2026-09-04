import { textLooksLikeBip39Mnemonic } from "../dlp/bip39-english.js";

const FORBIDDEN_KEYS = new Set([
  "message_text",
  "raw_text",
  "original_text",
  "phone",
  "email",
  "bank_card",
  "crypto_address",
  "mnemonic",
  "dom_html",
  "screenshot",
  "contact_name",
  "media_payload",
  "media_base64",
  "audio_bytes",
  "image_bytes",
  "file_bytes",
  "password",
  "token",
  "secret",
  "master_key"
]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const ETH_RE = /0x[a-fA-F0-9]{40}/;
const BTC_RE = /\b(?:bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}\b/;
const TRON_RE = /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/;
const BANK_CARD_RE = /(?:\d[ -]?){13,19}/;
const PHONE_RE = /\+?\d[\d\s().-]{8,}\d/;

export function containsForbiddenTranslationField(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).some(([key, nested]) => {
    const normalized = key.toLowerCase();
    if (Array.from(FORBIDDEN_KEYS).some((forbidden) => normalized === forbidden || normalized.includes(forbidden))) return true;
    return !!nested && typeof nested === "object" && !Array.isArray(nested) && containsForbiddenTranslationField(nested);
  });
}

export function detectSensitiveTranslationInput(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (EMAIL_RE.test(trimmed)) return "EMAIL";
  if (ETH_RE.test(trimmed) || BTC_RE.test(trimmed) || TRON_RE.test(trimmed)) return "CRYPTO_ADDRESS";
  if (textLooksLikeBip39Mnemonic(trimmed)) return "MNEMONIC";
  const cardish = trimmed.match(BANK_CARD_RE)?.[0] ?? "";
  const cardDigits = cardish.replace(/\D/g, "");
  if (cardDigits.length >= 13 && cardDigits.length <= 19) return "BANK_CARD";
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length >= 10 && PHONE_RE.test(trimmed)) return "PHONE";
  return null;
}

export function normalizeLang(value: string): string {
  return value.trim().toLowerCase();
}
