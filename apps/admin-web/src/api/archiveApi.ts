import { apiClient, type ApiClient } from "./apiClient.js";
import type {
  ArchiveBrowseConversation,
  ArchiveBrowseMessagesResult,
  ArchiveBrowseOperator,
  ArchiveExportConversation,
  ArchiveExportOperator,
  ArchiveExportPayload,
  ArchivedGroupEventRow,
  ArchivedGroupMembersPayload,
  ArchivedGroupRow,
  ArchivedMessageRow,
  GroupArchiveStatus,
  RevisionRow,
} from "./types.js";

/** 外联归档平台：WhatsApp / Telegram */
export type ExternalArchivePlatform = "whatsapp" | "telegram";

export interface ArchiveFilters {
  operator_user_id?: string;
  env_id?: string;
  chat_type?: "group" | "direct";
  direction?: "in" | "out";
  deleted?: boolean;
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}

export interface GroupArchiveFilters {
  operator_user_id?: string;
  env_id?: string;
  status?: GroupArchiveStatus;
  /** 外联群留痕：whatsapp | telegram */
  platform?: ExternalArchivePlatform;
  page?: number;
  page_size?: number;
}

export interface ArchiveFilterOptions {
  operators: Array<{ user_id: string; name: string; status?: string }>;
  env_ids: string[];
}

export function getArchiveFilterOptions(
  client: ApiClient = apiClient
): Promise<ArchiveFilterOptions> {
  return client.get<ArchiveFilterOptions>("/archive/filter-options");
}

export interface ImArchiveFilterOptions {
  accounts: Array<{ user_id: string; name: string; status?: string }>;
}

export function getImArchiveFilterOptions(
  client: ApiClient = apiClient
): Promise<ImArchiveFilterOptions> {
  return client.get<ImArchiveFilterOptions>("/archive/im/filter-options");
}

export function listImArchivedMessages(
  filters: ArchiveFilters = {},
  client: ApiClient = apiClient
) {
  const query: Record<string, string | number | undefined> = {
    ...filters,
    env_id: undefined,
    deleted:
      filters.deleted !== undefined ? (String(filters.deleted) as unknown as string) : undefined,
  };
  return client.getEnvelope<ArchivedMessageRow[]>("/archive/im/messages", { query });
}

export function listImArchivedGroups(
  filters: GroupArchiveFilters = {},
  client: ApiClient = apiClient
) {
  return client.getEnvelope<ArchivedGroupRow[]>("/archive/im/groups", {
    query: { ...filters, env_id: undefined },
  });
}

export function getImArchivedGroup(
  id: string,
  client: ApiClient = apiClient
): Promise<ArchivedGroupRow> {
  return client.get<ArchivedGroupRow>(`/archive/im/groups/${id}`);
}

export function getImArchivedGroupEvents(
  id: string,
  client: ApiClient = apiClient
): Promise<ArchivedGroupEventRow[]> {
  return client.get<ArchivedGroupEventRow[]>(`/archive/im/groups/${id}/events`);
}

export function listArchivedMessages(filters: ArchiveFilters = {}, client: ApiClient = apiClient) {
  const query: Record<string, string | number | undefined> = {
    ...filters,
    deleted:
      filters.deleted !== undefined ? (String(filters.deleted) as unknown as string) : undefined,
  };
  return client.getEnvelope<ArchivedMessageRow[]>("/archive/messages", { query });
}

export function getArchivedMessage(
  id: string,
  client: ApiClient = apiClient
): Promise<ArchivedMessageRow> {
  return client.get<ArchivedMessageRow>(`/archive/messages/${id}`);
}

export function getMessageRevisions(
  id: string,
  client: ApiClient = apiClient
): Promise<RevisionRow[]> {
  return client.get<RevisionRow[]>(`/archive/messages/${id}/revisions`);
}

export function getImMessageRevisions(
  id: string,
  client: ApiClient = apiClient
): Promise<RevisionRow[]> {
  return client.get<RevisionRow[]>(`/archive/im/messages/${id}/revisions`);
}

export function listArchivedGroups(
  filters: GroupArchiveFilters = {},
  client: ApiClient = apiClient
) {
  return client.getEnvelope<ArchivedGroupRow[]>("/archive/groups", {
    query: { ...filters, platform: filters.platform ?? "whatsapp" },
  });
}

export function getArchivedGroup(
  id: string,
  platform: ExternalArchivePlatform = "whatsapp",
  client: ApiClient = apiClient
): Promise<ArchivedGroupRow> {
  return client.get<ArchivedGroupRow>(`/archive/groups/${id}`, { query: { platform } });
}

export function getArchivedGroupEvents(
  id: string,
  platform: ExternalArchivePlatform = "whatsapp",
  client: ApiClient = apiClient
): Promise<ArchivedGroupEventRow[]> {
  return client.get<ArchivedGroupEventRow[]>(`/archive/groups/${id}/events`, {
    query: { platform },
  });
}

export function getArchivedGroupMembers(
  id: string,
  platform: ExternalArchivePlatform = "whatsapp",
  client: ApiClient = apiClient
): Promise<ArchivedGroupMembersPayload> {
  return client.get<ArchivedGroupMembersPayload>(`/archive/groups/${id}/members`, {
    query: { platform },
  });
}

export function getImArchivedGroupMembers(
  id: string,
  client: ApiClient = apiClient
): Promise<ArchivedGroupMembersPayload> {
  return client.get<ArchivedGroupMembersPayload>(`/archive/im/groups/${id}/members`);
}

export function listArchiveExportOperators(
  chatType: "direct" | "group",
  client: ApiClient = apiClient
): Promise<ArchiveExportOperator[]> {
  return client.get<ArchiveExportOperator[]>("/archive/export/operators", {
    query: { chat_type: chatType },
  });
}

export function listArchiveExportConversations(
  chatType: "direct" | "group",
  operatorUserId: string,
  client: ApiClient = apiClient
): Promise<ArchiveExportConversation[]> {
  return client.get<ArchiveExportConversation[]>("/archive/export/conversations", {
    query: { chat_type: chatType, operator_user_id: operatorUserId },
  });
}

export function exportArchiveConversation(
  input: { chat_type: "direct" | "group"; operator_user_id: string; conversation_ref: string },
  client: ApiClient = apiClient
): Promise<ArchiveExportPayload> {
  return client.post<ArchiveExportPayload>("/archive/export", input);
}

/** IM 归档导出（与 WA /archive/export* 分离） */
export function listImArchiveExportOperators(
  chatType: "direct" | "group",
  client: ApiClient = apiClient
): Promise<ArchiveExportOperator[]> {
  return client.get<ArchiveExportOperator[]>("/archive/im/export/operators", {
    query: { chat_type: chatType },
  });
}

export function listImArchiveExportConversations(
  chatType: "direct" | "group",
  operatorUserId: string,
  client: ApiClient = apiClient
): Promise<ArchiveExportConversation[]> {
  return client.get<ArchiveExportConversation[]>("/archive/im/export/conversations", {
    query: { chat_type: chatType, operator_user_id: operatorUserId },
  });
}

export function exportImArchiveConversation(
  input: { chat_type: "direct" | "group"; operator_user_id: string; conversation_ref: string },
  client: ApiClient = apiClient
): Promise<ArchiveExportPayload> {
  return client.post<ArchiveExportPayload>("/archive/im/export", input);
}

/** 聊天归档浏览（ARCHIVE_READ，无导出审计）；platform 区分 WhatsApp / Telegram */
export function listArchiveBrowseOperators(
  platform: ExternalArchivePlatform = "whatsapp",
  client: ApiClient = apiClient
): Promise<ArchiveBrowseOperator[]> {
  return client.get<ArchiveBrowseOperator[]>("/archive/browse/operators", {
    query: { platform },
  });
}

export function listArchiveBrowseConversations(
  chatType: "direct" | "group",
  operatorUserId: string,
  platform: ExternalArchivePlatform = "whatsapp",
  client: ApiClient = apiClient
): Promise<ArchiveBrowseConversation[]> {
  return client.get<ArchiveBrowseConversation[]>("/archive/browse/conversations", {
    query: { chat_type: chatType, operator_user_id: operatorUserId, platform },
  });
}

export function listArchiveBrowseMessages(
  input: {
    operator_user_id: string;
    conversation_ref: string;
    conversation_refs?: string[];
    platform?: ExternalArchivePlatform;
    limit?: number;
    before_sent_at?: string;
    before_id?: string;
  },
  client: ApiClient = apiClient
): Promise<ArchiveBrowseMessagesResult> {
  return client.get<ArchiveBrowseMessagesResult>("/archive/browse/messages", {
    query: {
      operator_user_id: input.operator_user_id,
      conversation_ref: input.conversation_ref,
      conversation_refs: input.conversation_refs?.length
        ? input.conversation_refs.join(",")
        : undefined,
      platform: input.platform ?? "whatsapp",
      limit: input.limit,
      before_sent_at: input.before_sent_at,
      before_id: input.before_id,
    },
  });
}

export function listImArchiveBrowseOperators(
  client: ApiClient = apiClient
): Promise<ArchiveBrowseOperator[]> {
  return client.get<ArchiveBrowseOperator[]>("/archive/im/browse/operators");
}

export function listImArchiveBrowseConversations(
  chatType: "direct" | "group",
  operatorUserId: string,
  client: ApiClient = apiClient
): Promise<ArchiveBrowseConversation[]> {
  return client.get<ArchiveBrowseConversation[]>("/archive/im/browse/conversations", {
    query: { chat_type: chatType, operator_user_id: operatorUserId },
  });
}

export function listImArchiveBrowseMessages(
  input: {
    operator_user_id: string;
    conversation_ref: string;
    conversation_refs?: string[];
    limit?: number;
    before_sent_at?: string;
    before_id?: string;
  },
  client: ApiClient = apiClient
): Promise<ArchiveBrowseMessagesResult> {
  return client.get<ArchiveBrowseMessagesResult>("/archive/im/browse/messages", {
    query: {
      operator_user_id: input.operator_user_id,
      conversation_ref: input.conversation_ref,
      conversation_refs: input.conversation_refs?.length
        ? input.conversation_refs.join(",")
        : undefined,
      limit: input.limit,
      before_sent_at: input.before_sent_at,
      before_id: input.before_id,
    },
  });
}
