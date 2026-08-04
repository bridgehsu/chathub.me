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
    // Electron 主进程不会经过 Vite dev proxy。开发环境开启 strip-prefix 时，
    // /api 只属于渲染进程的代理入口，主进程必须直连后端根地址。
    const stripPrefix = String(import.meta.env.VITE_API_PROXY_STRIP_PREFIX || "").toLowerCase() === "true";
    if (stripPrefix) return proxyTarget;
    if (!rawBase || rawBase === "/api" || rawBase.endsWith("/api")) return `${proxyTarget}/api`;
    return proxyTarget;
  }

  if (/^https?:\/\//i.test(apiClient.baseUrl)) return apiClient.baseUrl.replace(/\/+$/, "");
  return "http://127.0.0.1:4000";
}
