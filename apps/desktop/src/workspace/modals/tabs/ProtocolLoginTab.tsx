import { Switch, Input, Alert } from "@hx/ui";

export type ProtocolConfig = {
  enabled: boolean;
  account_label: string;
  phone_e164: string;
  note: string;
};

export const createProtocolConfig = (): ProtocolConfig => ({
  enabled: false,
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
  const update = <K extends keyof ProtocolConfig>(key: K, next: ProtocolConfig[K]) =>
    onChange({ ...value, [key]: next });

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
      <Alert tone="info">
        可保存企业侧协议号档案（标签/号码备注）。登录仍使用 WhatsApp Web 扫码；协议引擎登录未接入本客户端。
      </Alert>
      <div className="hx-form-grid" style={{ marginTop: "var(--hx-space-3)", opacity: value.enabled ? 1 : 0.5 }}>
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
