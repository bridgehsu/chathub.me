import { Switch, Select, Input } from "@hx/ui";
import type { SelectOption } from "@hx/ui";
import type { CpuCores, MemoryGb, FingerprintSnapshot } from "../../../api/sessionEnvApi";

export type FingerprintConfig = {
  enabled: boolean;
  browser: string; os: string; user_agent: string; cpu_cores: CpuCores; memory: MemoryGb;
  webgl_metadata: string; webgl_vendor: string; webgl_renderer: string;
  webgpu: string; webgl_image: string; speech_voices: string; bluetooth: string;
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

/** 启动前把"系统默认值"解析为此环境固定使用的具体参数。 */
export async function resolveFingerprintInstance(config: FingerprintConfig): Promise<FingerprintConfig> {
  const nav = navigator as Navigator & { deviceMemory?: number; gpu?: unknown; getBattery?: () => Promise<{ charging?: boolean; level?: number }> };
  const chromeVersion = navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] || "130.0.0.0";
  const ua = config.user_agent.trim() || `Mozilla/5.0 (${config.os === "Windows" ? "Windows NT 10.0; Win64; x64" : "Macintosh; Intel Mac OS X 10_15_7"}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;

  // WebGL：优先使用用户配置的 vendor/renderer，否则读取真实 canvas 值
  let webgl_vendor: string | null = config.webgl_vendor.trim() || null;
  let webgl_renderer: string | null = config.webgl_renderer.trim() || null;
  if (webgl_vendor === null || webgl_renderer === null) {
    try {
      const gl = document.createElement("canvas").getContext("webgl");
      if (gl) {
        const debug = gl.getExtension("WEBGL_debug_renderer_info") as { UNMASKED_VENDOR_WEBGL: number; UNMASKED_RENDERER_WEBGL: number } | null;
        if (webgl_vendor === null) webgl_vendor = String(gl.getParameter(debug?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR) || "") || null;
        if (webgl_renderer === null) webgl_renderer = String(gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) || "") || null;
      }
    } catch { /* 页面不可用时留空，仍可启动 */ }
  }

  let battery: FingerprintSnapshot["battery"] = null;
  try {
    if (nav.getBattery) {
      const result = await Promise.race([nav.getBattery(), new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 300))]);
      if (result) battery = { charging: typeof result.charging === "boolean" ? result.charging : null, level: typeof result.level === "number" ? result.level : null };
    }
  } catch { /* ignored */ }

  // Do Not Track：使用配置值而非读取 React 渲染进程的 navigator.doNotTrack（Mac 下为 null）
  const doNotTrack = config.do_not_track === "enabled" ? "1" : config.do_not_track === "disabled" ? "0" : null;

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
    do_not_track: doNotTrack,
    speech_voices_count: config.speech_voices === "restrict" ? 0 : (window.speechSynthesis?.getVoices?.().length ?? null),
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
const selectFields: Array<{ key: Exclude<keyof FingerprintConfig, "enabled" | "user_agent" | "webgl_vendor" | "webgl_renderer" | "allowed_port_range" | "cpu_cores" | "memory" | "snapshot">; label: string; values: string[] }> = [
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

const WINDOWS_WEBGL_DEFAULTS = {
  webgl_vendor: "Google Inc. (Intel)",
  webgl_renderer: "ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)",
};

export function createFingerprintConfig(): FingerprintConfig {
  const os = Math.random() > 0.5 ? "Windows" : "macOS";
  return {
    enabled: true, browser: "Chrome Smart Match", os,
    user_agent: "", cpu_cores: "system_default", memory: "system_default",
    webgl_metadata: "system_default",
    webgl_vendor: os === "Windows" ? WINDOWS_WEBGL_DEFAULTS.webgl_vendor : "",
    webgl_renderer: os === "Windows" ? WINDOWS_WEBGL_DEFAULTS.webgl_renderer : "",
    webgpu: "system_default", webgl_image: "system_default",
    speech_voices: os === "Windows" ? "restrict" : "system_default",
    bluetooth: "system_default", battery: "system_default", do_not_track: "enabled",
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
  const setOs = (os: string) => {
    const next: Partial<FingerprintConfig> = { os };
    if (os === "Windows") {
      // Auto-fill WebGL with Windows defaults if both fields are empty
      if (!value.webgl_vendor && !value.webgl_renderer) {
        next.webgl_vendor = WINDOWS_WEBGL_DEFAULTS.webgl_vendor;
        next.webgl_renderer = WINDOWS_WEBGL_DEFAULTS.webgl_renderer;
      }
      // Auto-restrict speech voices (Mac voices would expose identity)
      if (value.speech_voices === "system_default") next.speech_voices = "restrict";
    } else if (os === "macOS") {
      // Clear WebGL if it still holds Windows defaults
      if (value.webgl_vendor === WINDOWS_WEBGL_DEFAULTS.webgl_vendor && value.webgl_renderer === WINDOWS_WEBGL_DEFAULTS.webgl_renderer) {
        next.webgl_vendor = "";
        next.webgl_renderer = "";
      }
      // Restore speech voices
      if (value.speech_voices === "restrict") next.speech_voices = "system_default";
    }
    onChange({ ...value, ...next });
  };
  const setWebglMetadata = (webgl_metadata: string) => {
    const software = webgl_metadata === "software_renderer";
    onChange({ ...value, webgl_metadata, webgpu: software ? "disabled" : "system_default", webgl_image: "system_default" });
  };
  const graphicsControl = (key: "webgpu" | "webgl_image", label: string, val: string, option: SelectOption) =>
    <Select key={key} label={label} value={val} options={[option]} disabled />;
  const showWebglCustom = value.webgl_metadata !== "software_renderer";
  const webglMetaConflict = showWebglCustom && value.os === "Windows" && !value.webgl_vendor && !value.webgl_renderer;
  const speechVoicesConflict = value.os === "Windows" && value.speech_voices === "system_default";
  return <div className="hx-modal-scroll">
    <div className="hx-panel-row"><span>指纹开关</span><Switch checked={value.enabled} onChange={(enabled) => update("enabled", enabled)} label="指纹开关" /></div>
    <div className="hx-form-group-title">基础</div>
    <div className="hx-form-grid">
      {renderFields(["browser"])}
      <Select label="操作系统" value={value.os} options={[{ value: "Windows", label: "Windows" }, { value: "macOS", label: "macOS" }]} onChange={(event) => setOs(event.currentTarget.value)} />
      <Input label="User Agent" value={value.user_agent} placeholder="留空则使用系统默认 UA" maxLength={512} onChange={(event) => update("user_agent", event.currentTarget.value)} />
    </div>
    <div className="hx-form-group-title">硬件</div>
    <div className="hx-form-grid">
      {hardwareControl("cpu_cores", "CPU 内核", [2, 4, 8, 12], "核")}
      {hardwareControl("memory", "内存", [4, 8, 16, 32], "GB")}
      <Select label="WebGL 元数据" value={value.webgl_metadata} options={[{ value: "system_default", label: "系统默认值" }, { value: "software_renderer", label: "软件渲染" }]} onChange={(event) => setWebglMetadata(event.currentTarget.value)} />
      {graphicsControl("webgpu", "WebGPU", value.webgpu, value.webgpu === "disabled" ? { value: "disabled", label: "禁用（软件渲染联动）" } : { value: "system_default", label: "系统默认值（WebGL 联动）" })}
      {graphicsControl("webgl_image", "WebGL 图像", value.webgl_image, { value: "system_default", label: "系统默认值（WebGL 联动）" })}
      {showWebglCustom && <Input label="WebGL Vendor" value={value.webgl_vendor} placeholder={value.os === "Windows" ? "建议填写 Windows GPU 信息" : "留空则读取系统真实值"} maxLength={256} onChange={(event) => update("webgl_vendor", event.currentTarget.value)} />}
      {showWebglCustom && <Input label="WebGL Renderer" value={value.webgl_renderer} placeholder={value.os === "Windows" ? "建议填写 Windows GPU 信息" : "留空则读取系统真实值"} maxLength={256} onChange={(event) => update("webgl_renderer", event.currentTarget.value)} />}
    </div>
    {webglMetaConflict && <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-color-warning, #f59e0b)", marginTop: "var(--hx-space-2)" }}>⚠ 操作系统为 Windows 但 WebGL 留空，将回退读取本机真实 GPU（可能暴露 macOS 身份）。</div>}
    {!webglMetaConflict && <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)", marginTop: "var(--hx-space-2)" }}>可选择系统默认值，或手动选择固定硬件档位。</div>}
    <div className="hx-form-group-title">隐私</div><div className="hx-form-grid">{renderFields(["speech_voices", "bluetooth", "battery", "do_not_track", "client_rects"])}</div>
    {speechVoicesConflict && <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-color-warning, #f59e0b)", marginTop: "var(--hx-space-2)" }}>⚠ 操作系统为 Windows 但 SpeechVoices 未限制，将暴露本机 macOS 语音列表。建议设为"限制访问"。</div>}
    <div className="hx-form-group-title">网络</div><div className="hx-form-grid">{renderFields(["webrtc", "port_scan_protection"])}</div>
    <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)", marginTop: "var(--hx-space-2)" }}>限制本地端口探测时，页面无法访问本机服务端口；不提供普通用户端口白名单配置。</div>
  </div>;
}
