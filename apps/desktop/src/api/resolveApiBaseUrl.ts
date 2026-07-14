import { apiClient } from "./apiClient.js";

/**
 * Electron 主进程直连后端的绝对地址。
 * 网关（如 :18044）API 在 /api 下；不能只用 VITE_API_PROXY_TARGET 根地址，否则 /archive/messages 会 405。
 */
export function resolveElectronApiBaseUrl(): string {
  const rawBase = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");
  if (/^https?:\/\//i.test(rawBase)) return rawBase;

  const proxyTarget = (import.meta.env.VITE_API_PROXY_TARGET || "").replace(/\/+$/, "");
  if (proxyTarget) {
    if (!rawBase || rawBase === "/api" || rawBase.endsWith("/api")) return `${proxyTarget}/api`;
    return proxyTarget;
  }

  if (/^https?:\/\//i.test(apiClient.baseUrl)) return apiClient.baseUrl.replace(/\/+$/, "");
  return "http://127.0.0.1:4000";
}
