import type { CustomerProfileRecord } from "@hx/shared-types";
import { apiClient } from "./apiClient.js";
import type { ApiClient } from "./apiClient.js";

export type CustomerProfileDto = CustomerProfileRecord & { id: string };

export interface CustomerProfileLookupResult {
  exists: boolean;
  profile: CustomerProfileRecord;
}

export function lookupCustomerProfile(
  input: { env_id: string; platform: "whatsapp" | "telegram"; conversation_id: string },
  client: ApiClient = apiClient
): Promise<CustomerProfileLookupResult> {
  return client.get<CustomerProfileLookupResult>("/customer-profiles/lookup", {
    query: {
      env_id: input.env_id,
      platform: input.platform,
      conversation_id: input.conversation_id
    }
  });
}

/** 仅提交 upsert 白名单字段，避免把 id/ai_init_* 等响应字段带回导致 400。 */
export function toCustomerProfileUpsertBody(input: CustomerProfileRecord): Record<string, unknown> {
  return {
    env_id: input.env_id,
    platform: input.platform,
    conversation_id: input.conversation_id,
    ...(input.peer_name ? { peer_name: input.peer_name } : {}),
    name: input.name ?? "",
    region: input.region ?? "",
    language: input.language ?? "",
    phone_masked: input.phone_masked ?? "",
    email_masked: input.email_masked ?? "",
    summary: input.summary ?? "",
    tags: Array.isArray(input.tags) ? input.tags : [],
    recharge_history_placeholder: input.recharge_history_placeholder ?? "",
    source: input.source ?? "",
    risk: input.risk ?? "",
    ai_summary: input.ai_summary ?? "",
    follow_ups: Array.isArray(input.follow_ups) ? input.follow_ups : [],
    agent_note: input.agent_note ?? ""
  };
}

export function upsertCustomerProfile(
  input: CustomerProfileRecord,
  client: ApiClient = apiClient
): Promise<CustomerProfileDto> {
  return client.put<CustomerProfileDto>("/customer-profiles/upsert", toCustomerProfileUpsertBody(input));
}

/** AI 初始化预留接口（当前后端返回 501）。 */
export function requestCustomerProfileAiInit(
  input: { env_id: string; platform: "whatsapp" | "telegram"; conversation_id: string; peer_name?: string },
  client: ApiClient = apiClient
): Promise<unknown> {
  return client.post("/customer-profiles/ai-init", input);
}

export function listCustomerProfiles(
  query: { platform?: "whatsapp" | "telegram"; env_id?: string; q?: string; page?: number; page_size?: number },
  client: ApiClient = apiClient
): Promise<{ rows: CustomerProfileDto[]; pagination: { page: number; page_size: number; total: number } }> {
  return client.get("/customer-profiles", { query });
}

export function emptyCustomerProfile(input: {
  env_id: string;
  platform: "whatsapp" | "telegram";
  conversation_id: string;
  peer_name?: string | null;
}): CustomerProfileRecord {
  return {
    env_id: input.env_id,
    platform: input.platform,
    conversation_id: input.conversation_id,
    peer_name: input.peer_name ?? null,
    name: "",
    region: "",
    language: "",
    phone_masked: "",
    email_masked: "",
    summary: "",
    tags: [],
    recharge_history_placeholder: "",
    source: "",
    risk: "",
    ai_summary: "",
    follow_ups: [],
    agent_note: "",
    ai_init_status: "none",
    ai_init_at: null
  };
}
