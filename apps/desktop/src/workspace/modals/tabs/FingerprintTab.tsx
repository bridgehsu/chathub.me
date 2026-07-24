import { Switch, Select, Input } from "@hx/ui";
import type { SelectOption } from "@hx/ui";
import type { CpuCores, MemoryGb, FingerprintSnapshot } from "../../../api/sessionEnvApi";

export type FingerprintConfig = {
  enabled: boolean;
  browser: string; os: string; user_agent: string; cpu_cores: CpuCores; memory: MemoryGb;
  webgl_metadata: string; webgpu: string; webgl_image: string; speech_voices: string; bluetooth: string;
  battery: string; do_not_track: string; client_rects: string; webrtc: string; port_scan_protection: string;
  allowed_port_range: string;
  snapshot: FingerprintSnapshot;
};

export function createFingerprintSnapshot(): FingerprintSnapshot {
  const instance_id = typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `fp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return { instance_id, generated_at: new Date().toISOString(), status: "pending" };
}

/** 启动前把“系统默认值”解析为此环境固定使用的具体参数。 */
export async function resolveFingerprintInstance(config: FingerprintConfig): Promise<FingerprintConfig> {
  const nav = navigator as Navigator & { deviceMemory?: number; gpu?: unknown; getBattery?: () => Promise<{ charging?: boolean; level?: number }> };
  const chromeVersion = navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] || "130.0.0.0";
  const ua = config.user_agent.trim() || `Mozilla/5.0 (${config.os === "Windows" ? "Windows NT 10.0; Win64; x64" : "Macintosh; Intel Mac OS X 10_15_7"}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
  let webgl_vendor: string | null = null;
  let webgl_renderer: string | null = null;
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    if (gl) {
      const debug = gl.getExtension("WEBGL_debug_renderer_info") as { UNMASKED_VENDOR_WEBGL: number; UNMASKED_RENDERER_WEBGL: number } | null;
      webgl_vendor = String(gl.getParameter(debug?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR) || "") || null;
      webgl_renderer = String(gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) || "") || null;
    }
  } catch { /* 页面不可用时留空，仍可启动 */ }
  let battery: FingerprintSnapshot["battery"] = null;
  try {
    if (nav.getBattery) {
      const result = await Promise.race([nav.getBattery(), new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 300))]);
      if (result) battery = { charging: typeof result.charging === "boolean" ? result.charging : null, level: typeof result.level === "number" ? result.level : null };
    }
  } catch { /* ignored */ }
  const snapshot: FingerprintSnapshot = {
    ...config.snapshot,
    status: "prepared",
    captured_at: new Date().toISOString(),
    user_agent: ua,
    platform: config.os === "Windows" ? "Win32" : "MacIntel",
    language: navigator.language || "",
    languages: Array.from(navigator.languages || []).map(String).slice(0, 8),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
    hardware_concurrency: config.cpu_cores === "system_default" ? navigator.hardwareConcurrency ?? null : config.cpu_cores,
    device_memory: config.memory === "system_default" ? nav.deviceMemory ?? null : config.memory,
    webgl_vendor,
    webgl_renderer,
    webgpu: config.webgpu === "disabled" ? "absent" : nav.gpu ? "present" : "absent",
    do_not_track: navigator.doNotTrack ?? null,
    speech_voices_count: window.speechSynthesis?.getVoices?.().length ?? null,
    battery,
    screen: { width: window.screen.width, height: window.screen.height, color_depth: window.screen.colorDepth, device_pixel_ratio: window.devicePixelRatio || 1 }
  };
  return { ...config, snapshot };
}

const options = (values: string[]): SelectOption[] => values.map((value) => ({ value, label: value }));
const optionLabels: Record<string, string> = {
  system_default: "系统默认值",
  software_renderer: "软件渲染",
  restrict: "限制访问",
  deny: "禁止访问",
  enabled: "开启",
  disabled: "关闭",
  restrict_local_addresses: "限制本地地址暴露",
  restrict_local_probing: "限制本地端口探测"
};
const selectFields: Array<{ key: Exclude<keyof FingerprintConfig, "enabled" | "user_agent" | "allowed_port_range" | "cpu_cores" | "memory" | "snapshot">; label: string; values: string[] }> = [
  { key: "browser", label: "浏览器", values: ["Chrome Smart Match"] },
  { key: "os", label: "操作系统", values: ["Windows", "macOS"] },
  { key: "webgl_metadata", label: "WebGL 元数据", values: ["system_default", "software_renderer"] },
  { key: "speech_voices", label: "SpeechVoices", values: ["system_default", "restrict"] },
  { key: "bluetooth", label: "蓝牙", values: ["system_default", "deny"] },
  { key: "battery", label: "电池", values: ["system_default", "restrict"] },
  { key: "do_not_track", label: "Do Not Track", values: ["enabled", "disabled"] },
  { key: "client_rects", label: "ClientRects", values: ["system_default"] },
  { key: "webrtc", label: "WebRTC", values: ["system_default", "restrict_local_addresses", "disabled"] },
  { key: "port_scan_protection", label: "本地端口探测保护", values: ["system_default", "restrict_local_probing"] }
];

export function createFingerprintConfig(): FingerprintConfig {
  return {
    enabled: true, browser: "Chrome Smart Match", os: Math.random() > 0.5 ? "Windows" : "macOS",
    user_agent: "", cpu_cores: "system_default", memory: "system_default", webgl_metadata: "system_default", webgpu: "system_default",
    webgl_image: "system_default", speech_voices: "system_default", bluetooth: "system_default", battery: "system_default", do_not_track: "enabled",
    client_rects: "system_default", webrtc: "system_default", port_scan_protection: "system_default", allowed_port_range: "blocked_all", snapshot: createFingerprintSnapshot()
  };
}

export function FingerprintTab({ value, onChange }: { value: FingerprintConfig; onChange: (value: FingerprintConfig) => void }) {
  const update = <K extends keyof FingerprintConfig>(key: K, next: FingerprintConfig[K]) => onChange({ ...value, [key]: next });
  const fields = (keys: string[]) => selectFields.filter((field) => keys.includes(field.key));
  const renderFields = (keys: string[]) => fields(keys).map((field) => (
    <Select key={field.key} label={field.label} value={value[field.key]} options={options(field.values).map((option) => ({ ...option, label: optionLabels[option.value] ?? option.label }))} onChange={(event) => update(field.key, event.currentTarget.value)} />
  ));
  const hardwareControl = <K extends "cpu_cores" | "memory">(key: K, label: string, values: number[], unit: string) =>
    <Select key={key} label={label} value={String(value[key])} options={[{ value: "system_default", label: "系统默认值" }, ...values.map((n) => ({ value: String(n), label: `${n} ${unit}` }))]} onChange={(event) => update(key, (event.currentTarget.value === "system_default" ? "system_default" : Number(event.currentTarget.value)) as FingerprintConfig[K])} />;
  const setWebglMetadata = (webgl_metadata: string) => {
    const software = webgl_metadata === "software_renderer";
    onChange({ ...value, webgl_metadata, webgpu: software ? "disabled" : "system_default", webgl_image: "system_default" });
  };
  const graphicsControl = (key: "webgpu" | "webgl_image", label: string, value: string, option: SelectOption) =>
    <Select key={key} label={label} value={value} options={[option]} disabled />;
  return <div className="hx-modal-scroll">
    <div className="hx-panel-row"><span>指纹开关</span><Switch checked={value.enabled} onChange={(enabled) => update("enabled", enabled)} label="指纹开关" /></div>
    <div className="hx-form-group-title">基础</div><div className="hx-form-grid">{renderFields(["browser", "os"])}<Input label="User Agent" value={value.user_agent} placeholder="留空则使用系统默认 UA" maxLength={512} onChange={(event) => update("user_agent", event.currentTarget.value)} /></div>
    <div className="hx-form-group-title">硬件</div><div className="hx-form-grid">{hardwareControl("cpu_cores", "CPU 内核", [2, 4, 8, 12], "核")}{hardwareControl("memory", "内存", [4, 8, 16, 32], "GB")}<Select label="WebGL 元数据" value={value.webgl_metadata} options={[{ value: "system_default", label: "系统默认值" }, { value: "software_renderer", label: "软件渲染" }]} onChange={(event) => setWebglMetadata(event.currentTarget.value)} />{graphicsControl("webgpu", "WebGPU", value.webgpu, value.webgpu === "disabled" ? { value: "disabled", label: "禁用（软件渲染联动）" } : { value: "system_default", label: "系统默认值（WebGL 联动）" })}{graphicsControl("webgl_image", "WebGL 图像", value.webgl_image, { value: "system_default", label: "系统默认值（WebGL 联动）" })}</div>
    <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)", marginTop: "var(--hx-space-2)" }}>可选择系统默认值，或手动选择固定硬件档位。</div>
    <div className="hx-form-group-title">隐私</div><div className="hx-form-grid">{renderFields(["speech_voices", "bluetooth", "battery", "do_not_track", "client_rects"])}</div>
    <div className="hx-form-group-title">网络</div><div className="hx-form-grid">{renderFields(["webrtc", "port_scan_protection"])}</div>
    <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)", marginTop: "var(--hx-space-2)" }}>限制本地端口探测时，页面无法访问本机服务端口；不提供普通用户端口白名单配置。</div>
  </div>;
}
