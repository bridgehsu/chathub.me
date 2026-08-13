import { apiClient, type ApiClient } from "./apiClient.js";
import type { ProtocolAccount } from "./types.js";

export const listProtocolAccounts = (client: ApiClient = apiClient): Promise<ProtocolAccount[]> =>
  client.get("/protocol-accounts");
export const createProtocolAccount = (
  input: { name: string; phone_e164: string },
  client: ApiClient = apiClient
): Promise<ProtocolAccount> => client.post("/protocol-accounts", input);
export const revokeProtocolAccount = (
  id: string,
  client: ApiClient = apiClient
): Promise<ProtocolAccount> => client.post(`/protocol-accounts/${encodeURIComponent(id)}/revoke`);
export const disconnectProtocolAccount = (
  id: string,
  client: ApiClient = apiClient
): Promise<{ disconnected: boolean }> =>
  client.post(`/protocol-accounts/${encodeURIComponent(id)}/disconnect`);
export const connectProtocolAccount = (
  id: string,
  client: ApiClient = apiClient
): Promise<{ connected: boolean }> =>
  client.post(`/protocol-accounts/${encodeURIComponent(id)}/connect`);
export const startProtocolPairing = (
  id: string,
  client: ApiClient = apiClient
): Promise<{ pairing_code: string }> =>
  client.post(`/protocol-accounts/${encodeURIComponent(id)}/pairing`);
export const startProtocolQr = (
  id: string,
  client: ApiClient = apiClient
): Promise<{ qr: string }> => client.post(`/protocol-accounts/${encodeURIComponent(id)}/qr`);
export const getProtocolQr = (id: string, client: ApiClient = apiClient): Promise<{ qr: string }> =>
  client.get(`/protocol-accounts/${encodeURIComponent(id)}/qr`);
