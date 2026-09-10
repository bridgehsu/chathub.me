import { t } from "../../../i18n/t";
/**
 * 代理配置的可用性校验（与 UI 解耦，便于单测）。
 *
 * Chromium 不支持 SOCKS5 的用户名/密码认证（RFC 1929）：凭据既进不了 setProxy 的
 * proxyRules，也没有 HTTP 407 那样的 login 事件出口，配了也必然连不上。
 * 因此这个组合在提交前就拦下，而不是让用户对着一个走不通的配置反复排查。
 */
export type ProxyAuthShape = {
  enabled: boolean;
  type: string;
  username: string;
};

export const SOCKS5_AUTH_HINT =
  t("Chromium 不支持 SOCKS5 的账号密码认证，该组合无法连接。请改用 HTTP/HTTPS 代理，或先在本地把 SOCKS5 转成 HTTP 端口再填这里。");

/** 返回阻止保存/启动的原因；null 表示配置可用。 */
export function validateProxyConfig(value: ProxyAuthShape): string | null {
  if (!value.enabled) return null;
  const type = value.type.toLowerCase();
  if ((type === "socks5" || type === "socks") && value.username.trim()) return SOCKS5_AUTH_HINT;
  return null;
}
