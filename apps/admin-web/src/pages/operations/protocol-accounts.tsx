import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { Alert, Badge, Button, Input, Modal, Select, Table } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { AsyncView } from "../../components/AsyncView";
import { MonitorFilterPanel } from "../../components/MonitorFilterPanel";
import { MonitorTablePanel } from "../../components/MonitorTablePanel";
import { useAsync } from "../../hooks/useAsync";
import {
  connectProtocolAccount,
  createProtocolAccount,
  disconnectProtocolAccount,
  getProtocolQr,
  listProtocolAccounts,
  revokeProtocolAccount,
  startProtocolPairing,
  startProtocolQr,
} from "../../api/protocolAccountsApi";
import type { ProtocolAccount } from "../../api/types";
import { t, useLocale } from "../../i18n";

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    pending_authorization: t("待授权"),
    pairing: t("配对中"),
    online: t("在线"),
    offline: t("离线"),
    revoked: t("已注销"),
    failed: t("失败"),
  };
  return map[status] ?? status;
}
const toneMap: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = {
  online: "success",
  failed: "danger",
  pairing: "info",
  pending_authorization: "warning",
};
const tone = (status: string): "success" | "info" | "warning" | "danger" | "neutral" =>
  toneMap[status] ?? "neutral";

export function ProtocolAccountsPage() {
  const locale = useLocale();
  const records = useAsync(() => listProtocolAccounts(), []);
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{ name: string; code: string } | null>(null);
  const [qr, setQr] = useState<{ id: string; name: string; payload: string } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (!qr) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setQrDataUrl(null);
      return () => {
        active = false;
      };
    }
    void QRCode.toDataURL(qr.payload, {
      width: 280,
      margin: 2,
      errorCorrectionLevel: "M",
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setError(t("二维码渲染失败，请关闭后重新发起扫码关联。"));
      });
    return () => {
      active = false;
    };
  }, [qr]);
  useEffect(() => {
    if (!qr) return;
    const timer = window.setInterval(() => {
      void getProtocolQr(qr.id)
        .then((result) => {
          setQr((current) =>
            current?.id === qr.id ? { ...current, payload: result.qr } : current
          );
        })
        .catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(timer);
    // 故意用 qr?.id 而非 qr：仅在 ID 变化时重建轮询，避免 payload 更新引发循环。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qr?.id]);
  const rows = useMemo(
    () =>
      (records.data ?? []).filter((item) => {
        const hit =
          !keyword.trim() ||
          `${item.name} ${item.phone_masked}`.toLowerCase().includes(keyword.trim().toLowerCase());
        return hit && (!status || item.status === status);
      }),
    [keyword, records.data, status]
  );

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await createProtocolAccount({ name: name.trim(), phone_e164: phone.trim() });
      setOpen(false);
      setName("");
      setPhone("");
      records.reload();
    } catch {
      setError(t("创建失败：请检查名称、E.164 号码和后端连接。"));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (item: ProtocolAccount) => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(t("确认注销应用协议号「{name}」？", { name: item.name }))) return;
    try {
      await revokeProtocolAccount(item.id);
      records.reload();
    } catch {
      setError(t("注销失败，请稍后重试。"));
    }
  };
  const beginPairing = async (item: ProtocolAccount) => {
    setError(null);
    try {
      const result = await startProtocolPairing(item.id);
      setPairing({ name: item.name, code: result.pairing_code });
      records.reload();
    } catch {
      setError(t("无法发起配对，请确认号码可用后重试。"));
    }
  };
  const beginQr = async (item: ProtocolAccount) => {
    setError(null);
    try {
      const result = await startProtocolQr(item.id);
      setQr({
        id: item.id,
        name: item.name,
        payload: result.qr,
      });
      records.reload();
    } catch {
      setError(t("无法生成扫码二维码，请检查后端网络代理后重试。"));
    }
  };
  const cancelPairing = async (item: ProtocolAccount) => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(t("确认终止「{name}」当前的配对吗？", { name: item.name }))) return;
    setError(null);
    try {
      await disconnectProtocolAccount(item.id);
      setPairing(null);
      setQr(null);
      records.reload();
    } catch {
      setError(t("终止配对失败，请稍后重试。"));
    }
  };
  const reconnect = async (item: ProtocolAccount) => {
    setError(null);
    try {
      await connectProtocolAccount(item.id);
      window.setTimeout(() => records.reload(), 1_000);
    } catch {
      setError(t("无法恢复连接，请确认该记录已完成官方扫码关联。 "));
    }
  };
  const statusFilterOpts = useMemo(
    () => [
      { value: "", label: t("全部状态") },
      { value: "pending_authorization", label: t("待授权") },
      { value: "pairing", label: t("配对中") },
      { value: "online", label: t("在线") },
      { value: "offline", label: t("离线") },
      { value: "revoked", label: t("已注销") },
      { value: "failed", label: t("失败") },
    ],
    [locale]
  );

  const columns: TableColumn<ProtocolAccount>[] = useMemo(
    () => [
      {
        key: "sequence",
        header: t("序号"),
        render: (_row, index) => index + 1,
      },
      { key: "name", header: t("应用协议号名称") },
      {
        key: "protocol_code",
        header: t("应用协议号"),
        render: (row) => row.protocol_code ?? "—",
      },
      {
        key: "phone",
        header: t("关联号码"),
        render: (row) => row.phone_masked,
      },
      {
        key: "status",
        header: t("状态"),
        render: (row) => (
          <Badge tone={tone(row.status)}>{statusLabel(row.status)}</Badge>
        ),
      },
      {
        key: "updated",
        header: t("更新时间"),
        render: (row) => new Date(row.updated_at).toLocaleString(),
      },
      {
        key: "ops",
        header: t("操作"),
        render: (row) => (
          <span className="hx-row" style={{ gap: 6 }}>
            {row.status === "pairing" ? (
              <>
                <Button variant="ghost" onClick={() => void reconnect(row)}>
                  {t("恢复连接")}
                </Button>
                <Button variant="ghost" onClick={() => void cancelPairing(row)}>
                  {t("终止配对")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  disabled={row.status === "revoked"}
                  onClick={() => void beginQr(row)}
                >
                  {t("扫码关联")}
                </Button>
                <Button
                  variant="ghost"
                  disabled={row.status === "revoked"}
                  onClick={() => void beginPairing(row)}
                >
                  {t("配对码")}
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              disabled={row.status === "revoked"}
              onClick={() => void revoke(row)}
            >
              {t("注销")}
            </Button>
          </span>
        ),
      },
    ],
    [locale]
  );

  return (
    <div>
      <div className="hx-page-title">{t("应用协议号")}</div>
      {error && <Alert tone="danger">{error}</Alert>}
      <MonitorFilterPanel
        actions={
          <Button variant="secondary" onClick={() => setOpen(true)}>
            {t("+ 新建应用协议号")}
          </Button>
        }
      >
        <Input
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder={t("按名称或号码查询")}
        />
        <Select
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          options={statusFilterOpts}
        />
        <Button
          variant="secondary"
          disabled={!keyword && !status}
          onClick={() => {
            setKeyword("");
            setStatus("");
          }}
        >
          {t("重置")}
        </Button>
      </MonitorFilterPanel>
      <MonitorTablePanel>
        <AsyncView
          loading={records.loading}
          error={records.error}
          data={records.data}
          onRetry={records.reload}
          isEmpty={() => rows.length === 0}
          emptyTitle={t("暂无应用协议号")}
          emptyDescription={t("新建后由号码持有人完成首次官方关联。")}
        >
          {() => <Table columns={columns} rows={rows} rowKey={(row) => row.id} />}
        </AsyncView>
      </MonitorTablePanel>
      <Modal open={open} title={t("新建应用协议号")} onClose={() => !busy && setOpen(false)}>
        <div className="hx-stack">
          <Alert tone="info">
            {t("创建后状态为“待授权”；下一步由号码持有人完成官方配对，不导入或购买第三方账号。")}
          </Alert>
          <Input
            label={t("应用协议号名称")}
            value={name}
            placeholder={t("例如：客服 A")}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            label={t("企业自有号码（E.164）")}
            value={phone}
            placeholder="+8613800138000"
            onChange={(event) => setPhone(event.target.value)}
          />
          <div className="hx-row" style={{ justifyContent: "flex-end", gap: 8 }}>
            <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
              {t("取消")}
            </Button>
            <Button disabled={busy || !name.trim() || !phone.trim()} onClick={() => void create()}>
              {t("创建")}
            </Button>
          </div>
        </div>
      </Modal>
      <Modal open={pairing !== null} title={t("WhatsApp 配对码")} onClose={() => setPairing(null)}>
        <div className="hx-stack">
          <Alert tone="info">
            {t(
              "请由该号码持有人在 WhatsApp 官方客户端的“已关联设备”中输入此配对码。完成后刷新列表查看状态。"
            )}
          </Alert>
          <div
            style={{
              fontSize: 28,
              letterSpacing: 4,
              textAlign: "center",
            }}
          >
            {pairing?.code}
          </div>
          <div className="hx-page-sub">
            {t("应用协议号")}：{pairing?.name}
          </div>
          <div className="hx-row" style={{ justifyContent: "flex-end" }}>
            <Button
              onClick={() => {
                setPairing(null);
                records.reload();
              }}
            >
              {t("完成")}
            </Button>
          </div>
        </div>
      </Modal>
      <Modal open={qr !== null} title={t("WhatsApp 扫码关联")} onClose={() => setQr(null)}>
        <div className="hx-stack">
          <Alert tone="info">
            {t(
              "请由该号码持有人使用 WhatsApp 主手机：设置 → 已关联设备 → 关联设备，扫描此二维码。二维码仅短时有效，关闭后请重新生成。"
            )}
          </Alert>
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              minHeight: 280,
            }}
          >
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                width={280}
                height={280}
                alt={t("WhatsApp 扫码关联二维码")}
              />
            ) : (
              t("正在生成二维码…")
            )}
          </div>
          <div className="hx-page-sub">
            {t("应用协议号")}：{qr?.name}
          </div>
          <div className="hx-row" style={{ justifyContent: "flex-end" }}>
            <Button
              onClick={() => {
                setQr(null);
                records.reload();
              }}
            >
              {t("完成")}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
