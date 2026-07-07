import { useState } from "react";
import { Modal, Tabs, Button } from "@hx/ui";
import { FingerprintTab } from "./tabs/FingerprintTab";
import { ProxyTab } from "./tabs/ProxyTab";
import { ProtocolLoginTab } from "./tabs/ProtocolLoginTab";

export interface SessionConfigModalProps {
  open: boolean;
  onClose: () => void;
  /** 直接启动：MVP 1 仅关闭弹窗并生成 mock 会话环境，不启动真实 WebView。 */
  onLaunch: () => void;
}

export function SessionConfigModal({ open, onClose, onLaunch }: SessionConfigModalProps) {
  const [tab, setTab] = useState("fingerprint");
  return (
    <Modal
      open={open}
      title="会话配置"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={() => undefined}>生成新指纹</Button>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" onClick={onLaunch}>直接启动</Button>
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
          {tab === "fingerprint" && <FingerprintTab />}
          {tab === "proxy" && <ProxyTab />}
          {tab === "protocol" && <ProtocolLoginTab />}
        </div>
      </Tabs>
    </Modal>
  );
}
