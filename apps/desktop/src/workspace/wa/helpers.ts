import { t } from "../../i18n/t";
import { resolveElectronApiBaseUrl } from "../../api/resolveApiBaseUrl";
import type { FingerprintConfig, ProxyConfig } from "../../api/sessionEnvApi";
import type { ArchiveTraceHint, ArchiveTraceStartResult, ArchiveTraceStatus } from "./types";

export const cls = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

export const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
export const waitFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export const applyArchiveStartResult = (
  result: ArchiveTraceStartResult | null | undefined,
  setArchiveTrace: (s: ArchiveTraceStatus) => void,
  setArchiveHint: (h: ArchiveTraceHint | null) => void,
  opts?: { quiet?: boolean }
): void => {
  const next = result?.status;
  if (next) setArchiveTrace(next);
  const deferred = result?.deferred === true;
  const reason = String(result?.reason || "");
  const err = String(result?.error || "");
  const missing = Array.isArray(result?.missing) ? result.missing : [];
  if (next?.enabled && next?.installed) {
    setArchiveHint(null);
    return;
  }
  if (opts?.quiet) {
    if (err === "invalid_archive_trace_config" || missing.length > 0) {
      setArchiveHint({
        message: `启动失败：配置不完整${missing.length ? `（缺 ${missing.join(", ")}）` : ""}，请重新登录后再试`
      });
      return;
    }
    if (err) {
      setArchiveHint({ message: `启动失败：${err}` });
      return;
    }
    return;
  }
  if (err === "invalid_archive_trace_config" || missing.length > 0) {
    setArchiveHint({
      message: `启动失败：配置不完整${missing.length ? `（缺 ${missing.join(", ")}）` : ""}，请重新登录后再试`
    });
    return;
  }
  if (deferred || reason === "waiting_whatsapp_session") {
    setArchiveHint({
      deferred: true,
      reason: reason || "waiting_whatsapp_session",
      message: t("已请求启动，等待 WhatsApp 会话就绪后会自动注入（请确认已登录且左侧聊天列表已出现）")
    });
    return;
  }
  if (err) {
    setArchiveHint({ message: `启动失败：${err}` });
    return;
  }
  if (!next?.enabled) setArchiveHint({ message: t("归档尚未启动，将自动重试") });
};

export const WEBRTC_LABEL: Record<string, string> = {
  disable: "WebRTC 禁用",
  replace: "WebRTC 替换",
  passthrough: "WebRTC 真实"
};

export const formatAppliedAt = (iso?: string): string => {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return "—";
  }
};

/** 中文源文案；展示时再 t()，避免模块加载时冻住语言。 */
export const STATE_LABEL: Record<string, string> = {
  disabled: "未启用",
  loading: "加载中",
  loaded: "已加载",
  error: "网络/加载错误",
  crashed: "页面崩溃"
};

export const STATE_TONE: Record<string, "neutral" | "info" | "success" | "warning" | "danger"> = {
  disabled: "neutral",
  loading: "info",
  loaded: "success",
  error: "danger",
  crashed: "danger"
};

export const SNAPSHOT_STATE_LABEL: Record<string, string> = {
  uploading: "环境快照上传中",
  synced: "环境快照已同步",
  upload_failed: "环境快照上传失败",
  exporting: "正在导出环境…",
  exported: "环境已导出",
  export_failed: "环境导出失败",
  importing: "正在导入环境…",
  imported: "环境已导入",
  import_failed: "环境导入失败",
  downloading: "环境快照下载中",
  restoring: "正在恢复环境",
  restored: "环境已恢复",
  restore_failed: "环境恢复失败"
};

export const archiveApiBaseUrl = () => resolveElectronApiBaseUrl();

export const fingerprintDigestKey = (fp?: FingerprintConfig) => {
  if (!fp) return "";
  return [
    fp.enabled === false ? "0" : "1",
    fp.os || "",
    fp.user_agent || "",
    fp.bluetooth || "",
    fp.webrtc || "",
    fp.cpu_cores || "",
    fp.memory || "",
    fp.webgl_metadata || "",
    fp.webgpu || "",
    fp.webgl_image || "",
    fp.speech_voices || "",
    fp.battery || "",
    fp.do_not_track || "",
    fp.client_rects || "",
    fp.port_scan_protection || "",
    fp.allowed_port_range || "",
    JSON.stringify(fp.snapshot || {})
  ].join("|");
};

export const proxyDigestKey = (proxy?: ProxyConfig) =>
  proxy
    ? [proxy.enabled ? "1" : "0", proxy.type || "", proxy.host || "", proxy.port || "", proxy.username || ""].join("|")
    : "";

/** 打开/导入/导出共用：只传本机 partition 绑定（不再用协议号推导 open 分区）。 */
export const waPartitionFields = (persistKey: string) =>
  persistKey ? { partition_persist_key: persistKey } : {};

/** 多拍 bounds：返回清理函数。 */
export const scheduleBoundsRetries = (
  sync: () => void,
  delaysMs: number[],
  shouldRun: () => boolean = () => true
): (() => void) => {
  const timers = delaysMs.map((ms) =>
    window.setTimeout(() => {
      if (shouldRun()) sync();
    }, ms)
  );
  return () => {
    for (const t of timers) window.clearTimeout(t);
  };
};

export const confirmAction = (message: string): boolean => window.confirm(message);

export const snapshotBadgeTone = (state: string | null): "danger" | "success" | "info" =>
  state?.includes("failed")
    ? "danger"
    : state === "synced" || state === "restored" || state === "exported" || state === "imported"
      ? "success"
      : "info";

export const hardwareExpectation = (setting: number | "system_default" | undefined, unit: string) =>
  setting === "system_default" ? t("系统默认值") : setting == null ? "—" : `手动选择 ${setting} ${unit}`;

export const hardwareConsistency = (
  setting: number | "system_default" | undefined,
  actual: number | null | undefined
) => {
  if (setting === "system_default") return t("系统默认值（无需比对）");
  if (setting == null) return t("未配置");
  return actual === setting ? t("一致") : `不一致：期望 ${setting}，实际 ${actual ?? "—"}`;
};
