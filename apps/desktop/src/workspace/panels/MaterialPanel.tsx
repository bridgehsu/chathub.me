import { useCallback, useEffect, useState } from "react";
import { Alert, Button, SafetyNotice } from "@hx/ui";

export interface MaterialItemView {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  thumbnailDataUrl: string;
}

export interface MaterialPanelProps {
  waMode: boolean;
  accountEnvId: string;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MaterialPanel({ waMode, accountEnvId }: MaterialPanelProps) {
  const materialsApi = typeof window !== "undefined" ? window.hx?.materials : undefined;
  const [folder, setFolder] = useState("");
  const [items, setItems] = useState<MaterialItemView[]>([]);
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!materialsApi) return;
    setLoading(true);
    setError(null);
    try {
      const res = await materialsApi.list();
      if (res.error) {
        setError(res.error);
        setItems([]);
        return;
      }
      setFolder(res.folder ?? "");
      setItems(res.items ?? []);
    } catch (e) {
      setError(String(e));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [materialsApi]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const pickFolder = async () => {
    if (!materialsApi) return;
    setPicking(true);
    setError(null);
    try {
      const res = await materialsApi.pickFolder();
      if (res.error) {
        setError(res.error);
        return;
      }
      setFolder(res.folder ?? "");
      setItems(res.items ?? []);
    } catch (e) {
      setError(String(e));
    } finally {
      setPicking(false);
    }
  };

  const sendMaterial = async (id: string) => {
    if (!materialsApi) return;
    setSendingId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await materialsApi.sendToWhatsApp({ id, account_env_id: accountEnvId });
      if (!res.ok) {
        setError(res.reason ?? res.error ?? "发送失败");
        return;
      }
      if (res.sent) {
        setNotice(`已发送：${id}`);
      } else {
        setNotice(`图片已附加到 WhatsApp，请手动确认发送（${res.reason ?? "等待发送按钮"}）`);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setSendingId(null);
    }
  };

  if (!materialsApi) {
    return (
      <Alert tone="info">
        本地素材库仅在 Electron 桌面端可用。请在浏览器 mock 模式下使用 WhatsApp 容器后再试。
      </Alert>
    );
  }

  return (
    <div className="hx-stack">
      <SafetyNotice>
        素材来自本地文件夹（后续可接后端数据库）。点击图片将<b>直接发送到当前 WhatsApp 会话</b>，发送前请确认聊天对象正确。
      </SafetyNotice>

      <div className="hx-materials-toolbar">
        <div className="hx-materials-folder" title={folder}>
          目录：<span>{folder || "—"}</span>
        </div>
        <div className="hx-row">
          <Button variant="ghost" loading={loading} onClick={() => void refresh()}>刷新</Button>
          <Button variant="secondary" loading={picking} onClick={() => void pickFolder()}>更换文件夹</Button>
        </div>
      </div>

      {!waMode && (
        <Alert tone="warning">当前未进入 WhatsApp 容器模式，发送功能不可用。请使用 Electron 并打开 WhatsApp 会话。</Alert>
      )}

      {error && <Alert tone="danger">{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}

      {loading ? (
        <div className="hx-materials-empty">加载中…</div>
      ) : items.length === 0 ? (
        <div className="hx-materials-empty">
          文件夹内暂无图片。请将图片放入上述目录，或点击「更换文件夹」选择其他目录。
        </div>
      ) : (
        <div className="hx-materials-grid">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="hx-materials-card"
              disabled={!waMode || sendingId !== null}
              title={`发送 ${item.name}`}
              onClick={() => void sendMaterial(item.id)}
            >
              <img className="hx-materials-card__img" src={item.thumbnailDataUrl} alt={item.name} />
              <div className="hx-materials-card__meta">
                <span className="hx-materials-card__name">{item.name}</span>
                <span className="hx-materials-card__size">{formatSize(item.sizeBytes)}</span>
              </div>
              {sendingId === item.id && <span className="hx-materials-card__sending">发送中…</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
