import { Switch, Select, Input } from "@hx/ui";
import type { SelectOption } from "@hx/ui";

export type FingerprintConfig = {
  enabled: boolean;
  browser: string; os: string; user_agent: string; cpu_cores: string; memory: string;
  webgl_metadata: string; webgpu: string; webgl_image: string; speech_voices: string; bluetooth: string;
  battery: string; do_not_track: string; client_rects: string; webrtc: string; port_scan_protection: string;
  allowed_port_range: string;
};

const options = (values: string[]): SelectOption[] => values.map((value) => ({ value, label: value }));
const selectFields: Array<{ key: Exclude<keyof FingerprintConfig, "enabled" | "user_agent" | "allowed_port_range">; label: string; values: string[] }> = [
  { key: "browser", label: "浏览器", values: ["Chrome Smart Match"] },
  { key: "os", label: "操作系统", values: ["Windows", "macOS"] },
  { key: "cpu_cores", label: "CPU 内核数", values: ["真实", "自定义"] },
  { key: "memory", label: "内存", values: ["真实", "自定义"] },
  { key: "webgl_metadata", label: "WebGL 元数据", values: ["真实", "关闭硬件加速", "自定义"] },
  { key: "webgpu", label: "WebGPU", values: ["基于 WebGL", "真实", "禁用"] },
  { key: "webgl_image", label: "WebGL 图像", values: ["噪音", "真实"] },
  { key: "speech_voices", label: "SpeechVoices", values: ["隐私", "真实"] },
  { key: "bluetooth", label: "蓝牙", values: ["隐私", "真实"] },
  { key: "battery", label: "电池", values: ["隐私", "真实"] },
  { key: "do_not_track", label: "Do Not Track", values: ["开启", "关闭"] },
  { key: "client_rects", label: "ClientRects", values: ["替换", "真实"] },
  { key: "webrtc", label: "WebRTC", values: ["替换", "真实", "禁用"] },
  { key: "port_scan_protection", label: "端口扫描保护", values: ["开启", "关闭"] }
];

export function createFingerprintConfig(): FingerprintConfig {
  return {
    enabled: true, browser: "Chrome Smart Match", os: Math.random() > 0.5 ? "Windows" : "macOS",
    user_agent: "", cpu_cores: "真实", memory: "真实", webgl_metadata: "真实", webgpu: "基于 WebGL",
    webgl_image: "噪音", speech_voices: "隐私", bluetooth: "隐私", battery: "隐私", do_not_track: "开启",
    client_rects: "替换", webrtc: "替换", port_scan_protection: "开启", allowed_port_range: "1024-65535"
  };
}

export function FingerprintTab({ value, onChange }: { value: FingerprintConfig; onChange: (value: FingerprintConfig) => void }) {
  const update = <K extends keyof FingerprintConfig>(key: K, next: FingerprintConfig[K]) => onChange({ ...value, [key]: next });
  const fields = (keys: string[]) => selectFields.filter((field) => keys.includes(field.key));
  const renderFields = (keys: string[]) => fields(keys).map((field) => (
    <Select key={field.key} label={field.label} value={value[field.key]} options={options(field.values)} onChange={(event) => update(field.key, event.currentTarget.value)} />
  ));
  return <div className="hx-modal-scroll">
    <div className="hx-panel-row"><span>指纹开关</span><Switch checked={value.enabled} onChange={(enabled) => update("enabled", enabled)} label="指纹开关" /></div>
    <div className="hx-form-group-title">基础</div><div className="hx-form-grid">{renderFields(["browser", "os"])}<Input label="User Agent" value={value.user_agent} placeholder="留空则使用系统默认 UA" maxLength={512} onChange={(event) => update("user_agent", event.currentTarget.value)} /></div>
    <div className="hx-form-group-title">硬件</div><div className="hx-form-grid">{renderFields(["cpu_cores", "memory", "webgl_metadata", "webgpu", "webgl_image"])}</div>
    <div className="hx-form-group-title">隐私</div><div className="hx-form-grid">{renderFields(["speech_voices", "bluetooth", "battery", "do_not_track", "client_rects"])}</div>
    <div className="hx-form-group-title">网络</div><div className="hx-form-grid">{renderFields(["webrtc", "port_scan_protection"])}<Input label="允许端口范围" value={value.allowed_port_range} placeholder="例如 1024-65535" maxLength={64} onChange={(event) => update("allowed_port_range", event.currentTarget.value)} /></div>
    <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)", marginTop: "var(--hx-space-3)" }}>指纹配置会加密保存到本会话环境，仅用于企业多账号隔离与隐私保护，不用于绕过平台风控。</div>
  </div>;
}
