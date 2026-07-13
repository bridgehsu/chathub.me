import { apiClient } from "./apiClient.js";

/** 供 Electron 主进程使用的绝对 API 地址（与 Vite 代理目标一致）。 */
export function resolveElectronApiBaseUrl(): string {
  const proxyTarget = import.meta.env.VITE_API_PROXY_TARGET;
  if (proxyTarget) return proxyTarget.replace(/\/+$/, "");
  if (/^https?:\/\//i.test(apiClient.baseUrl)) return apiClient.baseUrl.replace(/\/+$/, "");
  return "http://127.0.0.1:4000";
}
