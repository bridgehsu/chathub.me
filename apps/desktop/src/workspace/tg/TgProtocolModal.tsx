import { Button, Alert, Modal } from "@hx/ui";
import type { ProtocolConfig } from "../../api/sessionEnvApi";

export interface TgProtocolModalProps {
  open: boolean;
  protocol?: ProtocolConfig;
  importBusy?: boolean;
  onClose: () => void;
  onCopy: () => void;
  /** 从本地环境包 / partition 快照导入到当前 Telegram 会话。 */
  onImport: () => void;
}

export const TgProtocolModal = ({
  open,
  protocol,
  importBusy = false,
  onClose,
  onCopy,
  onImport
}: TgProtocolModalProps) => (
  <Modal
    open={open}
    title="协议号与环境包（Telegram）"
    onClose={onClose}
    footer={
      <>
        <Button variant="secondary" disabled={importBusy} onClick={onImport}>
          {importBusy ? "导入中…" : "导入环境包"}
        </Button>
        <Button variant="primary" onClick={onClose}>
          关闭
        </Button>
      </>
    }
  >
    <Alert tone="info">
      将下方 32 位协议号复制到新建 Telegram 会话的「协议号登录」Tab，可跨设备拉取云端镜像。也可导入本地环境包（meta +
      fingerprint + partition；顶栏「导出环境」即为此格式）。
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
      <p style={{ margin: 0, fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>
        导入会覆盖本机当前 Telegram 会话的登录分区，导入前请确认已备份（可用顶栏「导出环境」）。
      </p>
    </div>
  </Modal>
);
