import { useEffect, useState } from "react";
import { Modal, Tabs, Button } from "@hx/ui";
import { FingerprintTab, createFingerprintConfig, type FingerprintConfig } from "./tabs/FingerprintTab";
import { ProxyTab, createProxyConfig, type ProxyConfig } from "./tabs/ProxyTab";
import { ProtocolLoginTab, createProtocolConfig, type ProtocolConfig } from "./tabs/ProtocolLoginTab";

export type SessionLaunchPayload = {
  fingerprint: FingerprintConfig;
  proxy: ProxyConfig;
  protocol: ProtocolConfig;
};

export interface SessionConfigModalProps {
  open: boolean;
  onClose: () => void;
  mode?: "create" | "edit";
  initialFingerprint?: FingerprintConfig | null;
  initialProxy?: ProxyConfig | null;
  initialProtocol?: ProtocolConfig | null;
  onLaunch: (payload: SessionLaunchPayload) => void;
  onSaveEdit?: (payload: SessionLaunchPayload) => void;
  onTestProxy?: (proxy: ProxyConfig) => Promise<{ ok: boolean; ms?: number; error?: string }>;
}

export function SessionConfigModal({
  open,
  onClose,
  mode = "create",
  initialFingerprint = null,
  initialProxy = null,
  initialProtocol = null,
  onLaunch,
  onSaveEdit,
  onTestProxy
}: SessionConfigModalProps) {
  const [tab, setTab] = useState("fingerprint");
  const [fingerprint, setFingerprint] = useState<FingerprintConfig>(createFingerprintConfig);
  const [proxy, setProxy] = useState<ProxyConfig>(createProxyConfig);
  const [protocol, setProtocol] = useState<ProtocolConfig>(createProtocolConfig);
  const isEdit = mode === "edit";

  useEffect(() => {
    if (!open) return;
    setTab("fingerprint");
    setFingerprint(isEdit && initialFingerprint ? initialFingerprint : createFingerprintConfig());
    setProxy(isEdit && initialProxy ? initialProxy : createProxyConfig());
    setProtocol(isEdit && initialProtocol ? initialProtocol : createProtocolConfig());
  }, [open, isEdit, initialFingerprint, initialProxy, initialProtocol]);

  const payload = (): SessionLaunchPayload => ({ fingerprint, proxy, protocol });

  return (
    <Modal
      open={open}
      title={isEdit ? "编辑指纹环境" : "会话配置"}
      onClose={onClose}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              setFingerprint(createFingerprintConfig());
              setProxy(createProxyConfig());
              setProtocol(createProtocolConfig());
            }}
          >
            生成新指纹
          </Button>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          {isEdit ? (
            <Button variant="primary" onClick={() => onSaveEdit?.(payload())}>
              保存并重建环境
            </Button>
          ) : (
            <Button variant="primary" onClick={() => onLaunch(payload())}>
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
          {tab === "proxy" && <ProxyTab value={proxy} onChange={setProxy} onTest={onTestProxy} />}
          {tab === "protocol" && <ProtocolLoginTab value={protocol} onChange={setProtocol} />}
        </div>
      </Tabs>
    </Modal>
  );
}
