import { ProxyAgent, type Dispatcher } from "undici";

/**
 * 出站代理调度器（仅供需要访问外网的请求按需使用，如 Google 翻译、ElevenLabs TTS）。
 *
 * 为什么用 per-request dispatcher 而不是 setGlobalDispatcher：
 *   MinIO 等内网服务走 http://minio:9000，全局代理会把内网流量也导去代理而断连。
 *   这里只把 dispatcher 显式传给确实需要出外网的 fetch。
 *
 * 代理地址来源（优先级从高到低）：
 *   TRANSLATION_HTTPS_PROXY（专用，推荐）→ HTTPS_PROXY → https_proxy
 * 未配置则返回 undefined（fetch 直连，行为不变）。
 */
let cached: { url: string; agent: Dispatcher | undefined } | null = null;

export function resolveProxyUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = env.TRANSLATION_HTTPS_PROXY || env.HTTPS_PROXY || env.https_proxy;
  const url = raw?.trim();
  return url ? url : undefined;
}

/** 启动日志用：只保留 scheme/host/port，不含账号密码。 */
export function describeOutboundProxyForLog(env: NodeJS.ProcessEnv = process.env): string {
  const url = resolveProxyUrl(env);
  if (!url) return "unset";
  try {
    const parsed = new URL(url);
    const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
    return `${parsed.protocol}//${parsed.hostname}:${port}`;
  } catch {
    return "invalid";
  }
}

/**
 * 返回复用的 ProxyAgent（按 url 缓存，避免每次请求新建连接池）；未配置代理时返回 undefined。
 * 代理地址非法时不抛异常：记录一次告警、缓存 undefined 结果、回退直连
 * （避免每次请求重复构造抛错、把清晰的网络错误掩盖成 UNKNOWN_ERROR）。
 */
export function getOutboundProxyDispatcher(env: NodeJS.ProcessEnv = process.env): Dispatcher | undefined {
  const url = resolveProxyUrl(env);
  if (!url) return undefined;
  if (cached && cached.url === url) return cached.agent;
  let agent: Dispatcher | undefined;
  try {
    agent = new ProxyAgent(url);
  } catch (err) {
    agent = undefined;
    console.warn(`[proxy] 代理地址无效，已回退直连：${url}（${(err as Error).message}）`);
  }
  cached = { url, agent }; // 无效结果也缓存，保证同一 url 只告警一次、不每请求重试
  return agent;
}

/**
 * 带出站代理的 fetch 包装：配置了代理则注入 dispatcher，否则等同直连 fetch。
 * 供无法直接传 dispatcher 的调用方复用（ElevenLabs SDK 的 fetch 选项、TTS 裸 fetch）。
 */
export const outboundFetch: typeof fetch = (input, init) => {
  const dispatcher = getOutboundProxyDispatcher();
  if (!dispatcher) return fetch(input, init);
  return fetch(input, { ...(init ?? {}), dispatcher } as RequestInit & { dispatcher: Dispatcher });
};

/** 测试用：清除缓存的代理实例。 */
export function resetOutboundProxyDispatcher(): void {
  cached = null;
}
