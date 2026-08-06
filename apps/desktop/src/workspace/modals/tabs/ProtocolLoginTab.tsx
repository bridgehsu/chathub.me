import { Switch, Input, Alert, Button } from "@hx/ui";
import type { ProtocolConfig } from "../../../api/sessionEnvApi.js";

export type { ProtocolConfig } from "../../../api/sessionEnvApi.js";

function createProtocolCode(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const createProtocolConfig = (): ProtocolConfig => ({
  enabled: false,
  protocol_code: createProtocolCode()
});

/**
 * 协议号登录：输入另一个已登录会话的协议号，新会话将直接复用该登录态，无需重新扫码。
 * 也可「从环境包恢复」（对齐 example：本地 .waenv.tgz = 指纹 + Partition）。
 */
export function ProtocolLoginTab({
  value,
  onChange,
  restoreBusy = false,
  onRestoreFromBundle
}: {
  value: ProtocolConfig;
  onChange: (value: ProtocolConfig) => void;
  /** 新建会话时：从本地环境包一键恢复 */
  restoreBusy?: boolean;
  onRestoreFromBundle?: () => void;
}) {
  return (
    <div className="hx-modal-scroll">
      {onRestoreFromBundle ? (
        <div
          style={{
            marginBottom: "var(--hx-space-3)",
            display: "flex",
            flexDirection: "column",
            gap: "var(--hx-space-2)"
          }}
        >
          <Alert tone="info">
            与 example 相同：选择本机导出的环境包（指纹 + Partition），新建会话并恢复登录态，无需扫码。
          </Alert>
          <Button variant="primary" disabled={restoreBusy} onClick={onRestoreFromBundle}>
            {restoreBusy ? "恢复中…" : "从环境包恢复"}
          </Button>
        </div>
      ) : null}
      <div className="hx-panel-row" style={{ marginBottom: "var(--hx-space-3)" }}>
        <span>启用协议号登录</span>
        <Switch
          checked={value.enabled}
          onChange={(enabled) => onChange({ ...value, enabled })}
          label="启用协议号登录"
        />
      </div>
      <Alert tone="info">
        默认会为本会话生成 32 位协议号。若要复制已有会话，请开启复用并粘贴该会话的协议号；指纹和代理配置会一并复制。
      </Alert>
      <div className="hx-form-grid" style={{ marginTop: "var(--hx-space-3)", opacity: value.enabled ? 1 : 0.5 }}>
        <Input
          label="协议号"
          value={value.protocol_code || ""}
          placeholder="粘贴 32 位协议号"
          maxLength={32}
          disabled={!value.enabled}
          onChange={(e) => onChange({ ...value, protocol_code: e.currentTarget.value.trim().toLowerCase() || undefined })}
        />
      </div>
    </div>
  );
}
