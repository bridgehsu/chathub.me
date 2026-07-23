import { useEffect, useState } from "react";
import { Modal, Tabs, Button } from "@hx/ui";
import { FingerprintTab, createFingerprintConfig, type FingerprintConfig } from "./tabs/FingerprintTab";
import { ProxyTab } from "./tabs/ProxyTab";
import { ProtocolLoginTab } from "./tabs/ProtocolLoginTab";

export interface SessionConfigModalProps {
  open: boolean;
  onClose: () => void;
  mode?: "create" | "edit";
  /** 编辑模式下用于初始化表单的指纹配置。 */
  initialFingerprint?: FingerprintConfig | null;
  /** 创建隔离会话，并把指纹配置一并保存到环境。 */
  onLaunch: (fingerprint: FingerprintConfig) => void;
  /** 编辑已有环境：保存指纹并重建 WebView。 */
  onSaveEdit?: (fingerprint: FingerprintConfig) => void;
}

export function SessionConfigModal({
  open,
  onClose,
  mode = "create",
  initialFingerprint = null,
  onLaunch,
  onSaveEdit
}: SessionConfigModalProps) {
  const [tab, setTab] = useState("fingerprint");
  const [fingerprint, setFingerprint] = useState<FingerprintConfig>(createFingerprintConfig);
  const isEdit = mode === "edit";

  useEffect(() => {
    if (!open) return;
    setTab("fingerprint");
    setFingerprint(isEdit && initialFingerprint ? initialFingerprint : createFingerprintConfig());
  }, [open, isEdit, initialFingerprint]);

  return (
    <Modal
      open={open}
      title={isEdit ? "编辑指纹环境" : "会话配置"}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={() => setFingerprint(createFingerprintConfig())}>
            生成新指纹
          </Button>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          {isEdit ? (
            <Button
              variant="primary"
              onClick={() => {
                onSaveEdit?.(fingerprint);
              }}
            >
              保存并重建环境
            </Button>
          ) : (
            <Button variant="primary" onClick={() => onLaunch(fingerprint)}>
              直接启动
            </Button>
          )}
        </>
      }
    >
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: "fingerprint", label: "指纹配置" },
          { key: "proxy", label: "代理配置" },
          { key: "protocol", label: "协议号登录" }
        ]}
      >
        <div style={{ paddingTop: "var(--hx-space-3)" }}>
          {tab === "fingerprint" && <FingerprintTab value={fingerprint} onChange={setFingerprint} />}
          {tab === "proxy" && <ProxyTab />}
          {tab === "protocol" && <ProtocolLoginTab />}
        </div>
      </Tabs>
    </Modal>
  );
}
