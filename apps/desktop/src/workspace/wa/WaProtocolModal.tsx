import { Button, Alert, Modal } from "@hx/ui";
import type { ProtocolConfig } from "../../api/sessionEnvApi";

export interface WaProtocolModalProps {
  open: boolean;
  protocol?: ProtocolConfig;
  onClose: () => void;
  onCopy: () => void;
}

export const WaProtocolModal = ({ open, protocol, onClose, onCopy }: WaProtocolModalProps) => (
  <Modal
    open={open}
    title="协议号"
    onClose={onClose}
    footer={
      <Button variant="primary" onClick={onClose}>
        关闭
      </Button>
    }
  >
    <Alert tone="info">
      将下方 32 位协议号复制到新建会话的「协议号登录」Tab。新会话会复制本环境的指纹、代理，并在本机复用相同登录分区。
    </Alert>
    <div
      style={{
        marginTop: "var(--hx-space-3)",
        display: "flex",
        flexDirection: "column",
        gap: "var(--hx-space-2)"
      }}
    >
      <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>本会话协议号</span>
      <div style={{ display: "flex", gap: "var(--hx-space-2)", alignItems: "center" }}>
        <code
          style={{
            flex: 1,
            padding: "var(--hx-space-2)",
            background: "rgba(255,255,255,0.08)",
            borderRadius: 4,
            fontSize: "var(--hx-fs-12)",
            wordBreak: "break-all",
            color: "inherit"
          }}
        >
          {protocol?.protocol_code || "暂不可用：请重新创建该环境"}
        </code>
        <Button variant="secondary" disabled={!protocol?.protocol_code} onClick={onCopy}>
          复制
        </Button>
      </div>
    </div>
  </Modal>
);
