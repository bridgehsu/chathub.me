import { useState } from "react";
import { Switch, Select, Input } from "@hx/ui";
import type { SelectOption } from "@hx/ui";

const opt = (labels: string[]): SelectOption[] => labels.map((l) => ({ value: l, label: l }));

type Field =
  | { type: "select"; label: string; options: SelectOption[] }
  | { type: "input"; label: string; placeholder: string };

/** 指纹 17 字段，按 基础/硬件/隐私/网络 分组（静态 UI；MVP 1 不写真实指纹修改能力；仅合规隔离用途）。 */
const GROUPS: { title: string; fields: Field[] }[] = [
  {
    title: "基础",
    fields: [
      { type: "select", label: "浏览器", options: opt(["Chrome Smart Match"]) },
      { type: "select", label: "操作系统", options: opt(["Windows", "macOS"]) },
      { type: "input", label: "User Agent", placeholder: "Mozilla/5.0 …（mock）" }
    ]
  },
  {
    title: "硬件",
    fields: [
      { type: "select", label: "CPU 内核数", options: opt(["真实", "自定义"]) },
      { type: "select", label: "内存", options: opt(["真实", "自定义"]) },
      { type: "select", label: "WebGL 元数据", options: opt(["真实", "关闭硬件加速", "自定义"]) },
      { type: "select", label: "WebGPU", options: opt(["基于 WebGL", "真实", "禁用"]) },
      { type: "select", label: "WebGL 图像", options: opt(["噪音", "真实"]) }
    ]
  },
  {
    title: "隐私",
    fields: [
      { type: "select", label: "SpeechVoices", options: opt(["隐私", "真实"]) },
      { type: "select", label: "蓝牙", options: opt(["隐私", "真实"]) },
      { type: "select", label: "电池", options: opt(["隐私", "真实"]) },
      { type: "select", label: "Do Not Track", options: opt(["开启", "关闭"]) },
      { type: "select", label: "ClientRects", options: opt(["替换", "真实"]) }
    ]
  },
  {
    title: "网络",
    fields: [
      { type: "select", label: "WebRTC", options: opt(["替换", "真实", "禁用"]) },
      { type: "select", label: "端口扫描保护", options: opt(["开启", "关闭"]) },
      { type: "input", label: "允许端口范围", placeholder: "例如 1024-65535" }
    ]
  }
];

export function FingerprintTab() {
  const [on, setOn] = useState(true);
  return (
    <div className="hx-modal-scroll">
      <div className="hx-panel-row">
        <span>指纹开关</span>
        <Switch checked={on} onChange={setOn} label="指纹开关" />
      </div>
      {GROUPS.map((g) => (
        <div key={g.title}>
          <div className="hx-form-group-title">{g.title}</div>
          <div className="hx-form-grid">
            {g.fields.map((f) =>
              f.type === "select" ? (
                <Select key={f.label} label={f.label} options={f.options} />
              ) : (
                <Input key={f.label} label={f.label} placeholder={f.placeholder} />
              )
            )}
          </div>
        </div>
      ))}
      <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)", marginTop: "var(--hx-space-3)" }}>
        指纹仅用于企业多账号隔离与隐私保护，不用于绕过平台风控。T3 为静态 UI，不修改真实指纹。
      </div>
    </div>
  );
}
