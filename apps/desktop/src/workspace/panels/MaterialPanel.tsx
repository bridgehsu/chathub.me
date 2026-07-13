import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Input, SafetyNotice, Tabs } from "@hx/ui";
import { ApiError } from "../../api/errors";
import { apiClient } from "../../api/apiClient";
import { listMediaFiles, fetchMediaFileContent } from "../../api/mediaApi";
import type { MediaFile, MediaFileType } from "../../api/types";

export interface MaterialPanelProps {
  waMode: boolean;
  accountEnvId: string;
}

const TAB_ITEMS = [
  { key: "image", label: "图片" },
  { key: "video", label: "视频" },
  { key: "file", label: "文件" },
  { key: "text", label: "文字" }
] as const;

type TabKey = (typeof TAB_ITEMS)[number]["key"];

const TYPE_ICONS: Record<MediaFileType, string> = {
  image: "🖼",
  video: "🎬",
  text: "📄",
  file: "📎"
};

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function MaterialThumb({ item }: { item: MediaFile }) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (item.type !== "image") return;
    let cancelled = false;
    let objectUrl: string | null = null;
    void fetchMediaFileContent(item.id)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setPreviewUrl(null);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item.id, item.type]);

  if (item.type === "image" && previewUrl) {
    return <img className="hx-materials-card__img" src={previewUrl} alt={item.name} loading="lazy" />;
  }

  return (
    <div className="hx-materials-card__icon" aria-hidden>
      {TYPE_ICONS[item.type]}
    </div>
  );
}

export function MaterialPanel({ waMode, accountEnvId }: MaterialPanelProps) {
  const materialsApi = typeof window !== "undefined" ? window.hx?.materials : undefined;
  const [activeTab, setActiveTab] = useState<TabKey>("image");
  const [keyword, setKeyword] = useState("");
  const [searchKw, setSearchKw] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<MediaFile[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pageSize = 20;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listMediaFiles({
        type: activeTab,
        keyword: searchKw || undefined,
        page,
        page_size: pageSize
      });
      setItems(res.data);
      setTotal(res.pagination.total);
    } catch (e) {
      setItems([]);
      setTotal(0);
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [activeTab, page, searchKw]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, searchKw]);

  const sendMaterial = async (item: MediaFile) => {
    if (!materialsApi?.sendRemoteToWhatsApp) {
      setError("素材发送接口不可用，请使用 Electron 桌面端。");
      return;
    }
    setSendingId(item.id);
    setError(null);
    setNotice(null);
    try {
      const access = apiClient.tokens.getAccess() ?? undefined;
      const res = await materialsApi.sendRemoteToWhatsApp({
        media_id: item.id,
        type: item.type,
        name: item.name,
        mime_type: item.mime_type,
        access_token: access,
        account_env_id: accountEnvId
      });
      if (!res.ok) {
        setError(res.reason ?? res.error ?? "发送失败");
        return;
      }
      if (res.sent) {
        setNotice(`已发送：${item.name}`);
      } else {
        setNotice(`素材已附加到 WhatsApp，请手动确认发送（${res.reason ?? "等待发送按钮"}）`);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSendingId(null);
    }
  };

  return (
    <div className="hx-stack">
      <SafetyNotice>
        素材来自后台线上素材库。点击素材将<b>直接发送到当前 WhatsApp 会话</b>（仅内存拉取，不保存到本地），发送前请确认聊天对象正确。
      </SafetyNotice>

      <Tabs
        items={[...TAB_ITEMS]}
        value={activeTab}
        onChange={(key) => setActiveTab(key as TabKey)}
      />

      <div className="hx-materials-toolbar">
        <div className="hx-row hx-materials-search">
          <Input
            value={keyword}
            placeholder="搜索素材名称"
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setSearchKw(keyword.trim());
            }}
          />
          <Button variant="secondary" onClick={() => setSearchKw(keyword.trim())}>搜索</Button>
          <Button variant="ghost" loading={loading} onClick={() => void refresh()}>刷新</Button>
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
        <div className="hx-materials-empty">该分类暂无素材，请先在后台管理系统上传。</div>
      ) : (
        <div className="hx-materials-grid">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="hx-materials-card"
              disabled={!waMode || sendingId !== null}
              title={`发送 ${item.name}`}
              onClick={() => void sendMaterial(item)}
            >
              <MaterialThumb item={item} />
              <div className="hx-materials-card__meta">
                <span className="hx-materials-card__name">{item.name}</span>
                <span className="hx-materials-card__size">{formatSize(item.size)}</span>
                {item.remark && <span className="hx-materials-card__remark">{item.remark}</span>}
              </div>
              {sendingId === item.id && <span className="hx-materials-card__sending">发送中…</span>}
            </button>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="hx-row hx-materials-pagination">
          <Button variant="ghost" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            上一页
          </Button>
          <span className="hx-materials-page-info">{page} / {totalPages}</span>
          <Button variant="ghost" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
            下一页
          </Button>
        </div>
      )}
    </div>
  );
}
