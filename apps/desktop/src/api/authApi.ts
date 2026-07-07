import { apiClient, type ApiClient } from "./apiClient.js";
import type { AuthUser, LoginResult } from "./types.js";

export interface LoginInput {
  username: string;
  password: string;
}

export function login(input: LoginInput, client: ApiClient = apiClient): Promise<LoginResult> {
  return client.post<LoginResult>("/auth/login", input, { auth: false });
}

export function getMe(client: ApiClient = apiClient): Promise<AuthUser> {
  return client.get<AuthUser>("/auth/me");
}

export function logout(client: ApiClient = apiClient): Promise<unknown> {
  return client.post<unknown>("/auth/logout", {});
}
