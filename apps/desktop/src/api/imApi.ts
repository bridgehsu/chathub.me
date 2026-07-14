/*
 * desktop → backend 内部 IM API（#7 / MVP15）。REST 走 apiClient；实时走 imSocket。
 * DTO 与 apps/backend/src/im/routes.ts 的响应保持一致（snake_case）。
 */
import { apiClient } from "./apiClient.js";

export type ImConvType = "direct" | "group";
export type ImMsgType = "text" | "image" | "file" | "system";
export type ImRole = "owner" | "admin" | "member";

export interface ImConversationRow {
  id: string;
  type: ImConvType;
  title: string | null;
  peer: { user_id: string; username: string } | null;
  member_count: number;
  last_message: { preview: string; sender_id: string; created_at: string } | null;
  unread_count: number;
  muted: boolean;
  status: "active" | "dissolved";
  last_msg_at: string | null;
}

export interface ImMessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  type: ImMsgType;
  body: string | null;
  edited: boolean;
  deleted: boolean;
  created_at: string;
  edited_at: string | null;
}

export interface ImMemberRow {
  user_id: string;
  username: string | null;
  role: ImRole | string;
  last_read_message_id: string | null;
  joined_at: string;
}

export interface ImConversationDetail {
  id: string;
  type: ImConvType;
  title: string | null;
  status: string;
  created_by: string;
  members: ImMemberRow[];
}

export interface ImDirectoryUser {
  user_id: string;
  username: string;
  role: string;
  online: boolean;
}

export function listConversations(): Promise<ImConversationRow[]> {
  return apiClient.get<ImConversationRow[]>("/im/conversations");
}

export function createDirect(peerUserId: string): Promise<{ id: string; type: ImConvType; existed: boolean }> {
  return apiClient.post("/im/conversations", { type: "direct", peer_user_id: peerUserId });
}

export function createGroup(title: string, memberIds: string[]): Promise<{ id: string; type: ImConvType }> {
  return apiClient.post("/im/conversations", { type: "group", title, member_ids: memberIds });
}

export function getConversation(id: string): Promise<ImConversationDetail> {
  return apiClient.get(`/im/conversations/${id}`);
}

export function renameConversation(id: string, title: string): Promise<{ id: string; title: string }> {
  return apiClient.patch(`/im/conversations/${id}`, { title });
}

export function dissolveConversation(id: string): Promise<{ id: string; status: string }> {
  return apiClient.post(`/im/conversations/${id}/dissolve`);
}

export function loadHistory(
  convId: string,
  opts: { before?: string; limit?: number; q?: string } = {}
): Promise<ImMessageRow[]> {
  return apiClient.get<ImMessageRow[]>(`/im/conversations/${convId}/messages`, {
    query: {
      before: opts.before,
      limit: opts.limit,
      q: opts.q
    }
  });
}

export function sendMessage(convId: string, clientMsgId: string, body: string): Promise<ImMessageRow> {
  return apiClient.post(`/im/conversations/${convId}/messages`, { client_msg_id: clientMsgId, body });
}

export function editMessage(msgId: string, body: string): Promise<ImMessageRow> {
  return apiClient.patch(`/im/messages/${msgId}`, { body });
}

export function deleteMessage(msgId: string): Promise<ImMessageRow> {
  return apiClient.del(`/im/messages/${msgId}`);
}

export function markRead(convId: string, lastReadMessageId: string): Promise<{ last_read_message_id: string }> {
  return apiClient.post(`/im/conversations/${convId}/read`, { last_read_message_id: lastReadMessageId });
}

export function addMembers(convId: string, userIds: string[]): Promise<{ added: number }> {
  return apiClient.post(`/im/conversations/${convId}/members`, { user_ids: userIds });
}

export function removeMember(convId: string, userId: string): Promise<{ removed: string }> {
  return apiClient.del(`/im/conversations/${convId}/members/${userId}`);
}

/** 群主设置/取消管理员（role=admin|member）。 */
export function setMemberRole(convId: string, userId: string, role: "admin" | "member"): Promise<{ user_id: string; role: string }> {
  return apiClient.patch(`/im/conversations/${convId}/members/${userId}`, { role });
}

/** 群主转让：仅可转给当前管理员；本人变为管理员。 */
export function transferOwnership(convId: string, userId: string): Promise<{ id: string; owner_user_id: string }> {
  return apiClient.post(`/im/conversations/${convId}/transfer`, { user_id: userId });
}

export function listDirectory(): Promise<ImDirectoryUser[]> {
  return apiClient.get<ImDirectoryUser[]>("/im/users");
}

export function listPresence(userIds: string[]): Promise<{ user_id: string; status: string; last_seen_at: string | null }[]> {
  if (userIds.length === 0) return Promise.resolve([]);
  return apiClient.get("/im/presence", { query: { user_ids: userIds.join(",") } });
}
