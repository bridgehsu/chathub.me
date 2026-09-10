import { t } from "../../../i18n/t";
import { Textarea, Alert, Button, Switch } from "@hx/ui";
import type { ProtocolConfig } from "../../../api/sessionEnvApi.js";

export type { ProtocolConfig } from "../../../api/sessionEnvApi.js";

export const createProtocolConfig = (): ProtocolConfig => ({
  enabled: false
});

export const isValidProtocolCode = (code: string | undefined | null): boolean =>
  /^[a-f0-9]{32}$/.test((code || "").trim().toLowerCase());

/**
 * 协议号登录：默认关闭；开启后必须填写 32 位协议号，新会话将复用该登录态。
 * 也可「从环境包恢复」（对齐 example：本地 .waenv.tgz = 指纹 + Partition）。
 */
export function ProtocolLoginTab({
  value,
  onChange,
  restoreBusy = false,
  onRestoreFromBundle,
  error
}: {
  value: ProtocolConfig;
  onChange: (value: ProtocolConfig) => void;
  /** 新建会话时：从本地环境包一键恢复 */
  restoreBusy?: boolean;
  onRestoreFromBundle?: () => void;
  /** 提交校验失败时的提示 */
  error?: string | null;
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
            {t("与 example 相同：选择本机导出的环境包（指纹 + Partition），新建会话并恢复登录态，无需扫码。")}
          </Alert>
          <Button variant="primary" disabled={restoreBusy} onClick={onRestoreFromBundle}>
            {restoreBusy ? t("恢复中…") : t("从环境包恢复")}
          </Button>
        </div>
      ) : null}

      <div className="hx-panel-row" style={{ marginBottom: "var(--hx-space-3)" }}>
        <span>{t("协议号登录")}</span>
        <Switch
          checked={value.enabled === true}
          label={t("协议号登录")}
          onChange={(enabled) =>
            onChange({
              ...value,
              enabled,
              // 关闭时去掉码字段；开启时保持已有值（可能为空，由用户粘贴）
              ...(enabled
                ? { protocol_code: value.protocol_code || "" }
                : { protocol_code: undefined })
            })
          }
        />
      </div>

      {!value.enabled ? (
        <Alert tone="info">{t("协议号登录已关闭。直接启动将创建普通新会话（自动分配新协议号）。")}</Alert>
      ) : (
        <>
          <Alert tone="info">{t("已开启协议号登录：请粘贴已有会话的 32 位协议号（即 partition_random_key），提交后从云端环境包恢复。")}</Alert>
          <div className="hx-form-grid hx-form-grid--full" style={{ marginTop: "var(--hx-space-3)" }}>
            <Textarea
              label={t("协议号")}
              value={value.protocol_code || ""}
              placeholder={t("粘贴 32 位协议号")}
              maxLength={32}
              rows={3}
              onChange={(e) => {
                const protocolCode = e.currentTarget.value.trim().toLowerCase();
                onChange({
                  ...value,
                  enabled: true,
                  protocol_code: protocolCode
                });
              }}
            />
          </div>
          {error ? (
            <div style={{ marginTop: "var(--hx-space-3)" }}>
              <Alert tone="danger">{error}</Alert>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
