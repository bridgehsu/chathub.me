/*
 * Users API。响应只含 SafeUser（无 password_hash / email_encrypted）。
 */
import { apiClient, type ApiClient } from "./apiClient.js";
import type { Role, SafeUser, UserStatus } from "./types.js";

export function listUsers(client: ApiClient = apiClient): Promise<SafeUser[]> {
  return client.get<SafeUser[]>("/users");
}

export interface CreateUserInput {
  username: string;
  nickname: string;
  password: string;
  role: Role;
  email?: string;
}
export function createUser(
  input: CreateUserInput,
  client: ApiClient = apiClient
): Promise<SafeUser> {
  return client.post<SafeUser>("/users", input);
}

export function updateUser(
  id: string,
  patch: {
    role?: Role;
    status?: UserStatus;
    nickname?: string;
    translation_enabled?: boolean;
    delete_unrestricted?: boolean;
    allowed_send_languages?: string[];
  },
  client: ApiClient = apiClient
): Promise<SafeUser> {
  return client.patch<SafeUser>(`/users/${id}`, patch);
}

export function disableUser(id: string, client: ApiClient = apiClient): Promise<SafeUser> {
  return client.post<SafeUser>(`/users/${id}/disable`);
}

export function enableUser(id: string, client: ApiClient = apiClient): Promise<SafeUser> {
  return client.post<SafeUser>(`/users/${id}/enable`);
}
