/*
 * Permissions API。所有认证角色只读；返回 role × capability 矩阵。
 */
import { apiClient, type ApiClient } from "./apiClient.js";
import type { CapabilityMatrix } from "./types.js";

export async function getPermissionMatrix(client: ApiClient = apiClient): Promise<CapabilityMatrix> {
  const data = await client.get<{ matrix: CapabilityMatrix }>("/permissions");
  return data.matrix;
}
