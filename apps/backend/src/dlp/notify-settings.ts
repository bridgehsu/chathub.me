import type { PrismaClient } from "@prisma/client";
import { decryptJson, encryptJson } from "../common/utils/encryption.js";

export const DLP_NOTIFY_SETTINGS_KEY = "dlp.telegram_notify";

export const DEFAULT_DLP_NOTIFY_TEXT =
  "[HX DLP] 账号 {{username}}（{{role}}）于 {{time}} 触发报警\n原因：{{reason}}\n平台：{{platform}}\n触发内容：{{trigger_text}}";

export interface DlpNotifySettings {
  enabled: boolean;
  /** 完整请求 URL，如 https://api.telegram.org/bot<token>/sendMessage */
  endpoint_url: string;
  /** 可选：单独保存 bot token（endpoint_url 留空时用于拼接默认 Telegram URL） */
  bot_token?: string;
  /** POST JSON 请求体；字符串值支持 {{username}} 等模板变量 */
  request_body: Record<string, unknown>;
}

export interface DlpNotifySettingsDto {
  enabled: boolean;
  endpoint_url: string;
  request_body: Record<string, unknown>;
  bot_token_configured: boolean;
  template_variables: string[];
  safety: { no_token_plaintext_returned: true; encrypted_at_rest: true };
}

export interface DlpNotifySettingsPatch {
  enabled?: boolean;
  endpoint_url?: string;
  bot_token?: string;
  clear_bot_token?: boolean;
  request_body?: Record<string, unknown>;
}

export const DLP_NOTIFY_TEMPLATE_VARS = [
  "username",
  "role",
  "platform",
  "time",
  "reason",
  "severity",
  "action",
  "sensitive_types",
  "counts",
  "alert_id",
  "kind",
  "trigger_text"
] as const;

function defaultSettings(): DlpNotifySettings {
  return {
    enabled: false,
    endpoint_url: "",
    request_body: {
      chat_id: "",
      text: DEFAULT_DLP_NOTIFY_TEXT
    }
  };
}

function coerceSettings(value: unknown): DlpNotifySettings {
  const base = defaultSettings();
  if (!value || typeof value !== "object") return base;
  const raw = value as Partial<DlpNotifySettings>;
  return {
    enabled: raw.enabled === true,
    endpoint_url: typeof raw.endpoint_url === "string" ? raw.endpoint_url.trim() : "",
    bot_token: typeof raw.bot_token === "string" && raw.bot_token.trim() ? raw.bot_token.trim() : undefined,
    request_body:
      raw.request_body && typeof raw.request_body === "object" && !Array.isArray(raw.request_body)
        ? { ...base.request_body, ...(raw.request_body as Record<string, unknown>) }
        : base.request_body
  };
}

export function mergeDlpNotifySettings(
  current: DlpNotifySettings,
  patch: DlpNotifySettingsPatch
): DlpNotifySettings {
  const next: DlpNotifySettings = {
    enabled: current.enabled,
    endpoint_url: current.endpoint_url,
    request_body: { ...current.request_body },
    ...(current.bot_token ? { bot_token: current.bot_token } : {})
  };
  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  if (patch.endpoint_url !== undefined) next.endpoint_url = patch.endpoint_url.trim();
  if (patch.clear_bot_token) delete next.bot_token;
  if (patch.bot_token !== undefined && patch.bot_token.trim()) next.bot_token = patch.bot_token.trim();
  if (patch.request_body && typeof patch.request_body === "object") {
    next.request_body = { ...next.request_body, ...patch.request_body };
  }
  return next;
}

export async function readDlpNotifySettings(
  prisma: PrismaClient,
  tenantId: string
): Promise<DlpNotifySettings> {
  const row = await prisma.systemSetting.findUnique({
    where: { tenantId_key: { tenantId, key: DLP_NOTIFY_SETTINGS_KEY } }
  });
  if (!row) return defaultSettings();
  return coerceSettings(decryptJson<unknown>(row.valueEncrypted));
}

export async function saveDlpNotifySettings(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  settings: DlpNotifySettings
): Promise<void> {
  await prisma.systemSetting.upsert({
    where: { tenantId_key: { tenantId, key: DLP_NOTIFY_SETTINGS_KEY } },
    update: { valueEncrypted: encryptJson(settings), updatedBy: userId },
    create: {
      tenantId,
      key: DLP_NOTIFY_SETTINGS_KEY,
      valueEncrypted: encryptJson(settings),
      updatedBy: userId
    }
  });
}

export function dlpNotifySettingsDto(settings: DlpNotifySettings): DlpNotifySettingsDto {
  return {
    enabled: settings.enabled,
    endpoint_url: settings.endpoint_url,
    request_body: settings.request_body,
    bot_token_configured: Boolean(settings.bot_token?.trim() || /\/bot[^/]+\//.test(settings.endpoint_url)),
    template_variables: [...DLP_NOTIFY_TEMPLATE_VARS],
    safety: { no_token_plaintext_returned: true, encrypted_at_rest: true }
  };
}

export function resolveNotifyEndpoint(settings: DlpNotifySettings): string | null {
  const direct = settings.endpoint_url.trim();
  if (direct) return direct;
  const token = settings.bot_token?.trim();
  if (!token) return null;
  return `https://api.telegram.org/bot${token}/sendMessage`;
}
