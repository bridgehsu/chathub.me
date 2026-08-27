import { describe, expect, it } from "vitest";
import { SOCKS5_AUTH_HINT, validateProxyConfig } from "./proxyValidation";

describe("validateProxyConfig", () => {
  it("拦截 SOCKS5 + 账号（Chromium 不支持 SOCKS5 用户名/密码认证）", () => {
    expect(validateProxyConfig({ enabled: true, type: "socks5", username: "user" })).toBe(SOCKS5_AUTH_HINT);
    expect(validateProxyConfig({ enabled: true, type: "SOCKS5", username: "user" })).toBe(SOCKS5_AUTH_HINT);
    expect(validateProxyConfig({ enabled: true, type: "socks", username: "user" })).toBe(SOCKS5_AUTH_HINT);
  });

  it("SOCKS5 不带账号可用（主进程会降级成同端口 HTTP CONNECT）", () => {
    expect(validateProxyConfig({ enabled: true, type: "socks5", username: "" })).toBeNull();
    expect(validateProxyConfig({ enabled: true, type: "socks5", username: "   " })).toBeNull();
  });

  it("HTTP/HTTPS 带账号可用（走 407 + login 事件鉴权）", () => {
    expect(validateProxyConfig({ enabled: true, type: "http", username: "user" })).toBeNull();
    expect(validateProxyConfig({ enabled: true, type: "https", username: "user" })).toBeNull();
  });

  it("代理未启用时不拦截", () => {
    expect(validateProxyConfig({ enabled: false, type: "socks5", username: "user" })).toBeNull();
  });
});
