import { apiClient, type ApiClient } from "./apiClient.js";
import type { CapabilityMatrix } from "./types.js";

export async function getPermissionMatrix(
  client: ApiClient = apiClient
): Promise<CapabilityMatrix> {
  const data = await client.get<{ matrix: CapabilityMatrix }>("/permissions");
  return data.matrix;
}
