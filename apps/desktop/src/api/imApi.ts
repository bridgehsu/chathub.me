/*
 * desktop → backend 内部 IM API（#7 / MVP15）。REST 走 apiClient；实时走 imSocket。
 * DTO 与 apps/backend/src/im/routes.ts 的响应保持一致（snake_case）。
 */
import { apiClient } from "./apiClient.js";

export type ImConvType = "direct" | "group";
export type ImMsgType = "text" | "image" | "file" | "system";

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

export function getConversation(id: string): Promise<{
  id: string; type: ImConvType; title: string | null; status: string; created_by: string;
  members: { user_id: string; username: string | null; role: string; last_read_message_id: string | null; joined_at: string }[];
}> {
  return apiClient.get(`/im/conversations/${id}`);
}

export function loadHistory(convId: string, opts: { before?: string; limit?: number; q?: string } = {}): Promise<ImMessageRow[]> {
  const p = new URLSearchParams();
  if (opts.before) p.set("before", opts.before);
  if (opts.limit) p.set("limit", String(opts.limit));
  if (opts.q) p.set("q", opts.q);
  const qs = p.toString();
  return apiClient.get<ImMessageRow[]>(`/im/conversations/${convId}/messages${qs ? `?${qs}` : ""}`);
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

export function listDirectory(): Promise<ImDirectoryUser[]> {
  return apiClient.get<ImDirectoryUser[]>("/im/users");
}
