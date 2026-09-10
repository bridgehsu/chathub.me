import { t } from "../i18n/t";
import { useEffect, useState } from "react";
import { fetchMessageContent, type ImMessageRow } from "../api/imApi";

function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** 图片/视频可预览；其他附件仅下载。 */
export function ImAttachmentView({
  message,
  onPreview
}: {
  message: ImMessageRow;
  onPreview: (kind: "image" | "video", url: string, name: string) => void;
}) {
  const att = message.attachment;
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!att || message.deleted) return;
    let revoked: string | null = null;
    let cancelled = false;
    setLoading(true);
    setError(false);
    void fetchMessageContent(message.id)
      .then((blob) => {
        if (cancelled) return;
        const objectUrl = URL.createObjectURL(blob);
        revoked = objectUrl;
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [att, message.deleted, message.id]);

  if (!att || message.deleted) return null;

  const name = att.file_name || t("附件");
  const meta = formatBytes(att.size_bytes);

  const download = () => {
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
  };

  if (att.kind === "image") {
    return (
      <div className="hx-im__attach">
        {loading && <span className="hx-im__attach-status">{t("图片加载中…")}</span>}
        {error && <span className="hx-im__attach-status">{t("图片加载失败")}</span>}
        {url && (
          <button type="button" className="hx-im__attach-media" onClick={() => onPreview("image", url, name)}>
            <img src={url} alt={name} />
          </button>
        )}
        <div className="hx-im__attach-bar">
          <span>{name}</span>
          {meta && <em>{meta}</em>}
          <button type="button" disabled={!url} onClick={download}>
            {t("下载")}
          </button>
        </div>
      </div>
    );
  }

  if (att.kind === "video") {
    return (
      <div className="hx-im__attach">
        {loading && <span className="hx-im__attach-status">{t("视频加载中…")}</span>}
        {error && <span className="hx-im__attach-status">{t("视频加载失败")}</span>}
        {url && (
          <div className="hx-im__attach-video">
            <video src={url} controls preload="metadata" />
            <button type="button" className="hx-im__attach-expand" onClick={() => onPreview("video", url, name)}>
              {t("放大")}
            </button>
          </div>
        )}
        <div className="hx-im__attach-bar">
          <span>{name}</span>
          {meta && <em>{meta}</em>}
          <button type="button" disabled={!url} onClick={download}>
            {t("下载")}
          </button>
        </div>
      </div>
    );
  }

  const ensureAndDownload = () => {
    if (url) {
      download();
      return;
    }
    setLoading(true);
    setError(false);
    void fetchMessageContent(message.id)
      .then((blob) => {
        const objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        const a = document.createElement("a");
        a.href = objectUrl;
        a.download = name;
        a.click();
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  };

  return (
    <div className="hx-im__attach hx-im__attach--file">
      <div className="hx-im__attach-fileicon">{t("文件")}</div>
      <div className="hx-im__attach-filemeta">
        <strong>{name}</strong>
        <span>{error ? t("加载失败") : meta || att.mime_type || t("附件")}</span>
      </div>
      <button type="button" className="hx-im__btn hx-im__btn--primary" disabled={loading} onClick={ensureAndDownload}>
        {loading ? t("准备中…") : t("下载查看")}
      </button>
    </div>
  );
}
