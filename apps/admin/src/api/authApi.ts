/*
 * Auth API。token 的存取集中在这里 + tokenStore，page 层不直接碰 token。
 * 红线：不打印 username/password/token。
 */
import { apiClient, type ApiClient } from "./apiClient.js";
import type { AuthUser, LoginResult } from "./types.js";

export async function login(
  username: string,
  password: string,
  client: ApiClient = apiClient
): Promise<LoginResult> {
  const data = await client.post<LoginResult>(
    "/auth/login",
    { username, password },
    { auth: false }
  );
  client.tokens.set(data.access, data.refresh);
  return data;
}

export function me(client: ApiClient = apiClient): Promise<AuthUser> {
  return client.get<AuthUser>("/auth/me");
}

export async function logout(client: ApiClient = apiClient): Promise<void> {
  try {
    await client.post<void>("/auth/logout");
  } finally {
    // 无论后端是否成功，本地一律清空登录态。
    client.tokens.clear();
  }
}
