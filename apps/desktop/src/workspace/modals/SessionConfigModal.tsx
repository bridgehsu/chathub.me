import { t } from "../../i18n/t";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Tabs, Button, Select } from "@hx/ui";
import type { Group } from "@hx/shared-types";
import { FingerprintTab, createFingerprintConfig, type FingerprintConfig } from "./tabs/FingerprintTab";
import { ProxyTab, createProxyConfig, validateProxyConfig, type ProxyConfig } from "./tabs/ProxyTab";
import { ProtocolLoginTab, createProtocolConfig, isValidProtocolCode, type ProtocolConfig } from "./tabs/ProtocolLoginTab";

export type SessionLaunchPayload = {
  fingerprint: FingerprintConfig;
  proxy: ProxyConfig;
  protocol: ProtocolConfig;
  /** 新建会话所属分组；编辑模式可省略 */
  groupId?: string;
};

export interface SessionConfigModalProps {
  open: boolean;
  onClose: () => void;
  mode?: "create" | "edit";
  groups?: Group[];
  initialFingerprint?: FingerprintConfig | null;
  initialProxy?: ProxyConfig | null;
  initialProtocol?: ProtocolConfig | null;
  onLaunch: (payload: SessionLaunchPayload) => void | Promise<void>;
  onSaveEdit?: (payload: SessionLaunchPayload) => void | Promise<void>;
  onTestProxy?: (proxy: ProxyConfig) => Promise<{ ok: boolean; ms?: number; error?: string }>;
  /** 新建：从本地环境包恢复（对齐 example「从环境包恢复」） */
  onRestoreFromBundle?: (groupId?: string) => void | Promise<void>;
  restoreBusy?: boolean;
  /** 打开时默认选中的 Tab（fingerprint / proxy / protocol） */
  initialTab?: "fingerprint" | "proxy" | "protocol";
}

/** 防抖间隔：连点「直接启动 / 保存」时忽略后续点击。 */
const LAUNCH_DEBOUNCE_MS = 800;

function defaultGroupId(groups: Group[]): string {
  return groups.find((g) => g.isDefault)?.id || groups[0]?.id || "";
}

export function SessionConfigModal({
  open,
  onClose,
  mode = "create",
  groups = [],
  initialFingerprint = null,
  initialProxy = null,
  initialProtocol = null,
  onLaunch,
  onSaveEdit,
  onTestProxy,
  onRestoreFromBundle,
  restoreBusy = false,
  initialTab = "fingerprint"
}: SessionConfigModalProps) {
  const [tab, setTab] = useState("fingerprint");
  const [fingerprint, setFingerprint] = useState<FingerprintConfig>(createFingerprintConfig);
  const [proxy, setProxy] = useState<ProxyConfig>(createProxyConfig);
  const [protocol, setProtocol] = useState<ProtocolConfig>(createProtocolConfig);
  const [groupId, setGroupId] = useState("");
  const [protocolError, setProtocolError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const lastSubmitAtRef = useRef(0);
  const isEdit = mode === "edit";

  const groupOptions = useMemo(
    () => groups.map((g) => ({ value: g.id, label: g.isDefault ? `${g.name}（默认）` : g.name })),
    [groups]
  );

  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      setSubmitting(false);
      lastSubmitAtRef.current = 0;
      return;
    }
    setTab(initialTab === "proxy" || initialTab === "protocol" ? initialTab : "fingerprint");
    setFingerprint(isEdit && initialFingerprint ? initialFingerprint : createFingerprintConfig());
    setProxy(isEdit && initialProxy ? initialProxy : createProxyConfig());
    setProtocol(isEdit && initialProtocol ? initialProtocol : createProtocolConfig());
    setProtocolError(null);
    setGroupId(defaultGroupId(groups));
    submittingRef.current = false;
    setSubmitting(false);
    lastSubmitAtRef.current = 0;
  }, [open, isEdit, initialFingerprint, initialProxy, initialProtocol, groups, initialTab]);

  const payload = (): SessionLaunchPayload => ({
    fingerprint,
    proxy,
    protocol,
    groupId: groupId || defaultGroupId(groups) || undefined
  });

  const beginSubmit = (): boolean => {
    const now = Date.now();
    if (submittingRef.current) return false;
    if (now - lastSubmitAtRef.current < LAUNCH_DEBOUNCE_MS) return false;
    submittingRef.current = true;
    lastSubmitAtRef.current = now;
    setSubmitting(true);
    return true;
  };

  const endSubmit = () => {
    submittingRef.current = false;
    setSubmitting(false);
  };

  const validateAndLaunch = () => {
    if (!beginSubmit()) return;
    if (protocol.enabled) {
      if (!isValidProtocolCode(protocol.protocol_code)) {
        setProtocolError(t("已开启协议号登录，请填写完整的 32 位协议号（0-9 / a-f）。"));
        setTab("protocol");
        endSubmit();
        return;
      }
    }
    if (validateProxyConfig(proxy)) {
      setTab("proxy");
      endSubmit();
      return;
    }
    setProtocolError(null);
    void Promise.resolve(onLaunch(payload())).finally(endSubmit);
  };

  const validateAndSaveEdit = () => {
    if (!beginSubmit()) return;
    if (protocol.enabled) {
      if (!isValidProtocolCode(protocol.protocol_code)) {
        setProtocolError(t("已开启协议号登录，请填写完整的 32 位协议号（0-9 / a-f）。"));
        setTab("protocol");
        endSubmit();
        return;
      }
    }
    if (validateProxyConfig(proxy)) {
      setTab("proxy");
      endSubmit();
      return;
    }
    setProtocolError(null);
    void Promise.resolve(onSaveEdit?.(payload())).finally(endSubmit);
  };

  return (
    <Modal
      open={open}
      title={isEdit ? t("编辑指纹环境") : t("会话配置")}
      onClose={onClose}
      hideCloseButton
      closeOnBackdropClick={false}
      closeOnEscape={false}
      footer={
        <>
          <Button
            variant="secondary"
            disabled={submitting || restoreBusy}
            onClick={() => {
              setFingerprint(createFingerprintConfig());
              setProxy(createProxyConfig());
              setProtocol(createProtocolConfig());
              setProtocolError(null);
            }}
          >
            {t("生成新指纹")}
          </Button>
          <Button variant="ghost" disabled={submitting} onClick={onClose}>
            {t("取消")}
          </Button>
          {isEdit ? (
            <Button variant="primary" disabled={submitting} loading={submitting} onClick={validateAndSaveEdit}>
              {submitting ? t("保存中…") : t("保存并重建环境")}
            </Button>
          ) : (
            <Button variant="primary" disabled={submitting || restoreBusy} loading={submitting} onClick={validateAndLaunch}>
              {submitting ? t("启动中…") : t("直接启动")}
            </Button>
          )}
        </>
      }
    >
      {!isEdit ? (
        <div style={{ marginBottom: "var(--hx-space-3)" }}>
          <Select
            label={t("所属分组")}
            options={groupOptions.length > 0 ? groupOptions : [{ value: "", label: t("默认分组") }]}
            value={groupId}
            onChange={(e) => setGroupId(e.target.value)}
          />
        </div>
      ) : null}
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: "fingerprint", label: t("指纹配置") },
          { key: "proxy", label: t("代理配置") },
          { key: "protocol", label: t("协议号登录") }
        ]}
      >
        <div style={{ paddingTop: "var(--hx-space-3)" }}>
          {tab === "fingerprint" && <FingerprintTab value={fingerprint} onChange={setFingerprint} />}
          {tab === "proxy" && <ProxyTab value={proxy} onChange={setProxy} onTest={onTestProxy} />}
          {tab === "protocol" && (
            <ProtocolLoginTab
              value={protocol}
              onChange={(next) => {
                setProtocol(next);
                if (protocolError) setProtocolError(null);
              }}
              restoreBusy={restoreBusy}
              error={protocolError}
              onRestoreFromBundle={
                !isEdit && onRestoreFromBundle
                  ? () => void onRestoreFromBundle(groupId || defaultGroupId(groups) || undefined)
                  : undefined
              }
            />
          )}
        </div>
      </Tabs>
    </Modal>
  );
}
