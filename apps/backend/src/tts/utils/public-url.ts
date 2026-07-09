/** 从请求推断对外可访问的 base URL（含端口，供 TTS 音频链接使用）。 */
export function requestPublicBaseUrl(req: {
  protocol: string;
  hostname: string;
  headers: Record<string, unknown>;
}): string {
  const host =
    (req.headers["x-forwarded-host"] as string | undefined) ||
    (req.headers.host as string | undefined) ||
    req.hostname;
  const proto = (req.headers["x-forwarded-proto"] as string | undefined) || req.protocol;
  return `${proto}://${host}`;
}
