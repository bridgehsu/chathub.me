/** 译发可选目标语（与后端 users/allowed-send-languages 对齐）。 */
export const SEND_LANG_OPTIONS = [
  {
    value: "en",
    label: "英语",
    description: "默认开启，不可关闭。桌面端发送语言至少可选英语。"
  },
  {
    value: "zh-cn",
    label: "简体中文",
    description: "允许桌面端将发送语言设为简体中文，并向对方发出中文译文。"
  },
  {
    value: "ms",
    label: "马来语",
    description: "允许桌面端将发送语言设为马来语，并向对方发出马来语译文。"
  },
  {
    value: "id",
    label: "印尼语",
    description: "允许桌面端将发送语言设为印尼语，并向对方发出印尼语译文。"
  },
  {
    value: "ja",
    label: "日语",
    description: "允许桌面端将发送语言设为日语，并向对方发出日语译文。"
  }
] as const;

export type SendLangCode = (typeof SEND_LANG_OPTIONS)[number]["value"];

export const DEFAULT_ALLOWED_SEND_LANGUAGES: SendLangCode[] = ["en"];

export function normalizeAllowedSendLanguages(input: unknown): SendLangCode[] {
  const known = new Set<string>(SEND_LANG_OPTIONS.map((o) => o.value));
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const out: SendLangCode[] = [];
  for (const item of raw) {
    const code = String(item ?? "")
      .trim()
      .toLowerCase();
    const normalized = code === "zh" || code.startsWith("zh-") ? "zh-cn" : code;
    if (!known.has(normalized) || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized as SendLangCode);
  }
  if (!seen.has("en")) out.unshift("en");
  return out.length > 0 ? out : [...DEFAULT_ALLOWED_SEND_LANGUAGES];
}

export function clampSendTargetLang(
  current: string | null | undefined,
  allowed: readonly string[] | null | undefined
): SendLangCode {
  const list = normalizeAllowedSendLanguages(allowed ?? DEFAULT_ALLOWED_SEND_LANGUAGES);
  const code = String(current || "")
    .trim()
    .toLowerCase();
  const normalized = code === "zh" || code.startsWith("zh-") ? "zh-cn" : code;
  if (list.includes(normalized as SendLangCode)) return normalized as SendLangCode;
  return list[0] ?? "en";
}
