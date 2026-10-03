/*
 * Permissions API。GET 所有认证角色可读；PATCH 仅 Admin（PERMISSIONS_WRITE）可改 Manager/Agent。
 */
import { apiClient, type ApiClient } from "./apiClient.js";
import type { CapabilityMatrix, Role } from "./types.js";

export async function getPermissionMatrix(
  client: ApiClient = apiClient
): Promise<CapabilityMatrix> {
  const data = await client.get<{ matrix: CapabilityMatrix }>("/permissions");
  return data.matrix;
}

export async function patchPermission(
  input: { role: Exclude<Role, "Admin">; capability: string; allowed: boolean },
  client: ApiClient = apiClient
): Promise<{
  role: string;
  capability: string;
  allowed: boolean;
  users_bumped: number;
  matrix: CapabilityMatrix;
}> {
  return client.patch("/permissions", input);
}
