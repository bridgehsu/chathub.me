/*
 * 聊天归档浏览：客服卡片 → 同窗左右分栏（左会话列表 / 右气泡）+ 向上滚动加载更早消息。
 * 外联归档按 WhatsApp / Telegram 分栏；IM 归档独立入口。
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type UIEvent,
} from "react";
import { Alert, Badge, Button, Modal, Tabs } from "@hx/ui";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import {
  listArchiveBrowseConversations,
  listArchiveBrowseMessages,
  listArchiveBrowseOperators,
  listImArchiveBrowseConversations,
  listImArchiveBrowseMessages,
  listImArchiveBrowseOperators,
  type ExternalArchivePlatform,
} from "../../api/archiveApi";
import type {
  ArchiveBrowseConversation,
  ArchiveBrowseMessage,
  ArchiveBrowseOperator,
  MsgType,
} from "../../api/types";
import { decodeTextBytes } from "../../textEncoding";
import {
  EditHistoryToggle,
  hasEditHistory,
  MessageEditHistoryLoader,
} from "../../components/MessageEditHistory";
import "./chat.css";
import { t, useLocale } from "../../i18n";

export type ChatArchiveMode = "whatsapp" | "im";

const PAGE_LIMIT = 40;

function platformLabel(platform: string | null | undefined): string {
  if (platform === "telegram") return "Telegram";
  if (platform === "whatsapp") return "WhatsApp";
  if (platform === "im") return "IM";
  return platform?.trim() || "—";
}

function PlatformBadge({ platform }: { platform: string | null | undefined }) {
  if (!platform || platform === "im") return null;
  return (
    <Badge tone={platform === "telegram" ? "warning" : "success"}>{platformLabel(platform)}</Badge>
  );
}

type BodyMedia =
  | { kind: "text"; text: string }
  | { kind: "image"; src: string; mime: string; label: string; caption?: string }
  | { kind: "audio"; src: string; mime: string; label: string; caption?: string }
  | { kind: "video"; src: string; mime: string; label: string; caption?: string }
  | { kind: "file"; src: string; mime: string; label: string; caption?: string };

type MediaKind = Exclude<BodyMedia["kind"], "text">;

function looksLikeBase64(value: string): boolean {
  const t = value.replace(/\s/g, "");
  if (t.length < 64) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(t);
}

function sniffMime(b64: string, typeHint?: MsgType): string {
  if (b64.startsWith("/9j/")) return "image/jpeg";
  if (b64.startsWith("iVBOR")) return "image/png";
  if (b64.startsWith("R0lGOD")) return "image/gif";
  if (b64.startsWith("UklGR")) return typeHint === "voice" ? "audio/wav" : "image/webp";
  if (b64.startsWith("T2dnUw") || b64.startsWith("GkXf"))
    return typeHint === "video" ? "video/webm" : "audio/ogg";
  if (typeHint === "image" || typeHint === "sticker") return "image/jpeg";
  if (typeHint === "video") return "video/mp4";
  if (typeHint === "voice") return "audio/ogg";
  return "application/octet-stream";
}

function mediaKindFromMime(mime: string): MediaKind {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  return "file";
}

function mediaLabel(kind: MediaKind): string {
  if (kind === "image") return t("图片");
  if (kind === "audio") return t("语音/音频");
  if (kind === "video") return t("视频");
  return t("文件");
}

function mimeFromUrl(url: string, typeHint?: MsgType): string {
  const path = url.split("?")[0]?.toLowerCase() || "";
  if (/\.(png)(\b|$)/.test(path)) return "image/png";
  if (/\.(jpe?g)(\b|$)/.test(path)) return "image/jpeg";
  if (/\.(gif)(\b|$)/.test(path)) return "image/gif";
  if (/\.(webp)(\b|$)/.test(path)) return "image/webp";
  if (/\.(mp4|m4v|mov)(\b|$)/.test(path)) return "video/mp4";
  if (/\.(webm)(\b|$)/.test(path)) return "video/webm";
  if (/\.(ogg|opus)(\b|$)/.test(path)) return "audio/ogg";
  if (/\.(mp3)(\b|$)/.test(path)) return "audio/mpeg";
  if (/\.(wav)(\b|$)/.test(path)) return "audio/wav";
  if (/\.(pdf)(\b|$)/.test(path)) return "application/pdf";
  if (/\.(txt)(\b|$)/.test(path)) return "text/plain; charset=utf-8";
  if (/\.(docx?|xlsx?|pptx?|zip|rar|7z)(\b|$)/.test(path)) return "application/octet-stream";
  if (typeHint === "file") return "application/octet-stream";
  if (typeHint === "video") return "video/mp4";
  if (typeHint === "voice") return "audio/ogg";
  if (typeHint === "image" || typeHint === "sticker") return "image/jpeg";
  return "application/octet-stream";
}

function forcedMediaKind(type: MsgType | undefined, kindFromMime: MediaKind): MediaKind {
  if (type === "video") return "video";
  if (type === "voice") return "audio";
  if (type === "image" || type === "sticker") return "image";
  if (type === "file") return "file";
  return kindFromMime;
}

function extractHttpUrl(text: string): { url: string; caption?: string } | null {
  const atStart = /^(https?:\/\/\S+)/i.exec(text);
  if (atStart) {
    const url = atStart[1] as string;
    const caption = text.slice(url.length).trim() || undefined;
    return { url, caption };
  }
  const anywhere = /(https?:\/\/[^\s<>"']+)/i.exec(text);
  if (!anywhere) return null;
  const url = anywhere[1] as string;
  const caption = text.replace(url, "").trim() || undefined;
  return { url, caption };
}

function filenameFromUrl(url: string): string {
  try {
    const path = new URL(url).pathname;
    const name = decodeURIComponent(path.split("/").pop() || "");
    return name || t("附件");
  } catch {
    const seg = url.split("?")[0]?.split("/").pop() || "";
    try {
      return decodeURIComponent(seg) || t("附件");
    } catch {
      return seg || t("附件");
    }
  }
}

function pendingDiskLabel(type?: MsgType, filename?: string): string {
  const name = (filename || "").trim();
  let base: string;
  if (type === "image" || type === "sticker") base = t("图片正在落盘");
  else if (type === "video") base = t("视频正在落盘");
  else if (type === "voice") base = t("语音正在落盘");
  else if (type === "file") base = t("文件正在落盘");
  else base = t("附件正在落盘");
  return name ? `[${base} · ${name}]` : `[${base}]`;
}

function isPendingDiskBodyText(text: string): boolean {
  const t = text.trim();
  return (
    /^__pending_disk__(:|\n|$)/i.test(t) ||
    t === "__pending_upload__" ||
    t === "__pending_media__" ||
    t === "__media_pending__"
  );
}

function normalizeBrowseFileName(name: string): string {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, "");
}

function browseFileNamesMatch(a?: string, b?: string): boolean {
  const na = normalizeBrowseFileName(a || "");
  const nb = normalizeBrowseFileName(b || "");
  if (!na || !nb) return false;
  const extA = na.includes(".") ? na.slice(na.lastIndexOf(".")) : "";
  const extB = nb.includes(".") ? nb.slice(nb.lastIndexOf(".")) : "";
  if (extA && extB && extA !== extB) return false;
  if (na === nb) return true;
  for (const sep of ["...", "…", "⋯", "‥"]) {
    if (na.includes(sep)) {
      const [p, s] = na.split(sep);
      if (p && s && nb.includes(p) && nb.endsWith(s)) return true;
    }
    if (nb.includes(sep)) {
      const [p, s] = nb.split(sep);
      if (p && s && na.includes(p) && na.endsWith(s)) return true;
    }
  }
  if (extA && extA === extB) {
    const stemA = na.slice(0, -extA.length);
    const stemB = nb.slice(0, -extB.length);
    if (stemA.length >= 3 && stemB.endsWith(stemA)) return true;
    if (stemB.length >= 3 && stemA.endsWith(stemB)) return true;
  }
  return false;
}

function pendingNameFromBody(body: string): string {
  const text = body.trim();
  if (text.includes("\n")) return text.split(/\r?\n/).slice(1).join(" ").trim();
  if (text.startsWith("__pending_disk__:")) return text.slice("__pending_disk__:".length).trim();
  return "";
}

/** 落盘成功后隐藏已被最终 URL 行替代的「正在落盘」占位（同会话邻近、同名文件） */
function hideSupersededPendingMessages(messages: ArchiveBrowseMessage[]): ArchiveBrowseMessage[] {
  const finalFiles = messages.filter((m) => {
    if (m.type !== "file" || m.direction !== "out") return false;
    const body = (m.body || "").trim();
    return /^https?:\/\//i.test(body.split(/\r?\n/)[0] || "");
  });
  if (!finalFiles.length) return messages;
  return messages.filter((m) => {
    if (m.type !== "file" || m.direction !== "out") return true;
    const body = (m.body || "").trim();
    if (!isPendingDiskBodyText(body)) return true;
    const pendingName = pendingNameFromBody(body);
    const pendingTs = m.sent_at ? Date.parse(m.sent_at) : NaN;
    return !finalFiles.some((f) => {
      const urlName = filenameFromUrl((f.body || "").trim().split(/\r?\n/)[0] || "");
      if (!browseFileNamesMatch(pendingName, urlName)) return false;
      if (!Number.isFinite(pendingTs) || !f.sent_at) return true;
      const finalTs = Date.parse(f.sent_at);
      if (!Number.isFinite(finalTs)) return true;
      return Math.abs(finalTs - pendingTs) <= 120_000;
    });
  });
}

function parseMessageBody(body: string | null | undefined, type?: MsgType): BodyMedia {
  const text = (body ?? "").trim();
  if (!text) {
    if (type === "image" || type === "sticker")
      return { kind: "text", text: t("[图片未归档]") };
    if (type === "video") return { kind: "text", text: t("[视频未归档]") };
    if (type === "voice") return { kind: "text", text: t("[语音未归档]") };
    if (type === "file") return { kind: "text", text: t("[文件未归档]") };
    return { kind: "text", text: "—" };
  }

  // 桌面端上传排队中：先占位，避免管理端完全看不到该条消息
  if (
    /^__pending_disk__(:|\n|$)/i.test(text) ||
    text === "__pending_upload__" ||
    text === "__pending_media__" ||
    text === "__media_pending__"
  ) {
    let name: string;
    if (text.includes("\n")) name = text.split(/\r?\n/).slice(1).join(" ").trim();
    else
      name = text.startsWith("__pending_disk__:")
        ? text.slice("__pending_disk__:".length).trim()
        : "";
    return { kind: "text", text: pendingDiskLabel(type, name) };
  }

  if (/^\[(image|video|file|voice|sticker)\](\n|$)/i.test(text)) {
    const name = text.includes("\n") ? text.split(/\r?\n/).slice(1).join(" ").trim() : "";
    if (type === "image" || type === "sticker" || /^\[image\]/i.test(text)) {
      return { kind: "text", text: name ? `[图片未归档 · ${name}]` : "[图片未归档]" };
    }
    if (type === "video" || /^\[video\]/i.test(text)) {
      return { kind: "text", text: name ? `[视频未归档 · ${name}]` : "[视频未归档]" };
    }
    if (type === "voice" || /^\[voice\]/i.test(text)) {
      return { kind: "text", text: name ? `[语音未归档 · ${name}]` : "[语音未归档]" };
    }
    if (type === "file" || /^\[file\]/i.test(text)) {
      return { kind: "text", text: name ? `[文件未归档 · ${name}]` : "[文件未归档]" };
    }
    return { kind: "text", text };
  }

  const extracted = extractHttpUrl(text);
  if (extracted) {
    const { url, caption } = extracted;
    const mime = mimeFromUrl(url, type);
    const kind = forcedMediaKind(type, mediaKindFromMime(mime));
    return {
      kind,
      src: url,
      mime,
      label: mediaLabel(kind),
      caption,
    };
  }

  const dataUrl = /^data:([\w.+/-]+);base64,([\s\S]+)$/i.exec(text);
  if (dataUrl) {
    const mime = dataUrl[1].toLowerCase();
    const kind = forcedMediaKind(type, mediaKindFromMime(mime));
    return {
      kind,
      src: `data:${mime};base64,${dataUrl[2].replace(/\s/g, "")}`,
      mime,
      label: mediaLabel(kind),
    };
  }

  if (type === "file" && !looksLikeBase64(text.replace(/\s/g, ""))) {
    return { kind: "text", text: text.startsWith("[") ? text : `[文件] ${text}` };
  }

  const compact = text.replace(/\s/g, "");
  if (!looksLikeBase64(compact)) return { kind: "text", text };

  const mime = sniffMime(compact, type);
  const kind = forcedMediaKind(type, mediaKindFromMime(mime));
  return {
    kind,
    src: `data:${mime};base64,${compact}`,
    mime,
    label: mediaLabel(kind),
  };
}

function linkStyle(extra?: CSSProperties): CSSProperties {
  return {
    background: "none",
    border: "none",
    padding: 0,
    color: "var(--hx-accent, #3b82f6)",
    cursor: "pointer",
    textDecoration: "underline",
    whiteSpace: "nowrap",
    font: "inherit",
    ...extra,
  };
}

function hasReplacedPreSend(row: ArchiveBrowseMessage): boolean {
  if (row.direction !== "out") return false;
  const pre = row.pre_send_body?.trim() || "";
  const body = (row.body ?? "").trim();
  if (!pre || !body) return false;
  return pre !== body;
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString();
}

function TxtFilePreview({ src }: { src: string }) {
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(src);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        setText(decodeTextBytes(new Uint8Array(buf)));
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : t("无法加载文本"));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [src]);
  if (err) return <div className="hx-page-sub">{err}</div>;
  if (text == null) return <div className="hx-page-sub">{t("加载中…")}</div>;
  return (
    <pre
      style={{
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        margin: 0,
        font: "inherit",
        maxHeight: "60vh",
        overflow: "auto",
      }}
    >
      {text}
    </pre>
  );
}

function MediaDetail({ media }: { media: BodyMedia }) {
  if (media.kind === "text") return <div style={{ whiteSpace: "pre-wrap" }}>{media.text}</div>;
  if (media.kind === "image") {
    return (
      <div className="hx-archive-media-detail">
        <img src={media.src} alt={media.label} />
      </div>
    );
  }
  if (media.kind === "video") {
    return (
      <div className="hx-archive-media-detail">
        <video src={media.src} controls />
      </div>
    );
  }
  if (media.kind === "audio") {
    return <audio src={media.src} controls style={{ width: "100%" }} />;
  }
  const name = filenameFromUrl(media.src);
  const isTxt = /\.txt(\b|$)/i.test(name) || media.mime.startsWith("text/");
  const isPdf = /\.pdf(\b|$)/i.test(name) || media.mime.includes("pdf");
  const canPreview =
    isTxt || isPdf || /\.(png|jpe?g|gif|webp|bmp)$/i.test(name) || media.mime.startsWith("image/");
  return (
    <div className="hx-archive-media-detail hx-archive-media-detail--file">
      <div className="hx-page-sub" style={{ marginBottom: 8 }}>
        {media.label} · {name}
      </div>
      <a
        href={media.src}
        target="_blank"
        rel="noreferrer"
        download={name}
        style={linkStyle({ marginBottom: 12, display: "inline-block" })}
      >
        {t("下载")}
      </a>
      {canPreview ? null : (
        <div className="hx-page-sub">{t("此文件类型暂不支持在线预览，请下载后查看。")}</div>
      )}
      {isTxt ? <TxtFilePreview src={media.src} /> : null}
      {isPdf ? (
        <iframe title={name} src={media.src} className="hx-archive-media-detail__frame" />
      ) : null}
      {/\.(png|jpe?g|gif|webp|bmp)$/i.test(name) || media.mime.startsWith("image/") ? (
        <img src={media.src} alt={name} />
      ) : null}
    </div>
  );
}

function isPreviewableFile(media: Extract<BodyMedia, { kind: "file" }>): boolean {
  const name = filenameFromUrl(media.src);
  const mime = (media.mime || "").toLowerCase();
  if (
    mime.startsWith("text/") ||
    mime.includes("pdf") ||
    mime.startsWith("image/") ||
    mime.startsWith("video/") ||
    mime.startsWith("audio/")
  ) {
    return true;
  }
  return /\.(txt|pdf|png|jpe?g|gif|webp|bmp|mp4|webm|mov|mp3|ogg|wav|m4a)$/i.test(name);
}

function BubbleBody({
  msg,
  mode,
  onOpenMedia,
  onViewOriginal,
}: {
  msg: ArchiveBrowseMessage;
  mode: ChatArchiveMode;
  onOpenMedia: (media: BodyMedia) => void;
  onViewOriginal?: (msg: ArchiveBrowseMessage) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const media = parseMessageBody(msg.body, msg.type);
  const history = hasEditHistory(msg);
  const showOriginal = mode !== "im" && hasReplacedPreSend(msg);

  let msgBody: ReactNode;
  if (msg.deleted) {
    msgBody = <span style={{ opacity: 0.65 }}>{t("[已删除]")}</span>;
  } else if (media.kind === "text") {
    msgBody = <div className="hx-wa-bubble__body">{media.text}</div>;
  } else {
    msgBody = (
      <div className="hx-wa-bubble__body">
        {media.kind === "image" ? (
          <img
            src={media.src}
            alt={media.label}
            title={t("点击查看详情")}
            style={{
              maxWidth: "100%",
              maxHeight: 220,
              borderRadius: 6,
              cursor: "pointer",
              display: "block",
            }}
            onClick={() => onOpenMedia(media)}
          />
        ) : null}
        {media.kind === "video" ? (
          <video
            src={media.src}
            muted
            playsInline
            preload="metadata"
            title={t("点击查看详情")}
            style={{
              maxWidth: "100%",
              maxHeight: 220,
              borderRadius: 6,
              cursor: "pointer",
              display: "block",
            }}
            onClick={() => onOpenMedia(media)}
          />
        ) : null}
        {media.kind === "audio" ? (
          <audio src={media.src} controls style={{ maxWidth: "100%", marginTop: 4 }} />
        ) : null}
        {media.kind === "file" ? (
          <div className="hx-wa-file">
            <div className="hx-wa-file__name">{filenameFromUrl(media.src) || media.label}</div>
            <div className="hx-wa-file__actions">
              {isPreviewableFile(media) ? (
                <button type="button" onClick={() => onOpenMedia(media)}>
                  {t("预览")}
                </button>
              ) : null}
              <a
                href={media.src}
                target="_blank"
                rel="noreferrer"
                download={filenameFromUrl(media.src)}
              >
                {t("下载")}
              </a>
            </div>
          </div>
        ) : null}
        {media.caption ? <div style={{ marginTop: 4 }}>{media.caption}</div> : null}
      </div>
    );
  }

  return (
    <div>
      {msgBody}
      <div className="hx-wa-bubble__meta">
        <span className="hx-wa-bubble__flags">
          {msg.deleted ? <Badge tone="danger">{t("已删除")}</Badge> : null}
          {msg.edited || (msg.edit_count ?? 0) > 0 ? (
            <Badge tone="neutral">
              {t("已编辑")}×{msg.edit_count ?? 1}
            </Badge>
          ) : null}
          {showOriginal ? (
            <button
              type="button"
              style={linkStyle({ color: "#53bdeb", fontSize: 11 })}
              onClick={() => onViewOriginal?.(msg)}
            >
              {t("原内容")}
            </button>
          ) : null}
          {history ? (
            <EditHistoryToggle expanded={expanded} onToggle={() => setExpanded((v) => !v)} />
          ) : null}
        </span>
        <span>{formatTime(msg.sent_at || msg.captured_at)}</span>
      </div>
      <MessageEditHistoryLoader messageId={msg.id} mode={mode} expanded={expanded} />
    </div>
  );
}

function ConversationChat({
  mode,
  platform,
  operator,
  conversation,
  onBack,
  personLabel,
}: {
  mode: ChatArchiveMode;
  platform: ExternalArchivePlatform;
  operator: ArchiveBrowseOperator;
  conversation: ArchiveBrowseConversation;
  onBack?: () => void;
  personLabel: string;
}) {
  const isIm = mode === "im";
  const [messages, setMessages] = useState<ArchiveBrowseMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<{ before_sent_at: string; before_id: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailMedia, setDetailMedia] = useState<BodyMedia | null>(null);
  const [originalMsg, setOriginalMsg] = useState<ArchiveBrowseMessage | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const loadingMoreRef = useRef(false);
  const stickBottomRef = useRef(true);

  const fetchPage = useCallback(
    async (before?: { before_sent_at: string; before_id: string } | null) => {
      const refs = conversation.conversation_refs?.length
        ? conversation.conversation_refs
        : [conversation.conversation_ref];
      const input = {
        operator_user_id: operator.operator_user_id,
        conversation_ref: conversation.conversation_ref,
        conversation_refs: refs,
        platform,
        limit: PAGE_LIMIT,
        before_sent_at: before?.before_sent_at,
        before_id: before?.before_id,
      };
      return isIm ? listImArchiveBrowseMessages(input) : listArchiveBrowseMessages(input);
    },
    [
      conversation.conversation_ref,
      conversation.conversation_refs,
      isIm,
      operator.operator_user_id,
      platform,
    ]
  );

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);

    setError(null);

    setMessages([]);

    setCursor(null);

    setHasMore(false);
    stickBottomRef.current = true;
    (async () => {
      try {
        const res = await fetchPage(null);
        if (cancelled) return;
        setMessages(res.messages);
        setHasMore(res.has_more);
        setCursor(
          res.next_before_sent_at && res.next_before_id
            ? { before_sent_at: res.next_before_sent_at, before_id: res.next_before_id }
            : null
        );
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : t("加载失败"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchPage]);

  useEffect(() => {
    if (loading || !stickBottomRef.current) return;
    const el = bodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [loading, messages.length]);

  async function loadOlder() {
    if (!hasMore || !cursor || loadingMoreRef.current) return;
    const el = bodyRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    stickBottomRef.current = false;
    try {
      const res = await fetchPage(cursor);
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const older = res.messages.filter((m) => !seen.has(m.id));
        return [...older, ...prev];
      });
      setHasMore(res.has_more);
      setCursor(
        res.next_before_sent_at && res.next_before_id
          ? { before_sent_at: res.next_before_sent_at, before_id: res.next_before_id }
          : null
      );
      requestAnimationFrame(() => {
        const node = bodyRef.current;
        if (!node) return;
        node.scrollTop = node.scrollHeight - prevHeight + prevTop;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : t("加载更早消息失败"));
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }

  function onScroll(e: UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    if (el.scrollTop < 48) void loadOlder();
  }

  return (
    <>
      <div className="hx-wa-chat">
        <div className="hx-wa-chat__header">
          <div>
            <div className="hx-wa-chat__title">{conversation.title}</div>
            <div className="hx-wa-chat__sub">
              {t("{label}：{name} · {platform} · {type} · {count} 条", {
                label: personLabel,
                name: operator.operator_name?.trim() || "—",
                platform: platformLabel(platform),
                type: conversation.chat_type === "group" ? t("群聊") : t("单聊"),
                count: conversation.message_count
              })}
            </div>
          </div>
          {onBack ? (
            <Button variant="ghost" onClick={onBack}>
              {t("返回会话列表")}
            </Button>
          ) : null}
        </div>
        <div className="hx-wa-chat__body" ref={bodyRef} onScroll={onScroll}>
          {loading ? <div className="hx-wa-chat__hint">{t("加载中…")}</div> : null}
          {!loading && error ? <div className="hx-wa-chat__hint">{error}</div> : null}
          {!loading && !error && hasMore ? (
            <div className="hx-wa-chat__hint">
              {loadingMore ? t("加载更早消息…") : t("向上滚动加载更早消息")}
            </div>
          ) : null}
          {!loading && !error && !hasMore && messages.length > 0 ? (
            <div className="hx-wa-chat__hint">{t("已到最早消息")}</div>
          ) : null}
          {!loading && !error && messages.length === 0 ? (
            <div className="hx-wa-chat__hint">{t("暂无消息")}</div>
          ) : null}
          {hideSupersededPendingMessages(messages).map((msg) => (
            <div
              key={msg.id}
              className={`hx-wa-row ${msg.direction === "out" ? "is-out" : "is-in"}`}
            >
              <div className="hx-wa-bubble">
                {msg.chat_type === "group" || msg.direction === "in" ? (
                  <div className="hx-wa-bubble__name">
                    {msg.sender_name?.trim() ||
                      (msg.direction === "out" ? personLabel : t("对方"))}
                  </div>
                ) : null}
                <BubbleBody
                  msg={msg}
                  mode={mode}
                  onOpenMedia={setDetailMedia}
                  onViewOriginal={setOriginalMsg}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <Modal
        open={!!detailMedia}
        title={
          detailMedia && detailMedia.kind !== "text"
            ? `${t("消息详情")} · ${detailMedia.label}`
            : t("消息详情")
        }
        onClose={() => setDetailMedia(null)}
        footer={
          <Button variant="ghost" onClick={() => setDetailMedia(null)}>
            {t("关闭")}
          </Button>
        }
      >
        {detailMedia ? <MediaDetail media={detailMedia} /> : null}
      </Modal>

      <Modal
        open={!!originalMsg}
        title={t("发送前原内容")}
        onClose={() => setOriginalMsg(null)}
        footer={
          <Button variant="ghost" onClick={() => setOriginalMsg(null)}>
            {t("关闭")}
          </Button>
        }
      >
        {originalMsg ? (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div className="hx-page-sub">
              {t("以下为敏感词/关键词替换前的内容；气泡内为实际发出内容。")}
            </div>
            <div
              style={{
                background: "var(--hx-bg-space-700)",
                borderRadius: "var(--hx-radius-md)",
                padding: "var(--hx-space-2) var(--hx-space-3)",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {originalMsg.pre_send_body?.trim() || "—"}
            </div>
            <div>
              <div className="hx-field-label">{t("实际发出")}</div>
              <div
                style={{
                  background: "var(--hx-bg-space-700)",
                  borderRadius: "var(--hx-radius-md)",
                  padding: "var(--hx-space-2) var(--hx-space-3)",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  color: "var(--hx-text-secondary)",
                }}
              >
                {(originalMsg.body ?? "").trim() || "—"}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}

function SessionsPanel({
  mode,
  platform,
  operator,
  personLabel,
}: {
  mode: ChatArchiveMode;
  platform: ExternalArchivePlatform;
  operator: ArchiveBrowseOperator;
  personLabel: string;
}) {
  const isIm = mode === "im";
  const [chatType, setChatType] = useState<"direct" | "group">("direct");
  const [active, setActive] = useState<ArchiveBrowseConversation | null>(null);

  const { data, loading, error, reload } = useAsync(
    () =>
      isIm
        ? listImArchiveBrowseConversations(chatType, operator.operator_user_id)
        : listArchiveBrowseConversations(chatType, operator.operator_user_id, platform),
    [chatType, isIm, operator.operator_user_id, platform]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActive(null);
  }, [chatType, operator.operator_user_id, platform]);

  return (
    <div className="hx-archive-browse-split">
      <aside className="hx-archive-browse-split__list">
        <div className="hx-archive-browse-split__list-head">
          <div
            className="hx-page-sub"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <span>
              {t("{label}：{name} · {sessions} 个会话 · {messages} 条消息", {
                label: personLabel,
                name: operator.operator_name?.trim() || "—",
                sessions: operator.conversation_count,
                messages: operator.message_count
              })}
            </span>
            {!isIm ? <PlatformBadge platform={platform} /> : null}
          </div>
          <Tabs
            items={[
              { key: "direct", label: t("单聊") },
              { key: "group", label: t("群聊") },
            ]}
            value={chatType}
            onChange={(key) => setChatType(key === "group" ? "group" : "direct")}
          />
        </div>
        <div className="hx-archive-browse-split__list-body">
          <AsyncView
            loading={loading}
            error={error}
            data={data}
            onRetry={reload}
            isEmpty={(d) => (d ?? []).length === 0}
            emptyTitle={chatType === "group" ? t("暂无群聊会话") : t("暂无单聊会话")}
          >
            {(rows) => (
              <div className="hx-archive-browse-sessions">
                {(rows ?? []).map((c) => (
                  <button
                    key={c.conversation_ref}
                    type="button"
                    className={[
                      "hx-archive-browse-session",
                      active?.conversation_ref === c.conversation_ref ? "is-active" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onClick={() => setActive(c)}
                  >
                    <div>
                      <div className="hx-archive-browse-session__title">{c.title}</div>
                      <div className="hx-archive-browse-session__sub">
                        {t("{name} · {type}", {
                          name: c.operator_name?.trim() || personLabel,
                          type: c.chat_type === "group" ? t("群聊") : t("单聊")
                        })}
                      </div>
                    </div>
                    <div className="hx-archive-browse-session__meta">
                      <div>{t("{count} 条", { count: c.message_count })}</div>
                      <div>{c.last_at ? formatTime(c.last_at) : "—"}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </AsyncView>
        </div>
      </aside>
      <section className="hx-archive-browse-split__chat">
        {active ? (
          <ConversationChat
            mode={mode}
            platform={platform}
            operator={operator}
            conversation={active}
            personLabel={personLabel}
          />
        ) : (
          <div className="hx-archive-browse-split__empty">{t("选择左侧会话查看聊天记录")}</div>
        )}
      </section>
    </div>
  );
}

export function ChatArchivePage({ mode = "whatsapp" }: { mode?: ChatArchiveMode }) {
  useLocale();
  const isIm = mode === "im";
  const personLabel = isIm ? t("账号") : t("客服");
  const [platform, setPlatform] = useState<ExternalArchivePlatform>("whatsapp");
  const [selected, setSelected] = useState<ArchiveBrowseOperator | null>(null);

  const { data, loading, error, reload } = useAsync(
    () => (isIm ? listImArchiveBrowseOperators() : listArchiveBrowseOperators(platform)),
    [isIm, platform]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected(null);
  }, [platform]);

  const nonImEmptyTitle =
    platform === "telegram" ? t("暂无 Telegram 归档客服") : t("暂无 WhatsApp 归档客服");
  const operatorEmptyTitle = isIm ? t("暂无 IM 归档账号") : nonImEmptyTitle;

  return (
    <div className="hx-archive-browse-page">
      <div className="hx-archive-browse-page__top">
        <div className="hx-page-title">{isIm ? t("IM 聊天归档") : t("聊天归档")}</div>
        <Alert tone="info">
          {isIm
            ? t("只读 · 左侧竖向选择账号，右侧直接展示会话列表与聊天记录。")
            : t(
                "只读 · 左侧竖向选择客服，右侧直接展示会话与气泡（客服消息在右、对方在左）；向上滚动加载更早消息。"
              )}
        </Alert>

        {!isIm ? (
          <div style={{ marginTop: "var(--hx-space-3)" }}>
            <Tabs
              items={[
                { key: "whatsapp", label: "WhatsApp" },
                { key: "telegram", label: "Telegram" },
              ]}
              value={platform}
              onChange={(key) => setPlatform(key === "telegram" ? "telegram" : "whatsapp")}
            />
          </div>
        ) : null}

        <div className="hx-page-actions" style={{ marginTop: "var(--hx-space-3)" }}>
          <Button variant="ghost" onClick={reload}>
            {t("刷新")}
          </Button>
        </div>
      </div>

      <div className="hx-archive-browse-page__body">
        <AsyncView
          loading={loading}
          error={error}
          data={data}
          onRetry={reload}
          isEmpty={(d) => (d ?? []).length === 0}
          emptyTitle={operatorEmptyTitle}
        >
          {(ops) => (
            <div className="hx-archive-browse-workspace">
              <div
                className="hx-archive-browse-ops"
                aria-label={isIm ? t("账号列表") : t("客服列表")}
              >
                <div className="hx-archive-browse-ops__scroll">
                  {(ops ?? []).map((op) => {
                    const active = selected?.operator_user_id === op.operator_user_id;
                    return (
                      <button
                        key={`${platform}:${op.operator_user_id}`}
                        type="button"
                        className={["hx-archive-browse-card", active ? "is-active" : ""]
                          .filter(Boolean)
                          .join(" ")}
                        onClick={() => setSelected(op)}
                      >
                        <div className="hx-archive-browse-card__head">
                          <div className="hx-archive-browse-card__name">
                            {op.operator_name?.trim() || t("未命名")}
                          </div>
                          {!isIm ? <PlatformBadge platform={op.platform ?? platform} /> : null}
                        </div>
                        <div className="hx-archive-browse-card__meta">
                          <span>{t("{count} 个会话", { count: op.conversation_count })}</span>
                          <span>{t("{count} 条消息", { count: op.message_count })}</span>
                          <span>
                            {t("最近：{time}", {
                              time: op.last_captured_at ? formatTime(op.last_captured_at) : "—"
                            })}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="hx-archive-browse-main">
                {selected ? (
                  <SessionsPanel
                    key={`${platform}:${selected.operator_user_id}`}
                    mode={mode}
                    platform={platform}
                    operator={selected}
                    personLabel={personLabel}
                  />
                ) : (
                  <div className="hx-archive-browse-main__empty">
                    {t("请选择左侧{label}，右侧将显示会话列表与聊天记录", { label: personLabel })}
                  </div>
                )}
              </div>
            </div>
          )}
        </AsyncView>
      </div>
    </div>
  );
}
