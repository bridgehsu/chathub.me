import type { PrismaClient } from "@prisma/client";
import { decryptJson, encryptJson } from "../common/utils/encryption.js";

export const DLP_MODEL_REVIEW_SETTINGS_KEY = "dlp.model_review";

export interface DlpModelReviewSettings {
  enabled: boolean;
  /** Agent 服务基础地址，如 http://192.168.1.200:8092（不含 /v1/review） */
  endpoint_url: string;
  /** Bearer 服务调用密钥（加密存储） */
  api_key?: string;
  /** 无国家码号码默认地区，默认 CN */
  default_region: string;
}

export interface DlpModelReviewSettingsDto {
  enabled: boolean;
  endpoint_url: string;
  default_region: string;
  api_key_configured: boolean;
  safety: { no_token_plaintext_returned: true; encrypted_at_rest: true };
}

export interface DlpModelReviewSettingsPatch {
  enabled?: boolean;
  endpoint_url?: string;
  api_key?: string;
  clear_api_key?: boolean;
  default_region?: string;
}

function defaultSettings(): DlpModelReviewSettings {
  return {
    enabled: false,
    endpoint_url: "",
    default_region: "CN"
  };
}

function coerceSettings(value: unknown): DlpModelReviewSettings {
  const base = defaultSettings();
  if (!value || typeof value !== "object") return base;
  const raw = value as Partial<DlpModelReviewSettings>;
  const region =
    typeof raw.default_region === "string" && raw.default_region.trim()
      ? raw.default_region.trim().toUpperCase().slice(0, 8)
      : "CN";
  return {
    enabled: raw.enabled === true,
    endpoint_url: typeof raw.endpoint_url === "string" ? raw.endpoint_url.trim() : "",
    api_key: typeof raw.api_key === "string" && raw.api_key.trim() ? raw.api_key.trim() : undefined,
    default_region: region || "CN"
  };
}

export function mergeDlpModelReviewSettings(
  current: DlpModelReviewSettings,
  patch: DlpModelReviewSettingsPatch
): DlpModelReviewSettings {
  const next: DlpModelReviewSettings = {
    enabled: current.enabled,
    endpoint_url: current.endpoint_url,
    default_region: current.default_region,
    ...(current.api_key ? { api_key: current.api_key } : {})
  };
  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  if (patch.endpoint_url !== undefined) next.endpoint_url = patch.endpoint_url.trim();
  if (patch.clear_api_key) delete next.api_key;
  if (patch.api_key !== undefined && patch.api_key.trim()) next.api_key = patch.api_key.trim();
  if (patch.default_region !== undefined) {
    const region = patch.default_region.trim().toUpperCase().slice(0, 8);
    next.default_region = region || "CN";
  }
  return next;
}

export async function readDlpModelReviewSettings(
  prisma: PrismaClient,
  tenantId: string
): Promise<DlpModelReviewSettings> {
  const row = await prisma.systemSetting.findUnique({
    where: { tenantId_key: { tenantId, key: DLP_MODEL_REVIEW_SETTINGS_KEY } }
  });
  if (!row) return defaultSettings();
  return coerceSettings(decryptJson<unknown>(row.valueEncrypted));
}

export async function saveDlpModelReviewSettings(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  settings: DlpModelReviewSettings
): Promise<void> {
  await prisma.systemSetting.upsert({
    where: { tenantId_key: { tenantId, key: DLP_MODEL_REVIEW_SETTINGS_KEY } },
    update: { valueEncrypted: encryptJson(settings), updatedBy: userId },
    create: {
      tenantId,
      key: DLP_MODEL_REVIEW_SETTINGS_KEY,
      valueEncrypted: encryptJson(settings),
      updatedBy: userId
    }
  });
}

export function dlpModelReviewSettingsDto(settings: DlpModelReviewSettings): DlpModelReviewSettingsDto {
  return {
    enabled: settings.enabled,
    endpoint_url: settings.endpoint_url,
    default_region: settings.default_region || "CN",
    api_key_configured: Boolean(settings.api_key?.trim()),
    safety: { no_token_plaintext_returned: true, encrypted_at_rest: true }
  };
}

/** 规范化 Agent 基础 URL，拼出 POST /v1/review。 */
export function resolveModelReviewEndpoint(settings: DlpModelReviewSettings): string | null {
  const base = settings.endpoint_url.trim().replace(/\/+$/, "");
  if (!base) return null;
  if (/\/v1\/review\/?$/i.test(base)) return base.replace(/\/+$/, "");
  return `${base}/v1/review`;
}
