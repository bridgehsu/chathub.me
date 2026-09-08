/*
 * admin-web → backend HTTP client。
 *
 * 职责（M4.7 要求）：
 *  1. 自动附带 Authorization: Bearer <access>。
 *  2. 401 自动尝试一次 refresh，成功后重放原请求。
 *  3. refresh 失败 → 清空 token + 触发 onUnauthorized（回登录页）。
 *  4. 403 → ApiError("forbidden")（权限不足）。
 *  5. 5xx → ApiError("server_error")（服务异常）。
 *  6. fetch 失败 / 后端不可达 → ApiError("network")。
 *
 * 红线（绝不违反）：
 *  - 不 console.log token / 密码 / 响应体。任何调试输出都不得包含敏感字段。
 *  - 依赖通过构造函数注入（fetch / tokenStore / onUnauthorized），便于在 node 环境单测。
 */
import { ApiError, codeFromStatus } from "./errors.js";
import { TokenStore } from "./tokenStore.js";
import type { ApiEnvelope } from "./types.js";

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  baseUrl?: string;
  fetchFn?: FetchFn;
  tokens?: TokenStore;
  onUnauthorized?: () => void;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  /** 是否附带 access token。登录/刷新等无需鉴权时传 false。默认 true。 */
  auth?: boolean;
  query?: Record<string, string | number | undefined>;
}

function normalizeBaseUrl(value?: string): string | undefined {
  if (!value) return undefined;
  return value.replace(/\/+$/, "");
}

export function resolveBaseUrl(explicit?: string): string {
  if (explicit) return normalizeBaseUrl(explicit) ?? "";

  const env = typeof import.meta !== "undefined" ? import.meta.env : undefined;
  const mode = env?.MODE ?? "production";

  const generic = normalizeBaseUrl(env?.VITE_API_BASE_URL);
  if (generic !== undefined) return generic;

  const production = normalizeBaseUrl(env?.VITE_API_BASE_URL_PROD);
  const test = normalizeBaseUrl(env?.VITE_API_BASE_URL_TEST);
  const development = normalizeBaseUrl(env?.VITE_API_BASE_URL_DEV);

  if (mode === "production") return production ?? "";
  if (mode === "test") return test ?? "http://localhost:4000";
  if (mode === "development") return development ?? test ?? "http://localhost:4000";

  return production ?? test ?? "";
}

export class ApiClient {
  readonly baseUrl: string;
  readonly tokens: TokenStore;
  private readonly fetchFn: FetchFn;
  /** AuthContext 注入：refresh 彻底失败时回登录页。可在构造后覆盖。 */
  onUnauthorized: () => void;
  private refreshing: Promise<boolean> | null = null;

  constructor(opts: ApiClientOptions = {}) {
    this.baseUrl = resolveBaseUrl(opts.baseUrl);
    this.tokens = opts.tokens ?? new TokenStore();
    this.fetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
    this.onUnauthorized =
      opts.onUnauthorized ??
      (() => {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("hx-admin:unauthorized"));
        }
      });
  }

  get<T>(path: string, opts: Omit<RequestOptions, "method" | "body"> = {}): Promise<T> {
    return this.request<T>(path, { ...opts, method: "GET" });
  }
  /** 需要分页等信封顶层字段时使用：返回整个 { ok, data, pagination } 信封。 */
  getEnvelope<T>(
    path: string,
    opts: Omit<RequestOptions, "method" | "body"> = {}
  ): Promise<ApiEnvelope<T>> {
    return this.requestEnvelope<T>(path, { ...opts, method: "GET" });
  }
  fetchBlob(path: string, opts: Omit<RequestOptions, "method" | "body"> = {}): Promise<Blob> {
    return this.requestBlob(path, { ...opts, method: "GET" });
  }
  post<T>(path: string, body?: unknown, opts: Omit<RequestOptions, "method"> = {}): Promise<T> {
    return this.request<T>(path, { ...opts, method: "POST", body });
  }
  postForm<T>(path: string, form: FormData, opts: Omit<RequestOptions, "method" | "body"> = {}): Promise<T> {
    return this.requestForm<T>(path, form, opts);
  }
  patch<T>(path: string, body?: unknown, opts: Omit<RequestOptions, "method"> = {}): Promise<T> {
    return this.request<T>(path, { ...opts, method: "PATCH", body });
  }
  put<T>(path: string, body?: unknown, opts: Omit<RequestOptions, "method"> = {}): Promise<T> {
    return this.request<T>(path, { ...opts, method: "PUT", body });
  }
  del<T>(path: string, opts: Omit<RequestOptions, "method" | "body"> = {}): Promise<T> {
    return this.request<T>(path, { ...opts, method: "DELETE" });
  }

  private buildUrl(path: string, query?: RequestOptions["query"]): string {
    if (!query) return this.baseUrl + path;
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    }
    const s = qs.toString();
    return this.baseUrl + path + (s ? `?${s}` : "");
  }

  private async doFetch(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchFn(url, init);
    } catch {
      // 网络层失败（后端未启动 / 断网 / CORS 拒绝）。不泄漏底层错误细节。
      throw new ApiError("network");
    }
  }

  private async request<T>(path: string, opts: RequestOptions, isRefreshRetry = false): Promise<T> {
    const env = await this.requestEnvelope<T>(path, opts, isRefreshRetry);
    return env.data as T;
  }

  private async requestEnvelope<T>(
    path: string,
    opts: RequestOptions,
    isRefreshRetry = false
  ): Promise<ApiEnvelope<T>> {
    const auth = opts.auth ?? true;
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    if (auth) {
      const access = this.tokens.getAccess();
      if (access) headers["authorization"] = `Bearer ${access}`;
    }

    const res = await this.doFetch(this.buildUrl(path, opts.query), {
      method: opts.method ?? "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });

    if (res.status === 401 && auth && !isRefreshRetry) {
      const unauthorizedError = await this.unauthorizedErrorFromResponse(res);
      const refreshed = await this.tryRefresh();
      if (refreshed) return this.requestEnvelope<T>(path, opts, true);
      this.handleUnauthorized();
      throw unauthorizedError;
    }

    return this.parse<T>(res);
  }

  private async requestBlob(
    path: string,
    opts: RequestOptions,
    isRefreshRetry = false
  ): Promise<Blob> {
    const auth = opts.auth ?? true;
    const headers: Record<string, string> = {};
    if (auth) {
      const access = this.tokens.getAccess();
      if (access) headers["authorization"] = `Bearer ${access}`;
    }

    const res = await this.doFetch(this.buildUrl(path, opts.query), {
      method: opts.method ?? "GET",
      headers,
    });

    if (res.status === 401 && auth && !isRefreshRetry) {
      const unauthorizedError = await this.unauthorizedErrorFromResponse(res);
      const refreshed = await this.tryRefresh();
      if (refreshed) return this.requestBlob(path, opts, true);
      this.handleUnauthorized();
      throw unauthorizedError;
    }

    if (!res.ok) {
      throw new ApiError(codeFromStatus(res.status), res.status);
    }

    return res.blob();
  }

  private async requestForm<T>(
    path: string,
    form: FormData,
    opts: Omit<RequestOptions, "method" | "body">,
    isRefreshRetry = false
  ): Promise<T> {
    const auth = opts.auth ?? true;
    const headers: Record<string, string> = {};
    if (auth) {
      const access = this.tokens.getAccess();
      if (access) headers["authorization"] = `Bearer ${access}`;
    }

    const res = await this.doFetch(this.baseUrl + path, {
      method: "POST",
      headers,
      body: form,
    });

    if (res.status === 401 && auth && !isRefreshRetry) {
      const unauthorizedError = await this.unauthorizedErrorFromResponse(res);
      const refreshed = await this.tryRefresh();
      if (refreshed) return this.requestForm<T>(path, form, opts, true);
      this.handleUnauthorized();
      throw unauthorizedError;
    }

    const env = await this.parse<T>(res);
    return env.data as T;
  }

  private async unauthorizedErrorFromResponse(res: Response): Promise<ApiError> {
    try {
      const json = (await res.clone().json()) as ApiEnvelope<unknown>;
      const serverMessage =
        typeof json?.message === "string" && json.message.trim() ? json.message.trim() : undefined;
      return new ApiError(
        "unauthorized",
        401,
        json?.reason_code ?? (typeof json?.error === "string" ? json.error : undefined),
        serverMessage
      );
    } catch {
      return new ApiError("unauthorized", 401);
    }
  }

  private async parse<T>(res: Response): Promise<ApiEnvelope<T>> {
    let json: ApiEnvelope<T> | undefined;
    try {
      json = (await res.json()) as ApiEnvelope<T>;
    } catch {
      json = undefined;
    }
    if (!res.ok || json?.ok === false) {
      const serverMessage =
        typeof json?.message === "string" && json.message.trim() ? json.message.trim() : undefined;
      throw new ApiError(
        codeFromStatus(res.status, json?.error),
        res.status,
        json?.reason_code ?? (typeof json?.error === "string" ? json.error : undefined),
        serverMessage
      );
    }
    return json ?? ({ ok: true } as ApiEnvelope<T>);
  }

  /** 单飞 refresh：并发 401 共享同一次刷新，避免 refresh token 竞态轮换。 */
  private tryRefresh(): Promise<boolean> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const refresh = this.tokens.getRefresh();
      if (!refresh) return false;
      try {
        const res = await this.fetchFn(`${this.baseUrl}/auth/refresh`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ refresh }),
        });
        if (!res.ok) return false;
        const json = (await res.json()) as ApiEnvelope<{ access: string; refresh: string }>;
        if (!json.ok || !json.data) return false;
        this.tokens.set(json.data.access, json.data.refresh);
        return true;
      } catch {
        return false;
      }
    })();
    return this.refreshing.finally(() => {
      this.refreshing = null;
    });
  }

  private handleUnauthorized(): void {
    this.tokens.clear();
    this.onUnauthorized();
  }
}

/** 应用级单例（页面/Context 使用）。测试请自行 new ApiClient 注入假依赖。 */
export const apiClient = new ApiClient();
