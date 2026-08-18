import { describe, it, expect, vi } from "vitest";
import { translateWithGoogle } from "../src/translation/google.js";
import { classifyTranslationError, translateWithRetry } from "../src/translation/core.js";
import {
  getOutboundProxyDispatcher,
  resolveProxyUrl,
  describeOutboundProxyForLog,
  resetOutboundProxyDispatcher,
  outboundFetch
} from "../src/http/proxy.js";

function okResponse(text = "你好"): Response {
  return new Response(JSON.stringify({ data: { translations: [{ translatedText: text }] } }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

describe("translateWithGoogle 超时 + 代理透传", () => {
  it("把 timeoutMs 转成 AbortSignal、把 dispatcher 透传给 fetch", async () => {
    let seen: any = null;
    const fetchFn = vi.fn(async (_url: string, init: any) => {
      seen = init;
      return okResponse();
    }) as unknown as typeof fetch;
    const dispatcher = { marker: "proxy" } as any;

    await translateWithGoogle({
      apiKey: "k",
      redactedText: "hello",
      targetLang: "zh-CN",
      timeoutMs: 8000,
      dispatcher,
      fetchFn
    });

    expect(seen.signal).toBeInstanceOf(AbortSignal);
    expect(seen.dispatcher).toBe(dispatcher);
  });

  it("不传 timeoutMs/dispatcher 时不附加这些字段（保持直连、无超时）", async () => {
    let seen: any = null;
    const fetchFn = vi.fn(async (_url: string, init: any) => {
      seen = init;
      return okResponse();
    }) as unknown as typeof fetch;

    await translateWithGoogle({ apiKey: "k", redactedText: "hi", targetLang: "zh-CN", fetchFn });

    expect(seen.signal).toBeUndefined();
    expect(seen.dispatcher).toBeUndefined();
  });

  it("请求挂起时按 timeoutMs abort，并被分类为 PROVIDER_TIMEOUT（可重试）", async () => {
    const hangFetch = (async (_url: string, init: any) =>
      new Promise((_res, rej) => {
        init.signal?.addEventListener("abort", () => rej(init.signal.reason ?? new Error("aborted")));
      })) as unknown as typeof fetch;

    let thrown: unknown;
    try {
      await translateWithGoogle({ apiKey: "k", redactedText: "hi", targetLang: "zh-CN", timeoutMs: 20, fetchFn: hangFetch });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeDefined();
    expect(classifyTranslationError(thrown).code).toBe("PROVIDER_TIMEOUT");
  });

  it("超时会触发 translateWithRetry 重试（PROVIDER_TIMEOUT 属于可重试）", async () => {
    let calls = 0;
    const hangFetch = (async (_url: string, init: any) => {
      calls += 1;
      return new Promise((_res, rej) => {
        init.signal?.addEventListener("abort", () => rej(init.signal.reason ?? new Error("aborted")));
      });
    }) as unknown as typeof fetch;

    const result = await translateWithRetry({
      provider: "google",
      maxRetries: 2,
      retryDelayMs: 0,
      operation: () => translateWithGoogle({ apiKey: "k", redactedText: "hi", targetLang: "zh-CN", timeoutMs: 20, fetchFn: hangFetch })
    });

    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("PROVIDER_TIMEOUT");
    expect(calls).toBe(3); // 1 次 + 2 次重试
  });
});

describe("出站代理解析", () => {
  it("按 TRANSLATION_HTTPS_PROXY > HTTPS_PROXY > https_proxy 优先级取值", () => {
    expect(resolveProxyUrl({} as any)).toBeUndefined();
    expect(resolveProxyUrl({ https_proxy: "http://a:1" } as any)).toBe("http://a:1");
    expect(resolveProxyUrl({ HTTPS_PROXY: "http://b:2", https_proxy: "http://a:1" } as any)).toBe("http://b:2");
    expect(
      resolveProxyUrl({ TRANSLATION_HTTPS_PROXY: "http://c:3", HTTPS_PROXY: "http://b:2" } as any)
    ).toBe("http://c:3");
  });

  it("启动日志只保留 host:port，不含账号", () => {
    expect(describeOutboundProxyForLog({} as any)).toBe("unset");
    expect(describeOutboundProxyForLog({ TRANSLATION_HTTPS_PROXY: "not a url" } as any)).toBe("invalid");
    expect(
      describeOutboundProxyForLog({ TRANSLATION_HTTPS_PROXY: "http://user:secret@192.168.1.200:7890" } as any)
    ).toBe("http://192.168.1.200:7890");
  });

  it("未配置代理时返回 undefined；配置后同 url 复用同一实例", () => {
    resetOutboundProxyDispatcher();
    expect(getOutboundProxyDispatcher({} as any)).toBeUndefined();
    const d1 = getOutboundProxyDispatcher({ HTTPS_PROXY: "http://127.0.0.1:7890" } as any);
    const d2 = getOutboundProxyDispatcher({ HTTPS_PROXY: "http://127.0.0.1:7890" } as any);
    expect(d1).toBeDefined();
    expect(d1).toBe(d2);
    resetOutboundProxyDispatcher();
  });

  it("代理地址非法时不抛异常：回退直连(undefined) + 同 url 只告警一次", () => {
    resetOutboundProxyDispatcher();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const bad of ["garbage", "http://", "ftp://x:1"]) {
      resetOutboundProxyDispatcher();
      warn.mockClear();
      expect(() => getOutboundProxyDispatcher({ TRANSLATION_HTTPS_PROXY: bad } as any)).not.toThrow();
      expect(getOutboundProxyDispatcher({ TRANSLATION_HTTPS_PROXY: bad } as any)).toBeUndefined();
      // 第二次命中缓存，不重复告警
      getOutboundProxyDispatcher({ TRANSLATION_HTTPS_PROXY: bad } as any);
      expect(warn).toHaveBeenCalledTimes(1);
    }
    warn.mockRestore();
    resetOutboundProxyDispatcher();
  });
});

describe("outboundFetch", () => {
  it("未配置代理时不注入 dispatcher（等同直连）", async () => {
    resetOutboundProxyDispatcher();
    const saved = {
      TRANSLATION_HTTPS_PROXY: process.env.TRANSLATION_HTTPS_PROXY,
      HTTPS_PROXY: process.env.HTTPS_PROXY,
      https_proxy: process.env.https_proxy
    };
    delete process.env.TRANSLATION_HTTPS_PROXY;
    delete process.env.HTTPS_PROXY;
    delete process.env.https_proxy;
    const orig = globalThis.fetch;
    let seen: any = "unset";
    globalThis.fetch = ((_i: any, init: any) => {
      seen = init?.dispatcher;
      return Promise.resolve(new Response("ok"));
    }) as any;
    try {
      await outboundFetch("http://127.0.0.1/x");
      expect(seen).toBeUndefined();
    } finally {
      globalThis.fetch = orig;
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetOutboundProxyDispatcher();
    }
  });

  it("配置代理时向 fetch 注入 dispatcher", async () => {
    resetOutboundProxyDispatcher();
    process.env.TRANSLATION_HTTPS_PROXY = "http://127.0.0.1:7890";
    const orig = globalThis.fetch;
    let seen: any = null;
    globalThis.fetch = ((_i: any, init: any) => {
      seen = init?.dispatcher;
      return Promise.resolve(new Response("ok"));
    }) as any;
    try {
      await outboundFetch("http://127.0.0.1/x");
      expect(seen).toBeDefined();
    } finally {
      globalThis.fetch = orig;
      delete process.env.TRANSLATION_HTTPS_PROXY;
      resetOutboundProxyDispatcher();
    }
  });
});
