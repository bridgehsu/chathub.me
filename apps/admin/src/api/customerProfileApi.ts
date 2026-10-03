import type { CustomerProfileRecord } from "@hx/shared-types";
import { apiClient } from "./apiClient.js";
import type { ApiClient } from "./apiClient.js";

export type CustomerProfileRow = CustomerProfileRecord & { id: string };

export function getCustomerProfile(
  id: string,
  client: ApiClient = apiClient
): Promise<CustomerProfileRow> {
  return client.get(`/customer-profiles/${encodeURIComponent(id)}`);
}

export function listCustomerProfiles(
  query: {
    platform?: "whatsapp" | "telegram";
    env_id?: string;
    q?: string;
    page?: number;
    page_size?: number;
  },
  client: ApiClient = apiClient
): Promise<{
  rows: CustomerProfileRow[];
  pagination: { page: number; page_size: number; total: number };
}> {
  return client.get("/customer-profiles", { query });
}
