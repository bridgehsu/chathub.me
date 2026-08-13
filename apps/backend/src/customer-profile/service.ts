import type { CustomerProfile } from "@prisma/client";
import { decryptJson, encryptJson, hashForLookup } from "../common/utils/encryption.js";

export const CUSTOMER_PROFILE_PLATFORMS = ["whatsapp", "telegram"] as const;
export type CustomerProfilePlatform = (typeof CUSTOMER_PROFILE_PLATFORMS)[number];

export type CustomerProfileAiInitStatus = "none" | "pending" | "done" | "manual";

export interface CustomerProfileFields {
  name: string;
  region: string;
  language: string;
  phone_masked: string;
  email_masked: string;
  summary: string;
  tags: string[];
  recharge_history_placeholder: string;
  source: string;
  risk: string;
  ai_summary: string;
  follow_ups: string[];
  agent_note: string;
}

export function emptyProfileFields(): CustomerProfileFields {
  return {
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
    agent_note: ""
  };
}

function parseJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, 50);
  } catch {
    return [];
  }
}

export function rowToProfileFields(row: CustomerProfile): CustomerProfileFields {
  return {
    name: row.name,
    region: row.region,
    language: row.language,
    phone_masked: row.phoneMasked,
    email_masked: row.emailMasked,
    summary: row.summary,
    tags: parseJsonArray(row.tagsJson),
    recharge_history_placeholder: row.rechargeHistoryPlaceholder,
    source: row.source,
    risk: row.risk,
    ai_summary: row.aiSummary,
    follow_ups: parseJsonArray(row.followUpsJson),
    agent_note: row.agentNote
  };
}

export function profileFieldsToRowData(fields: Partial<CustomerProfileFields>) {
  const base = emptyProfileFields();
  const merged = { ...base, ...fields };
  return {
    name: merged.name.slice(0, 128),
    region: merged.region.slice(0, 128),
    language: merged.language.slice(0, 128),
    phoneMasked: merged.phone_masked.slice(0, 64),
    emailMasked: merged.email_masked.slice(0, 128),
    summary: merged.summary.slice(0, 4000),
    tagsJson: JSON.stringify(merged.tags.slice(0, 32)),
    rechargeHistoryPlaceholder: merged.recharge_history_placeholder.slice(0, 512),
    source: merged.source.slice(0, 256),
    risk: merged.risk.slice(0, 2000),
    aiSummary: merged.ai_summary.slice(0, 4000),
    followUpsJson: JSON.stringify(merged.follow_ups.slice(0, 50)),
    agentNote: merged.agent_note.slice(0, 4000)
  };
}

export function conversationRefOf(conversationId: string): string {
  return hashForLookup(conversationId.trim());
}

export function encryptConversationId(conversationId: string): string {
  return encryptJson(conversationId.trim());
}

export function decryptConversationId(enc: string): string {
  return String(decryptJson<string>(enc) || "").trim();
}

export function encryptPeerName(peerName: string | null | undefined): string | null {
  const trimmed = String(peerName || "").trim();
  if (!trimmed) return null;
  return encryptJson(trimmed.slice(0, 128));
}

export function decryptPeerName(enc: string | null | undefined): string | null {
  if (!enc) return null;
  try {
    const v = String(decryptJson<string>(enc) || "").trim();
    return v || null;
  } catch {
    return null;
  }
}

export function maskConversationId(conversationId: string): string {
  const s = conversationId.trim();
  if (s.length <= 8) return "••••";
  return `${s.slice(0, 4)}•••${s.slice(-4)}`;
}

export interface CustomerProfileDto extends CustomerProfileFields {
  id: string;
  env_id: string;
  platform: CustomerProfilePlatform;
  conversation_id: string;
  conversation_id_masked: string;
  peer_name: string | null;
  ai_init_status: CustomerProfileAiInitStatus;
  ai_init_at: string | null;
  updated_by_user_id: string | null;
  updated_by_username: string | null;
  created_at: string;
  updated_at: string;
}

export function rowToDto(
  row: CustomerProfile,
  opts?: { usernameById?: Map<string, string | null>; maskConversation?: boolean }
): CustomerProfileDto {
  const conversationId = decryptConversationId(row.conversationIdEnc);
  const fields = rowToProfileFields(row);
  const username =
    row.updatedByUserId && opts?.usernameById ? (opts.usernameById.get(row.updatedByUserId) ?? null) : null;
  return {
    id: row.id,
    env_id: row.envId,
    platform: row.platform as CustomerProfilePlatform,
    conversation_id: opts?.maskConversation ? maskConversationId(conversationId) : conversationId,
    conversation_id_masked: maskConversationId(conversationId),
    peer_name: decryptPeerName(row.peerNameEnc),
    ...fields,
    ai_init_status: row.aiInitStatus as CustomerProfileAiInitStatus,
    ai_init_at: row.aiInitAt ? row.aiInitAt.toISOString() : null,
    updated_by_user_id: row.updatedByUserId,
    updated_by_username: username,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString()
  };
}
