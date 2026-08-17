import { apiClient, type ApiClient } from "./apiClient.js";

export type TtsLanguage = "zh" | "en";
export type TtsProvider = "elevenlabs";

export interface TtsApiKey {
  id: string;
  provider: string;
  name: string;
  masked_api_key: string;
  enabled: boolean;
  remark: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface TtsLocalUsageStats {
  daily_chars: number;
  monthly_chars: number;
  total_chars: number;
  daily_requests: number;
  monthly_requests: number;
  total_requests: number;
}

export interface TtsPlatformUsage {
  tier: string | null;
  status: string | null;
  character_count: number;
  character_limit: number;
  characters_remaining: number;
  usage_percent: number;
  next_reset_at: string | null;
  fetched_at: string;
}

export interface TtsApiKeyUsage {
  api_key_id: string;
  local: TtsLocalUsageStats;
  platform: TtsPlatformUsage | null;
  platform_error: string | null;
}

export interface TtsTemplate {
  id: string;
  template_name: string;
  provider: string;
  api_key_id: string;
  api_key_masked: string | null;
  api_key_enabled: boolean | null;
  api_key_name: string | null;
  model_id: string;
  voice_id: string;
  voice_name: string;
  language: TtsLanguage;
  stability: number;
  similarity_boost: number;
  style: number;
  speed: number;
  output_format: string;
  enabled: boolean;
  remark: string | null;
  is_voice_clone: boolean;
  owner_account_id: string | null;
  owner_account_name: string | null;
  binding_locked: boolean;
  bound_account_count: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface TtsBindableAccount {
  account_id: string;
  account_name: string;
  account_role: string;
  whatsapp_accounts: Array<{ id: string; name: string; platform: string; status: string }>;
  tts_enabled: boolean;
  bound_templates: Array<{ template_id: string; template_name: string; template_enabled: boolean }>;
}

export interface TtsTemplateAccount {
  id: string;
  account_id: string;
  account_name: string;
  account_role: string;
  enabled: boolean;
  tts_enabled: boolean;
  bound_template_id: string;
  whatsapp_accounts: Array<{ id: string; name: string; platform: string; status: string }>;
  created_at: string;
}

export interface TtsTestResult {
  success: boolean;
  audioUrl: string | null;
  duration: number | null;
  size: number | null;
}

export interface CreateTtsApiKeyInput {
  provider?: TtsProvider;
  name: string;
  api_key: string;
  remark?: string | null;
  enabled?: boolean;
}

export interface UpdateTtsApiKeyInput {
  name?: string;
  api_key?: string;
  remark?: string | null;
  enabled?: boolean;
}

export interface TtsVoiceOption {
  voice_id: string;
  voice_name: string;
  category: string | null;
}

export interface TtsTemplateInput {
  template_name: string;
  provider?: TtsProvider;
  api_key_id: string;
  model_id: string;
  voice_id: string;
  voice_name: string;
  language: TtsLanguage;
  stability?: number;
  similarity_boost?: number;
  style?: number;
  speed?: number;
  output_format?: string;
  enabled?: boolean;
  remark?: string | null;
}

export function listTtsApiKeys(client: ApiClient = apiClient): Promise<TtsApiKey[]> {
  return client.get<TtsApiKey[]>("/admin/tts/api-keys");
}

export function listTtsApiKeysUsage(
  includePlatform = false,
  client: ApiClient = apiClient
): Promise<TtsApiKeyUsage[]> {
  const query = includePlatform ? "?include_platform=true" : "";
  return client.get<TtsApiKeyUsage[]>(`/admin/tts/api-keys/usage${query}`);
}

export function getTtsApiKeyUsage(
  id: string,
  includePlatform = true,
  client: ApiClient = apiClient
): Promise<TtsApiKeyUsage> {
  const query = includePlatform ? "?include_platform=true" : "?include_platform=false";
  return client.get<TtsApiKeyUsage>(`/admin/tts/api-keys/${encodeURIComponent(id)}/usage${query}`);
}

export function createTtsApiKey(
  input: CreateTtsApiKeyInput,
  client: ApiClient = apiClient
): Promise<TtsApiKey> {
  return client.post<TtsApiKey>("/admin/tts/api-keys", input);
}

export function updateTtsApiKey(
  id: string,
  input: UpdateTtsApiKeyInput,
  client: ApiClient = apiClient
): Promise<TtsApiKey> {
  return client.put<TtsApiKey>(`/admin/tts/api-keys/${encodeURIComponent(id)}`, input);
}

export function deleteTtsApiKey(
  id: string,
  client: ApiClient = apiClient
): Promise<{ id: string; deleted: boolean }> {
  return client.del<{ id: string; deleted: boolean }>(
    `/admin/tts/api-keys/${encodeURIComponent(id)}`
  );
}

export function setTtsApiKeyStatus(
  id: string,
  enabled: boolean,
  client: ApiClient = apiClient
): Promise<TtsApiKey> {
  return client.patch<TtsApiKey>(`/admin/tts/api-keys/${encodeURIComponent(id)}/status`, {
    enabled,
  });
}

export function listTtsVoices(
  apiKeyId: string,
  client: ApiClient = apiClient
): Promise<TtsVoiceOption[]> {
  return client.get<TtsVoiceOption[]>(`/admin/tts/api-keys/${encodeURIComponent(apiKeyId)}/voices`);
}

export function listTtsTemplates(client: ApiClient = apiClient): Promise<TtsTemplate[]> {
  return client.get<TtsTemplate[]>("/admin/tts/templates");
}

export function createTtsTemplate(
  input: TtsTemplateInput,
  client: ApiClient = apiClient
): Promise<TtsTemplate> {
  return client.post<TtsTemplate>("/admin/tts/templates", input);
}

export function updateTtsTemplate(
  id: string,
  input: Partial<TtsTemplateInput>,
  client: ApiClient = apiClient
): Promise<TtsTemplate> {
  return client.put<TtsTemplate>(`/admin/tts/templates/${encodeURIComponent(id)}`, input);
}

export function deleteTtsTemplate(
  id: string,
  client: ApiClient = apiClient
): Promise<{ id: string; deleted: boolean }> {
  return client.del<{ id: string; deleted: boolean }>(
    `/admin/tts/templates/${encodeURIComponent(id)}`
  );
}

export function setTtsTemplateStatus(
  id: string,
  enabled: boolean,
  client: ApiClient = apiClient
): Promise<TtsTemplate> {
  return client.patch<TtsTemplate>(`/admin/tts/templates/${encodeURIComponent(id)}/status`, {
    enabled,
  });
}

export function listTtsBindableAccounts(
  client: ApiClient = apiClient
): Promise<TtsBindableAccount[]> {
  return client.get<TtsBindableAccount[]>("/admin/tts/accounts");
}

export function listTtsTemplateAccounts(
  templateId: string,
  client: ApiClient = apiClient
): Promise<TtsTemplateAccount[]> {
  return client.get<TtsTemplateAccount[]>(
    `/admin/tts/templates/${encodeURIComponent(templateId)}/accounts`
  );
}

export function saveTtsTemplateAccounts(
  templateId: string,
  accounts: Array<{ account_id: string; enabled?: boolean }>,
  client: ApiClient = apiClient
): Promise<TtsTemplateAccount[]> {
  return client.post<TtsTemplateAccount[]>(
    `/admin/tts/templates/${encodeURIComponent(templateId)}/accounts`,
    { accounts }
  );
}

export function testTtsTemplate(
  templateId: string,
  input: { text: string; language?: TtsLanguage },
  client: ApiClient = apiClient
): Promise<TtsTestResult> {
  return client.post<TtsTestResult>(
    `/admin/tts/templates/${encodeURIComponent(templateId)}/test`,
    input
  );
}

export function cleanupTtsTestAudio(client: ApiClient = apiClient): Promise<{ removed: number }> {
  return client.post<{ removed: number }>("/admin/tts/cleanup-test-audio", {});
}

export interface TtsVoiceCloneResult {
  clone_id: string;
  template_id: string;
  template_name: string;
  voice_id: string;
  voice_name: string;
  language: string;
}

export function cloneTtsVoiceAdmin(
  input: {
    voiceName: string;
    language: TtsLanguage;
    apiKeyId: string;
    consentConfirmed: boolean;
    durationSec: number;
    samples: File[];
  },
  client: ApiClient = apiClient
): Promise<TtsVoiceCloneResult> {
  const form = new FormData();
  form.append("voice_name", input.voiceName);
  form.append("language", input.language);
  form.append("consent_confirmed", String(input.consentConfirmed));
  form.append("duration_sec", String(input.durationSec));
  form.append("api_key_id", input.apiKeyId);
  for (const file of input.samples) {
    form.append("samples", file, file.name);
  }
  return client.postForm<TtsVoiceCloneResult>("/admin/tts/voice-clone", form);
}
