import { useEffect, useState } from "react";
import { Switch, Input, Alert, Select } from "@hx/ui";
import { fetchProtocolAccountOptions, type ProtocolAccountOption } from "../../../api/sessionEnvApi.js";

export type ProtocolConfig = {
  enabled: boolean;
  protocol_account_id?: string;
  account_label: string;
  phone_e164: string;
  note: string;
};

export const createProtocolConfig = (): ProtocolConfig => ({
  enabled: false,
  protocol_account_id: "",
  account_label: "",
  phone_e164: "",
  note: ""
});

/**
 * 协议号登录配置（存档/展示用）。
 * 当前桌面端 WA 仍走 WebContentsView 扫码，不接非官方协议引擎。
 */
export function ProtocolLoginTab({
  value,
  onChange
}: {
  value: ProtocolConfig;
  onChange: (value: ProtocolConfig) => void;
}) {
  const [accounts, setAccounts] = useState<ProtocolAccountOption[]>([]);
  const update = <K extends keyof ProtocolConfig>(key: K, next: ProtocolConfig[K]) =>
    onChange({ ...value, [key]: next });

  useEffect(() => { void fetchProtocolAccountOptions().then(setAccounts).catch(() => setAccounts([])); }, []);

  return (
    <div className="hx-modal-scroll">
      <div className="hx-panel-row" style={{ marginBottom: "var(--hx-space-3)" }}>
        <span>启用协议号档案</span>
        <Switch
          checked={value.enabled}
          onChange={(enabled) => update("enabled", enabled)}
          label="启用协议号档案"
        />
      </div>
      <Alert tone="info">选择后台已创建且已授权的企业自有协议号；认证密钥不会写入桌面端或下发到前端。</Alert>
      <div className="hx-form-grid" style={{ marginTop: "var(--hx-space-3)", opacity: value.enabled ? 1 : 0.5 }}>
        <Select label="后台协议号" value={value.protocol_account_id || ""} options={[{ value: "", label: accounts.length ? "请选择协议号" : "暂无可用协议号" }, ...accounts.filter((a) => a.status === "online").map((a) => ({ value: a.id, label: `${a.name} · ${a.phone_masked}` }))]} onChange={(e) => update("protocol_account_id", e.currentTarget.value)} />
        <Input
          label="档案标签"
          value={value.account_label}
          placeholder="例如 客服A"
          maxLength={64}
          onChange={(e) => update("account_label", e.currentTarget.value)}
        />
        <Input
          label="号码（E.164）"
          value={value.phone_e164}
          placeholder="+8613800138000"
          maxLength={20}
          onChange={(e) => update("phone_e164", e.currentTarget.value.trim())}
        />
        <Input
          label="备注"
          value={value.note}
          placeholder="可选"
          maxLength={200}
          onChange={(e) => update("note", e.currentTarget.value)}
        />
      </div>
    </div>
  );
}
