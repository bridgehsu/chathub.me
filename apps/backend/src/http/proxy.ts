import { ProxyAgent, type Dispatcher } from "undici";

/**
 * 出站代理调度器（仅供需要访问外网的请求按需使用，如 Google 翻译）。
 *
 * 为什么用 per-request dispatcher 而不是 setGlobalDispatcher：
 *   MinIO 等内网服务走 http://minio:9000，全局代理会把内网流量也导去代理而断连。
 *   这里只把 dispatcher 显式传给确实需要出外网的 fetch。
 *
 * 代理地址来源（优先级从高到低）：
 *   TRANSLATION_HTTPS_PROXY（专用，推荐）→ HTTPS_PROXY → https_proxy
 * 未配置则返回 undefined（fetch 直连，行为不变）。
 */
let cached: { url: string; agent: Dispatcher } | null = null;

export function resolveProxyUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = env.TRANSLATION_HTTPS_PROXY || env.HTTPS_PROXY || env.https_proxy;
  const url = raw?.trim();
  return url ? url : undefined;
}

/** 返回复用的 ProxyAgent（按 url 缓存，避免每次请求新建连接池）；未配置代理时返回 undefined。 */
export function getOutboundProxyDispatcher(env: NodeJS.ProcessEnv = process.env): Dispatcher | undefined {
  const url = resolveProxyUrl(env);
  if (!url) return undefined;
  if (cached && cached.url === url) return cached.agent;
  const agent = new ProxyAgent(url);
  cached = { url, agent };
  return agent;
}

/** 测试用：清除缓存的代理实例。 */
export function resetOutboundProxyDispatcher(): void {
  cached = null;
}
