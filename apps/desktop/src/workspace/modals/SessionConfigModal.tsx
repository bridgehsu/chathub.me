import { useState } from "react";
import { Modal, Tabs, Button } from "@hx/ui";
import { FingerprintTab, createFingerprintConfig, type FingerprintConfig } from "./tabs/FingerprintTab";
import { ProxyTab } from "./tabs/ProxyTab";
import { ProtocolLoginTab } from "./tabs/ProtocolLoginTab";

export interface SessionConfigModalProps {
  open: boolean;
  onClose: () => void;
  /** 创建隔离会话，并把指纹配置一并保存到环境。 */
  onLaunch: (fingerprint: FingerprintConfig) => void;
}

export function SessionConfigModal({ open, onClose, onLaunch }: SessionConfigModalProps) {
  const [tab, setTab] = useState("fingerprint");
  const [fingerprint, setFingerprint] = useState<FingerprintConfig>(createFingerprintConfig);
  return (
    <Modal
      open={open}
      title="会话配置"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={() => setFingerprint(createFingerprintConfig())}>生成新指纹</Button>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" onClick={() => onLaunch(fingerprint)}>直接启动</Button>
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
