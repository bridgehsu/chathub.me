/*
 * #2 聊天归档管理页。接入 GET /archive/messages（明文）。
 * 支持：HTTP(S) 媒体链接预览/下载；兼容历史 base64。
 */
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Table, Select, Input, Badge, Alert, Button, Modal } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { listArchivedMessages, listImArchivedMessages, type ArchiveFilters } from "../api/archiveApi";
import type { ArchivedMessageRow, MsgType } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { can } from "../auth/rbac";
import { useArchiveFilterOptions } from "../hooks/useArchiveFilterOptions";
import { useImArchiveFilterOptions } from "../hooks/useImArchiveFilterOptions";
import { decodeTextBytes } from "../textEncoding";
import {
  EditHistoryToggle,
  hasEditHistory,
  MessageEditHistoryLoader
} from "../components/MessageEditHistory";
import { ChatArchiveExportDialog } from "./ChatArchiveExportDialog";

export type ChatArchiveMode = "whatsapp" | "im";

const CHAT_TYPE_OPTS = [
  { value: "", label: "全部类型" },
  { value: "direct", label: "单聊" },
  { value: "group", label: "群聊" }
];

const DIR_OPTS = [
  { value: "", label: "全部方向" },
  { value: "in", label: "收到" },
  { value: "out", label: "发送" }
];

const PAGE_SIZE = 20;

type BodyMedia =
  | { kind: "text"; text: string }
  | { kind: "image" | "audio" | "video" | "file"; src: string; mime: string; label: string; caption?: string };

function looksLikeWaId(value: string | null | undefined): boolean {
  if (!value) return false;
  const t = value.trim();
  return /@(c\.us|g\.us|lid|s\.whatsapp\.net)$/i.test(t) || /^\d{6,}$/.test(t);
}

/** 单聊：发送→客服名，收到→对方名；群聊：一律该条消息发送者名称 */
function rowSenderName(row: ArchivedMessageRow): string {
  if (row.chat_type === "group") {
    if (row.direction === "out") {
      const self = row.self_name?.trim();
      if (self && !looksLikeWaId(self)) return self;
      const op = row.operator_name?.trim();
      if (op) return op;
      return "—";
    }
    const peer = row.peer_name?.trim();
    if (!peer || looksLikeWaId(peer)) return "—";
    if (row.group_name?.trim() && peer === row.group_name.trim()) return "—";
    return peer;
  }
  if (row.direction === "out") {
    const op = row.operator_name?.trim();
    if (op) return op;
    const self = row.self_name?.trim();
    if (self && !looksLikeWaId(self)) return self;
    return "—";
  }
  const peer = row.peer_name?.trim();
  if (!peer || looksLikeWaId(peer)) return "—";
  return peer;
}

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
  if (b64.startsWith("T2dnUw") || b64.startsWith("GkXf")) return typeHint === "video" ? "video/webm" : "audio/ogg";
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
  if (kind === "image") return "图片";
  if (kind === "audio") return "语音/音频";
  if (kind === "video") return "视频";
  return "文件";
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
  // 消息类型优先：文件消息即使扩展名像图片也按文件处理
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
    const url = atStart[1]!;
    const caption = text.slice(url.length).trim() || undefined;
    return { url, caption };
  }
  // 正文中任意位置的链接（兼容历史格式）
  const anywhere = /(https?:\/\/[^\s<>"']+)/i.exec(text);
  if (!anywhere) return null;
  const url = anywhere[1]!;
  const caption = text.replace(url, "").trim() || undefined;
  return { url, caption };
}

function filenameFromUrl(url: string): string {
  try {
    const path = new URL(url).pathname;
    const name = decodeURIComponent(path.split("/").pop() || "");
    return name || "附件";
  } catch {
    const seg = url.split("?")[0]?.split("/").pop() || "";
    try {
      return decodeURIComponent(seg) || "附件";
    } catch {
      return seg || "附件";
    }
  }
}

function parseMessageBody(body: string | null | undefined, type?: MsgType): BodyMedia {
  const text = (body ?? "").trim();
  if (!text) {
    // 无正文时按消息类型给可读占位（仍无法预览）
    if (type === "image" || type === "sticker") return { kind: "text", text: "[图片未归档]" };
    if (type === "video") return { kind: "text", text: "[视频未归档]" };
    if (type === "voice") return { kind: "text", text: "[语音未归档]" };
    if (type === "file") return { kind: "text", text: "[文件未归档]" };
    return { kind: "text", text: "—" };
  }

  // 桌面端媒体提取失败时的占位，不误当作可点链接
  if (/^\[(image|video|file|voice|sticker)\]$/i.test(text)) {
    if (type === "image" || type === "sticker" || /^\[image\]$/i.test(text)) {
      return { kind: "text", text: "[图片未归档]" };
    }
    if (type === "video" || /^\[video\]$/i.test(text)) return { kind: "text", text: "[视频未归档]" };
    if (type === "voice" || /^\[voice\]$/i.test(text)) return { kind: "text", text: "[语音未归档]" };
    if (type === "file" || /^\[file\]$/i.test(text)) return { kind: "text", text: "[文件未归档]" };
    return { kind: "text", text };
  }

  const extracted = extractHttpUrl(text);
  if (extracted) {
    const { url, caption } = extracted;
    const mime = mimeFromUrl(url, type);
    const kind = forcedMediaKind(type, mediaKindFromMime(mime));
    return { kind, src: url, mime, label: mediaLabel(kind), caption };
  }

  const dataUrl = /^data:([\w.+/-]+);base64,([\s\S]+)$/i.exec(text);
  if (dataUrl) {
    const mime = dataUrl[1].toLowerCase();
    const kind = forcedMediaKind(type, mediaKindFromMime(mime));
    return { kind, src: `data:${mime};base64,${dataUrl[2].replace(/\s/g, "")}`, mime, label: mediaLabel(kind) };
  }

  // 文件占位正文（无 URL / 非 base64）保留可读提示
  if (type === "file" && !looksLikeBase64(text.replace(/\s/g, ""))) {
    return { kind: "text", text: text.startsWith("[") ? text : `[文件] ${text}` };
  }

  const compact = text.replace(/\s/g, "");
  if (!looksLikeBase64(compact)) return { kind: "text", text };

  const mime = sniffMime(compact, type);
  const kind = forcedMediaKind(type, mediaKindFromMime(mime));
  return { kind, src: `data:${mime};base64,${compact}`, mime, label: mediaLabel(kind) };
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
    ...extra
  };
}

/** 外发且发送前原文与最终正文不同 → 视为发生过替换，可查看原内容 */
function hasReplacedPreSend(row: ArchivedMessageRow): boolean {
  if (row.direction !== "out") return false;
  const pre = row.pre_send_body?.trim() || "";
  const body = (row.body ?? row.preview ?? "").trim();
  if (!pre || !body) return false;
  return pre !== body;
}

function BodyCell({
  row,
  mode,
  onOpen,
  onViewOriginal
}: {
  row: ArchivedMessageRow;
  mode: ChatArchiveMode;
  onOpen: (row: ArchivedMessageRow, media: BodyMedia) => void;
  onViewOriginal?: (row: ArchivedMessageRow) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const raw = row.body ?? row.preview ?? "";
  const media = parseMessageBody(raw, row.type);
  const history = hasEditHistory(row);
  const showOriginal = mode !== "im" && hasReplacedPreSend(row);

  return (
    <div style={{ maxWidth: 420 }}>
      <span className="hx-page-sub" style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {row.deleted ? <Badge tone="danger">已删除</Badge> : null}
        {row.edited || (row.edit_count ?? 0) > 0 ? (
          <Badge tone="neutral">已编辑×{row.edit_count ?? 1}</Badge>
        ) : null}
        {row.deleted ? (
          <span style={{ color: "#999" }}>[已删除]</span>
        ) : media.kind === "text" ? (
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 280 }} title={media.text}>
            {media.text}
          </span>
        ) : (
          <>
            {media.kind === "image" ? (
              <img
                src={media.src}
                alt={media.label}
                style={{ width: 48, height: 48, objectFit: "cover", borderRadius: 4, cursor: "pointer", flexShrink: 0 }}
                onClick={() => onOpen(row, media)}
              />
            ) : null}
            {media.kind === "video" ? (
              <video
                src={media.src}
                muted
                playsInline
                preload="metadata"
                style={{ width: 72, height: 48, objectFit: "cover", borderRadius: 4, cursor: "pointer", flexShrink: 0, background: "#111" }}
                onClick={() => onOpen(row, media)}
              />
            ) : null}
            {media.kind === "file" || media.kind === "audio" ? (
              <Badge tone="info">
                {media.label}
                {media.kind === "file" ? ` · ${filenameFromUrl(media.src)}` : ""}
              </Badge>
            ) : null}
            <button type="button" className="hx-page-sub" style={linkStyle()} onClick={() => onOpen(row, media)}>
              {media.kind === "file" ? "预览" : "查看详情"}
            </button>
            <a
              href={media.src}
              target="_blank"
              rel="noreferrer"
              download={media.kind === "file" ? filenameFromUrl(media.src) : undefined}
              className="hx-page-sub"
              style={linkStyle()}
              onClick={(e) => e.stopPropagation()}
            >
              下载
            </a>
          </>
        )}
        {showOriginal ? (
          <button type="button" className="hx-page-sub" style={linkStyle()} onClick={() => onViewOriginal?.(row)}>
            查看原内容
          </button>
        ) : null}
        {history ? <EditHistoryToggle expanded={expanded} onToggle={() => setExpanded((v) => !v)} /> : null}
      </span>
      <MessageEditHistoryLoader messageId={row.id} mode={mode} expanded={expanded} />
    </div>
  );
}

/** txt 预览：拉字节后按 UTF-8/GB18030 解码，避免 iframe 强行 UTF-8 导致 GBK 聊天记录乱码。 */
function TxtFilePreview({ src }: { src: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setText(null);
    setError(null);
    void fetch(src)
      .then(async (res) => {
        if (!res.ok) throw new Error(`http_${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (cancelled) return;
        setText(decodeTextBytes(bytes));
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "load_failed");
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

  if (error) {
    return <div className="hx-page-sub">文本预览失败（{error}），请下载原文件查看。</div>;
  }
  if (text == null) {
    return <div className="hx-page-sub">加载文本中…</div>;
  }
  return (
    <pre
      style={{
        margin: 0,
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        fontSize: 13,
        maxHeight: "40vh",
        overflow: "auto",
        padding: 12,
        border: "1px solid var(--hx-border-subtle, #333)",
        borderRadius: 6,
        background: "var(--hx-surface-2, #111)"
      }}
    >
      {text}
    </pre>
  );
}

function MediaDetail({ media }: { media: BodyMedia }) {
  if (media.kind === "text") {
    return <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 13 }}>{media.text}</pre>;
  }
  const fileName = filenameFromUrl(media.src);
  const isPdf = media.mime.includes("pdf") || /\.pdf(\?|$)/i.test(media.src);
  const isText = media.mime.startsWith("text/") || /\.txt(\?|$)/i.test(media.src);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {media.caption ? <div className="hx-page-sub">说明：{media.caption}</div> : null}
      {media.kind === "image" ? (
        <img
          src={media.src}
          alt={media.label}
          style={{ display: "block", maxWidth: "100%", maxHeight: "70vh", margin: "0 auto", borderRadius: 6 }}
        />
      ) : null}
      {media.kind === "audio" ? <audio src={media.src} controls style={{ width: "100%" }} /> : null}
      {media.kind === "video" ? (
        <video
          src={media.src}
          controls
          playsInline
          preload="metadata"
          style={{ display: "block", width: "100%", maxHeight: "70vh", margin: "0 auto", borderRadius: 6, background: "#000" }}
        />
      ) : null}
      {media.kind === "file" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="hx-page-sub">
            文件：{fileName}
            {media.mime ? `（${media.mime}）` : ""}
          </div>
          {isPdf ? (
            <iframe title={fileName} src={media.src} style={{ width: "100%", height: "60vh", border: "1px solid var(--hx-border-subtle, #333)", borderRadius: 6 }} />
          ) : null}
          {isText ? <TxtFilePreview src={media.src} /> : null}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <a href={media.src} target="_blank" rel="noreferrer" download={fileName} className="hx-btn hx-btn--secondary">
          下载原文件
        </a>
        <a href={media.src} target="_blank" rel="noreferrer" className="hx-btn hx-btn--ghost">
          新窗口打开
        </a>
      </div>
      <div className="hx-page-sub" style={{ wordBreak: "break-all" }}>
        {media.src}
      </div>
    </div>
  );
}

export function ChatArchivePage({ mode = "whatsapp" }: { mode?: ChatArchiveMode }) {
  const isIm = mode === "im";
  const { user, matrix } = useAuth();
  const canExport = can(matrix, user?.role ?? null, "ARCHIVE_EXPORT");
  const waFilters = useArchiveFilterOptions();
  const imFilters = useImArchiveFilterOptions();
  const accountOptions = isIm ? imFilters.accountOptions : waFilters.operatorOptions;
  const envOptions = waFilters.envOptions;
  const [filters, setFilters] = useState<ArchiveFilters>({});
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<{ row: ArchivedMessageRow; media: BodyMedia } | null>(null);
  const [originalRow, setOriginalRow] = useState<ArchivedMessageRow | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  const query = useMemo<ArchiveFilters>(() => {
    const base = { ...filters, page, page_size: PAGE_SIZE };
    if (isIm) delete base.env_id;
    return base;
  }, [filters, page, isIm]);
  const { data, loading, error, reload } = useAsync(
    () => (isIm ? listImArchivedMessages(query) : listArchivedMessages(query)),
    [query, isIm]
  );

  function setFilter(patch: Partial<ArchiveFilters>) {
    setPage(1);
    setFilters((f) => ({ ...f, ...patch }));
  }

  const accountLabel = isIm ? "账号" : "客服";

  const cols = useMemo<TableColumn<ArchivedMessageRow>[]>(
    () => {
      const base: TableColumn<ArchivedMessageRow>[] = [
        { key: "sent_at", header: "消息时间", render: (r) => (r.sent_at ? new Date(r.sent_at).toLocaleString() : "—") },
        { key: "operator_name", header: accountLabel, render: (r) => r.operator_name?.trim() || "—" }
      ];
      if (!isIm) {
        base.push({ key: "env_id", header: "环境", render: (r) => r.env_id ?? "—" });
      }
      base.push(
        {
          key: "chat_type",
          header: "类型",
          render: (r) => (r.chat_type === "group" ? <Badge tone="info">群聊</Badge> : <Badge tone="neutral">单聊</Badge>)
        },
        { key: "group_name", header: "群名称", render: (r) => (r.chat_type === "group" ? r.group_name?.trim() || "—" : "-") },
        { key: "direction", header: "方向", render: (r) => (r.direction === "in" ? "收到" : "发送") },
        { key: "sender_name", header: "发送者名称", render: (r) => rowSenderName(r) },
        {
          key: "body",
          header: "消息内容",
          render: (r) => (
            <BodyCell
              row={r}
              mode={mode}
              onOpen={(row, media) => setDetail({ row, media })}
              onViewOriginal={(row) => setOriginalRow(row)}
            />
          )
        }
      );
      return base;
    },
    [isIm, accountLabel, mode]
  );

  const total = data?.pagination?.filtered_total ?? 0;
  const hasNext = page * PAGE_SIZE < total;

  return (
    <div>
      <div className="hx-page-title">{isIm ? "IM 聊天归档" : "聊天归档"}</div>
      <Alert tone="info">
        {isIm
          ? "只读 · 内部 IM 消息归档；编辑/删除为同一条，可展开查看编辑详情；媒体链接可预览/下载。"
          : "只读 · 消息内容为实际发出内容；若发送前被敏感词/关键词替换，可点「查看原内容」；编辑/删除为同一条，可展开查看编辑详情。"}
      </Alert>

      <div className="hx-page-actions" style={{ flexWrap: "wrap", gap: "var(--hx-space-2)", marginTop: "var(--hx-space-3)" }}>
        <Select
          options={CHAT_TYPE_OPTS}
          value={filters.chat_type ?? ""}
          onChange={(e) => setFilter({ chat_type: (e.target.value as ArchiveFilters["chat_type"]) || undefined })}
        />
        <Select
          options={DIR_OPTS}
          value={filters.direction ?? ""}
          onChange={(e) => setFilter({ direction: (e.target.value as ArchiveFilters["direction"]) || undefined })}
        />
        <Select
          options={accountOptions}
          value={filters.operator_user_id ?? ""}
          onChange={(e) => setFilter({ operator_user_id: e.target.value || undefined })}
        />
        {!isIm ? (
          <Select
            options={envOptions}
            value={filters.env_id ?? ""}
            onChange={(e) => setFilter({ env_id: e.target.value || undefined })}
          />
        ) : null}
        <Input type="date" value={filters.date_from ?? ""} onChange={(e) => setFilter({ date_from: e.target.value || undefined })} />
        <Input type="date" value={filters.date_to ?? ""} onChange={(e) => setFilter({ date_to: e.target.value || undefined })} />
        <Button variant="ghost" onClick={reload}>
          刷新
        </Button>
        {canExport ? (
          <Button variant="primary" onClick={() => setExportOpen(true)}>
            导出
          </Button>
        ) : null}
      </div>

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView
          loading={loading}
          error={error}
          data={data}
          onRetry={reload}
          isEmpty={(d) => (d.data ?? []).length === 0}
          emptyTitle="暂无归档记录"
        >
          {(d) => (
            <>
              <Table columns={cols} rows={d.data ?? []} rowKey={(r) => r.id} />
              <div className="hx-row" style={{ gap: "var(--hx-space-2)", marginTop: "var(--hx-space-3)", alignItems: "center" }}>
                <Button variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  上一页
                </Button>
                <span className="hx-page-sub">
                  第 {page} 页 · 共 {total} 条
                </span>
                <Button variant="ghost" disabled={!hasNext} onClick={() => setPage((p) => p + 1)}>
                  下一页
                </Button>
              </div>
            </>
          )}
        </AsyncView>
      </div>

      <ChatArchiveExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        mode={isIm ? "im" : "whatsapp"}
      />

      <Modal
        open={!!detail}
        title={detail && detail.media.kind !== "text" ? `消息详情 · ${detail.media.label}` : "消息详情"}
        onClose={() => setDetail(null)}
        footer={
          <Button variant="ghost" onClick={() => setDetail(null)}>
            关闭
          </Button>
        }
      >
        {detail ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="hx-page-sub" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px" }}>
              <span>{accountLabel}</span>
              <span>{detail.row.operator_name?.trim() || "—"}</span>
              {!isIm ? (
                <>
                  <span>环境</span>
                  <span>{detail.row.env_id ?? "—"}</span>
                </>
              ) : null}
              <span>消息类型</span>
              <span>{detail.row.type}</span>
              <span>方向</span>
              <span>{detail.row.direction === "in" ? "收到" : "发送"}</span>
              <span>发送者名称</span>
              <span>{rowSenderName(detail.row)}</span>
              {detail.row.chat_type === "group" ? (
                <>
                  <span>群名称</span>
                  <span>{detail.row.group_name?.trim() || "—"}</span>
                </>
              ) : null}
              <span>消息时间</span>
              <span>{detail.row.sent_at ? new Date(detail.row.sent_at).toLocaleString() : "—"}</span>
            </div>
            <MediaDetail media={detail.media} />
            {!isIm && hasReplacedPreSend(detail.row) ? (
              <div>
                <button type="button" className="hx-page-sub" style={linkStyle()} onClick={() => setOriginalRow(detail.row)}>
                  查看原内容
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={!!originalRow}
        title="发送前原内容"
        onClose={() => setOriginalRow(null)}
        footer={
          <Button variant="ghost" onClick={() => setOriginalRow(null)}>
            关闭
          </Button>
        }
      >
        {originalRow ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="hx-page-sub">以下为敏感词/关键词替换前的内容；列表「消息内容」为实际发出内容。</div>
            <div
              style={{
                background: "var(--hx-bg-space-700)",
                borderRadius: "var(--hx-radius-md)",
                padding: "var(--hx-space-2) var(--hx-space-3)",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word"
              }}
            >
              {originalRow.pre_send_body?.trim() || "—"}
            </div>
            <div>
              <div className="hx-field-label">实际发出</div>
              <div
                style={{
                  background: "var(--hx-bg-space-700)",
                  borderRadius: "var(--hx-radius-md)",
                  padding: "var(--hx-space-2) var(--hx-space-3)",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  color: "var(--hx-text-secondary)"
                }}
              >
                {(originalRow.body ?? originalRow.preview ?? "").trim() || "—"}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
