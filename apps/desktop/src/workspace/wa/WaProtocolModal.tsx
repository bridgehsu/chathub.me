import { t } from "../../i18n/t";
import { useEffect, useState } from "react";
import { Alert, Button, Modal } from "@hx/ui";

export type ProtocolModalPhase = "uploading" | "success" | "error";

export interface WaProtocolModalProps {
  open: boolean;
  phase: ProtocolModalPhase;
  /** 本会话 32 位协议号（partition_random_key） */
  protocolCode: string;
  error?: string | null;
  onClose: () => void;
  onRetry: () => void;
}

export const WaProtocolModal = ({
  open,
  phase,
  protocolCode,
  error = null,
  onClose,
  onRetry
}: WaProtocolModalProps) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) setCopied(false);
  }, [open, protocolCode]);

  const copy = async () => {
    if (!protocolCode) return;
    try {
      await navigator.clipboard.writeText(protocolCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      window.alert("复制失败，请手动选中协议号复制");
    }
  };

  return (
    <Modal
      open={open}
      title={t("协议号")}
      hideCloseButton
      onClose={phase === "uploading" ? () => undefined : onClose}
      footer={
        phase === "uploading" ? null : phase === "error" ? (
          <>
            <Button variant="primary" onClick={onRetry}>
              {t("重试同步")}
            </Button>
            <Button variant="secondary" onClick={onClose}>
              {t("关闭")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="primary" disabled={!protocolCode} onClick={() => void copy()}>
              {copied ? t("已复制") : t("复制")}
            </Button>
            <Button variant="secondary" onClick={onClose}>
              {t("关闭")}
            </Button>
          </>
        )
      }
    >
      {phase === "uploading" ? (
        <div className="hx-protocol-modal">
          <Alert tone="info">{t("正在同步云端快照…")}</Alert>
          <p className="hx-protocol-modal__text">{t("同步成功后可复制协议号，在其他设备用「协议号登录」恢复。")}</p>
        </div>
      ) : null}

      {phase === "success" ? (
        <div className="hx-protocol-modal">
          <Alert tone="success">{t("云端已同步，可复制协议号给其他设备使用。")}</Alert>
          <div className="hx-protocol-modal__field">
            <span className="hx-protocol-modal__label">{t("本会话协议号")}</span>
            <code className="hx-protocol-modal__code">{protocolCode || t("暂无协议号")}</code>
          </div>
          <p className="hx-protocol-modal__text">
            {t("用法：新增会话 → 开启「协议号登录」→ 粘贴上述协议号。本地文件恢复请用新增会话里的「从环境包恢复」。")}
          </p>
        </div>
      ) : null}

      {phase === "error" ? (
        <div className="hx-protocol-modal">
          <Alert tone="danger">{t("云端同步失败，协议号暂不可用于跨设备恢复。")}</Alert>
          <div className="hx-protocol-modal__field">
            <span className="hx-protocol-modal__label">{t("失败原因")}</span>
            <pre className="hx-protocol-modal__error">{error || "unknown_error"}</pre>
          </div>
        </div>
      ) : null}
    </Modal>
  );
};
