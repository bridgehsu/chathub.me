/**
 * Main-process UI locale for Electron-injected / popup chrome strings.
 * Renderer pushes locale on boot from localStorage `hx_ui_locale` via hx:ui:set-locale.
 */

export type UiLocale = "zh" | "en";

let currentLocale: UiLocale = "zh";

/** zh → en for the most visible overlay / dialog chrome only. */
const EN_MAP: Record<string, string> = {
  // DLP / policy session lock
  "🔒 当前会话已被安全锁定": "🔒 This chat has been locked for security",
  "当前会话已被安全锁定": "This chat has been locked for security",
  "发送时检测到：当前内容与最近 ":
    "Send blocked: the current content plus your last ",
  " 条自己已发出的消息合计疑似敏感数字序列。该条消息已被阻止发送，并暂停该会话的输入和发送。":
    " outgoing messages look like a sensitive number sequence. The message was not sent, and input/send for this chat are paused.",
  "发送时检测到：当前内容与最近自己已发出的消息合计疑似敏感数字序列。该条消息已被阻止发送，并暂停该会话的输入和发送。":
    "Send blocked: the current content plus your recent outgoing messages look like a sensitive number sequence. The message was not sent, and input/send for this chat are paused.",
  "命中类型：": "Hit types: ",
  "　处理结果：已锁定　后台报警：": " · Result: locked · Alert sync: ",
  "待同步": "pending",
  "已同步": "synced",
  "　解锁方式：联系 Manager / Admin": " · Unlock: contact Manager / Admin",
  "手机号疑似": "Possible phone number",
  "数字词疑似": "Digit-word sequence",
  "混合数字疑似": "Mixed digit sequence",
  "拆分号码疑似": "Split number sequence",
  "数字序列疑似": "Numeric sequence",

  // Theme popup
  "主题设置": "Theme",
  "外观主题": "Appearance",
  "白色主题": "Light",
  "黑色主题": "Dark",

  // Delete-guard dialogs
  "无法执行": "Action blocked",
  "知道了": "Got it",
  "涉嫌敏感内容，不允许删除": "Suspected sensitive content — delete not allowed",
  "当前权限不能执行该功能": "Your role cannot perform this action",

  // Takeover masks
  "当前会话已接管": "Takeover active on this chat",
  "（你正在接管此聊天）": " (you are taking over this chat)",
  "当前会话已被接管": "This chat has been taken over",
  "会话已被管理员接管": "This chat was taken over by an admin",
  "管理员": "Admin",
  "管理员 ": "Admin ",
  " 正在接管此聊天": " is taking over this chat",
  "。请切换其他会话继续工作；解除后可恢复。":
    ". Switch to another chat to continue; it will resume when takeover ends.",
  "。请切换其他会话继续工作；结束后将自动恢复。":
    ". Switch to another chat to continue; it will resume automatically when takeover ends.",
  "开始时间：": "Started: ",
  "接管中 · ": "Takeover · ",
  " · 目标 ": " · target ",

  // Outbound confirm (popup + in-page chrome)
  "翻译发送": "Translate & send",
  "确认发送翻译内容": "Confirm translated send",
  "关闭": "Close",
  "发送内容": "Send text",
  "回译参考": "Back-translation",
  "翻译为回译": "Translate to verify",
  "翻译为发送语": "Translate to send lang",
  "取消": "Cancel",
  "发送": "Send",
  "发送中…": "Sending…",
  "翻译中…": "Translating…",
  "发送语": "Send lang"
};

export function getUiLocale(): UiLocale {
  return currentLocale;
}

export function setUiLocale(locale: unknown): UiLocale {
  currentLocale = locale === "en" ? "en" : "zh";
  return currentLocale;
}

/** Translate a Chinese UI chrome string; identity when locale is zh. */
export function et(zh: string): string {
  if (currentLocale !== "en") return zh;
  return EN_MAP[zh] ?? zh;
}

/**
 * Rewrite JSON-stringified zh literals inside injection source for the current locale.
 * Use on toString()-serialized page scripts so overlays pick up English when locale is en.
 */
export function localizeInjectionSource(src: string): string {
  if (currentLocale !== "en") return src;
  let out = src;
  for (const [zh, en] of Object.entries(EN_MAP)) {
    const from = JSON.stringify(zh);
    const to = JSON.stringify(en);
    if (from === to || !out.includes(from)) continue;
    out = out.split(from).join(to);
  }
  return out;
}
