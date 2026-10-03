/*
 * 测试夹具：注入假 fetch + 内存 token 存储，构造受控的 ApiClient。
 * 不触碰真实网络 / 浏览器；node 环境即可运行。
 */
import { ApiClient } from "../src/api/apiClient.js";
import { TokenStore, type KeyValueStore } from "../src/api/tokenStore.js";

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export type FetchHandler = (req: RecordedRequest) => { status: number; body: unknown };

export function memoryStore(initial: Record<string, string> = {}): KeyValueStore {
  const m = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

export function makeClient(
  handler: FetchHandler,
  opts: { initialTokens?: { access: string; refresh: string } } = {}
) {
  const calls: RecordedRequest[] = [];
  const kv = memoryStore(
    opts.initialTokens
      ? { hx_admin_access: opts.initialTokens.access, hx_admin_refresh: opts.initialTokens.refresh }
      : {}
  );
  const tokens = new TokenStore(kv);
  let unauthorizedCount = 0;

  const fetchFn = async (input: string, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    const h = init?.headers as Record<string, string> | undefined;
    if (h) for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    const req: RecordedRequest = {
      url: input,
      method: init?.method ?? "GET",
      headers,
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    };
    calls.push(req);
    const { status, body } = handler(req);
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  };

  const client = new ApiClient({
    baseUrl: "http://test.local",
    fetchFn,
    tokens,
    onUnauthorized: () => {
      unauthorizedCount += 1;
    },
  });

  return { client, tokens, calls, getUnauthorizedCount: () => unauthorizedCount };
}

/** 网络失败 fetch：模拟后端不可达。 */
export function networkFailClient() {
  const tokens = new TokenStore(memoryStore());
  const client = new ApiClient({
    baseUrl: "http://test.local",
    fetchFn: () => Promise.reject(new Error("ECONNREFUSED")),
    tokens,
    onUnauthorized: () => undefined,
  });
  return { client };
}
