import { apiClient, type ApiClient } from "./apiClient.js";
import type { AssignmentConfig, CustomerRow } from "./types.js";

export function getAssignmentConfig(client: ApiClient = apiClient): Promise<AssignmentConfig> {
  return client.get<AssignmentConfig>("/assignment/config");
}

export function updateAssignmentConfig(
  config: AssignmentConfig,
  client: ApiClient = apiClient
): Promise<AssignmentConfig> {
  return client.put<AssignmentConfig>("/assignment/config", config);
}

export interface CustomerFilters {
  platform?: string;
  assigned_user_id?: string;
  status?: "active" | "closed";
  page?: number;
  page_size?: number;
}

export function listCustomers(filters: CustomerFilters = {}, client: ApiClient = apiClient) {
  return client.getEnvelope<CustomerRow[]>("/customers", {
    query: filters as Record<string, string | number | undefined>,
  });
}

export function reassignCustomer(
  customer_id: string,
  target_user_id: string,
  reason_code: string,
  client: ApiClient = apiClient
): Promise<{ customer_id: string; assigned_user_id: string }> {
  return client.post("/assignment/reassign", { customer_id, target_user_id, reason_code });
}
