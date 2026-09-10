import { t } from "../../i18n/t";
import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Input, SafetyNotice, Tabs } from "@hx/ui";
import { ApiError } from "../../api/errors";
import { apiClient } from "../../api/apiClient";
import { listMediaFiles, fetchMediaFileContent, fetchMediaFileText } from "../../api/mediaApi";
import { resolveElectronApiBaseUrl } from "../../api/resolveApiBaseUrl";
import type { MediaFile, MediaFileType } from "../../api/types";

export interface MaterialPanelProps {
  waMode: boolean;
  accountEnvId: string;
  platform?: "whatsapp" | "telegram";
  /** TG 素材仅附加、需手动点发送时回调（用于关闭抽屉露出聊天区） */
  onNeedManualConfirm?: () => void;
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
  const [textPreview, setTextPreview] = useState<string | null>(null);

  useEffect(() => {
    if (item.type === "image") {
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
    }

    if (item.type === "text") {
      let cancelled = false;
      void fetchMediaFileText(item.id)
        .then((text) => {
          if (!cancelled) setTextPreview(text.trim());
        })
        .catch(() => {
          if (!cancelled) setTextPreview(null);
        });
      return () => {
        cancelled = true;
      };
    }

    return undefined;
  }, [item.id, item.type]);

  if (item.type === "image" && previewUrl) {
    return <img className="hx-materials-card__img" src={previewUrl} alt={item.name} loading="lazy" />;
  }

  if (item.type === "text") {
    return (
      <div className="hx-materials-card__text" aria-hidden>
        {textPreview ?? item.name}
      </div>
    );
  }

  return (
    <div className="hx-materials-card__icon" aria-hidden>
      {TYPE_ICONS[item.type]}
    </div>
  );
}

export function MaterialPanel({
  waMode,
  accountEnvId,
  platform = "whatsapp",
  onNeedManualConfirm
}: MaterialPanelProps) {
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
    const toTg = platform === "telegram";
    const sendFn = toTg ? materialsApi?.sendRemoteToTelegram : materialsApi?.sendRemoteToWhatsApp;
    if (!sendFn) {
      setError(t("素材发送接口不可用，请使用 Electron 桌面端。"));
      return;
    }
    setSendingId(item.id);
    setError(null);
    setNotice(null);
    try {
      // TG：侧栏打开时 WebContentsView 会被藏掉，注入点发送会失败。先关抽屉再发。
      if (toTg) {
        onNeedManualConfirm?.();
        await new Promise((r) => window.setTimeout(r, 280));
      }
      const access = apiClient.tokens.getAccess() ?? undefined;
      const res = await sendFn({
        media_id: item.id,
        type: item.type,
        name: item.name,
        mime_type: item.mime_type,
        access_token: access,
        api_base_url: resolveElectronApiBaseUrl(),
        account_env_id: accountEnvId
      });
      if (!res.ok) {
        const platformErr = typeof (res as { platform_error?: string }).platform_error === "string"
          ? (res as { platform_error?: string }).platform_error
          : undefined;
        const platformLabel = toTg ? "Telegram" : "WhatsApp";
        const msg =
          res.error === "unauthorized"
            ? t("登录态已失效，请重新登录。")
            : res.error === "media_not_found"
              ? t("素材不存在或已被删除。")
              : res.error === "remote_fetch_failed"
                ? `素材下载失败（HTTP ${(res as { status?: number }).status ?? "?"}），请确认后端已部署最新版本。`
                : res.error === "platform_send_failed" || res.reason === "platform_send_failed"
                  ? `${platformLabel} 发送失败${platformErr ? `：${platformErr}` : t("，请检查文件格式与大小后重试。")}`
                  : res.reason === "message_ack_failed" || res.reason === "message_ack_timeout"
                    ? `${platformLabel} 未确认发送成功，请检查网络或文件大小后重试。`
                    : res.reason ?? res.error ?? t("发送失败");
        setError(msg);
        return;
      }
      if (res.sent) {
        setNotice(item.type === "text" ? t("文字已发送") : `已发送：${item.name}`);
      } else {
        setNotice(
          `素材已附加到 ${toTg ? "Telegram" : "WhatsAppt("}，请手动确认发送（${res.reason ?? ")等待发送按钮"}）`
        );
        if (toTg) onNeedManualConfirm?.();
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSendingId(null);
    }
  };

  const platformLabel = platform === "telegram" ? "Telegram" : "WhatsApp";

  return (
    <div className="hx-stack">
      <SafetyNotice>
        {t("素材来自后台线上素材库。点击素材将直接发送到当前 {platform} 会话（仅内存拉取，不保存到本地），发送前请确认聊天对象正确。", {
          platform: platformLabel
        })}
      </SafetyNotice>

      <Tabs
        items={TAB_ITEMS.map((item) => ({ ...item, label: t(item.label) }))}
        value={activeTab}
        onChange={(key) => setActiveTab(key as TabKey)}
      />

      <div className="hx-materials-toolbar">
        <div className="hx-row hx-materials-search">
          <Input
            value={keyword}
            placeholder={t("搜索素材名称")}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setSearchKw(keyword.trim());
            }}
          />
          <Button variant="secondary" onClick={() => setSearchKw(keyword.trim())}>{t("搜索")}</Button>
          <Button variant="ghost" loading={loading} onClick={() => void refresh()}>{t("刷新")}</Button>
        </div>
      </div>

      {!waMode && (
        <Alert tone="warning">{t("当前未进入 IM 容器模式，发送功能不可用。请使用 Electron 并打开 WhatsApp / Telegram 会话。")}</Alert>
      )}

      {error && <Alert tone="danger">{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}

      {loading ? (
        <div className="hx-materials-empty">{t("加载中…")}</div>
      ) : items.length === 0 ? (
        <div className="hx-materials-empty">{t("该分类暂无素材，请先在后台管理系统上传。")}</div>
      ) : (
        <div className="hx-materials-grid">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`hx-materials-card${item.type === "text" ? " hx-materials-card--text" : ""}`}
              disabled={!waMode || sendingId !== null}
              title={item.type === "text" ? t("点击发送文字") : `发送 ${item.name}`}
              onClick={() => void sendMaterial(item)}
            >
              <MaterialThumb item={item} />
              <div className="hx-materials-card__meta">
                {item.type !== "text" && <span className="hx-materials-card__name">{item.name}</span>}
                {item.type !== "text" && <span className="hx-materials-card__size">{formatSize(item.size)}</span>}
                {item.remark && <span className="hx-materials-card__remark">{item.remark}</span>}
              </div>
              {sendingId === item.id && <span className="hx-materials-card__sending">{t("发送中…")}</span>}
            </button>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="hx-row hx-materials-pagination">
          <Button variant="ghost" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            {t("上一页")}
          </Button>
          <span className="hx-materials-page-info">{page} / {totalPages}</span>
          <Button variant="ghost" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
            {t("下一页")}
          </Button>
        </div>
      )}
    </div>
  );
}
