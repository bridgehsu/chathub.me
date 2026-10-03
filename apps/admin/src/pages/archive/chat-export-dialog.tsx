/*
 * 聊天归档导出向导：类型 → 客服/账号 → 会话 → 导出方式 → 微信式预览/打印/下载 HTML。
 * mode=whatsapp | im：接口与文案分离；翻译导出：source_lang=auto，仅导出译文版。
 */
import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Select } from "@hx/ui";
import {
  exportArchiveConversation,
  exportImArchiveConversation,
  listArchiveExportConversations,
  listArchiveExportOperators,
  listImArchiveExportConversations,
  listImArchiveExportOperators,
} from "../../api/archiveApi";
import { ARCHIVE_EXPORT_TARGET_LANGS, translateReceived } from "../../api/translateApi";
import type {
  ArchiveExportConversation,
  ArchiveExportMessage,
  ArchiveExportOperator,
  ArchiveExportPayload,
  MsgType,
} from "../../api/types";
import {
  EditHistoryToggle,
  hasEditHistory,
  MessageEditHistoryTimeline,
} from "../../components/MessageEditHistory";
import "./chat-export-dialog.css";
import { t, useLocale } from "../../i18n";

export type ArchiveExportMode = "whatsapp" | "im";

type ChatTypePick = "direct" | "group";
type Step = "type" | "operator" | "conversation" | "options" | "preview";
type ExportMode = "original" | "translated";

const TARGET_LANG_OPTS = ARCHIVE_EXPORT_TARGET_LANGS.map((o) => ({
  value: o.value,
  label: o.label,
}));

const AVATAR_COLORS = [
  "#07c160",
  "#10aeff",
  "#fa9d3b",
  "#f85959",
  "#576b95",
  "#91d300",
  "#c396ed",
  "#00ced1",
];

function avatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length] as string;
}

function avatarLetter(name: string): string {
  const t = name.trim();
  if (!t || t === "—") return "?";
  return t.slice(0, 1).toUpperCase();
}

function fmtWxTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}年${m}月${day}日 ${hh}:${mm}`;
}

function looksLikeUrl(text: string): string | null {
  const atStart = /^(https?:\/\/\S+)/i.exec(text.trim());
  if (atStart) return atStart[1] as string;
  const anywhere = /(https?:\/\/[^\s<>"']+)/i.exec(text);
  return anywhere ? (anywhere[1] as string) : null;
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

type MediaKind = "image" | "video" | "audio" | "pdf" | "text" | "file";

function detectMediaKind(url: string, type: MsgType): MediaKind {
  const path = url.split("?")[0]?.toLowerCase() || "";
  if (type === "image" || type === "sticker" || /\.(png|jpe?g|gif|webp)$/i.test(path))
    return "image";
  if (type === "video" || /\.(mp4|webm|mov|m4v)$/i.test(path)) return "video";
  if (type === "voice" || /\.(ogg|opus|mp3|wav|m4a)$/i.test(path)) return "audio";
  if (/\.pdf$/i.test(path)) return "pdf";
  if (/\.(txt|md|csv|log|json)$/i.test(path)) return "text";
  if (type === "file") return "file";
  return "file";
}

function mediaHint(type: MsgType, body: string): string {
  if (type === "image" || type === "sticker") return "[图片]";
  if (type === "video") return "[视频]";
  if (type === "voice") return "[语音]";
  if (type === "file") return "[文件]";
  if (type === "emoji") return body || "[表情]";
  if (type === "system") return body || "[系统消息]";
  return body || "—";
}

function targetLangLabel(code: string): string {
  return ARCHIVE_EXPORT_TARGET_LANGS.find((o) => o.value === code)?.label || code;
}

/** 拆出可翻译正文：纯媒体 URL 不翻；URL+说明只翻说明。 */
function extractTranslatableText(msg: ArchiveExportMessage): {
  kind: "skip" | "full" | "caption";
  text: string;
  url?: string;
} {
  if (msg.deleted) return { kind: "skip", text: "" };
  const raw = (msg.body || "").trim();
  if (!raw) return { kind: "skip", text: "" };
  if (
    msg.type === "image" ||
    msg.type === "sticker" ||
    msg.type === "video" ||
    msg.type === "voice" ||
    msg.type === "file"
  ) {
    const url = looksLikeUrl(raw);
    if (url) {
      const caption = raw.replace(url, "").trim();
      if (!caption) return { kind: "skip", text: "" };
      return {
        kind: "caption",
        text: caption,
        url,
      };
    }
  }
  const url = looksLikeUrl(raw);
  if (url) {
    const caption = raw.replace(url, "").trim();
    if (!caption) return { kind: "skip", text: "" };
    return {
      kind: "caption",
      text: caption,
      url,
    };
  }
  // 占位符/无意义短标记不翻
  if (/^\[.+\]$/.test(raw)) return { kind: "skip", text: "" };
  return { kind: "full", text: raw };
}

async function translateExportPayload(
  payload: ArchiveExportPayload,
  targetLang: string,
  onProgress?: (done: number, total: number) => void
): Promise<{ payload: ArchiveExportPayload; failed: number }> {
  const jobs = payload.messages.map((msg, index) => ({
    index,
    msg,
    part: extractTranslatableText(msg),
  }));
  const toTranslate = jobs.filter((j) => j.part.kind !== "skip");
  let done = 0;
  let failed = 0;
  const translatedBodies = new Map<number, string>();

  const concurrency = 3;
  let cursor = 0;
  async function worker() {
    while (cursor < toTranslate.length) {
      const i = cursor++;
      const job = toTranslate[i] as (typeof toTranslate)[number];
      try {
        const res = await translateReceived({
          redacted_text: job.part.text,
          target_lang: targetLang,
          source_lang: "auto",
          direction: "inbound",
          platform: "whatsapp",
          fallback_provider: "none",
          retry_count_limit: 1,
        });
        const translated = (res.translated_text || "").trim() || job.part.text;
        if (job.part.kind === "caption" && job.part.url) {
          translatedBodies.set(job.index, `${job.part.url}\n${translated}`);
        } else {
          translatedBodies.set(job.index, translated);
        }
      } catch {
        failed++;
        // 失败保留原文，避免整段丢失
        if (job.part.kind === "caption" && job.part.url) {
          translatedBodies.set(job.index, `${job.part.url}\n${job.part.text}`);
        } else {
          translatedBodies.set(job.index, job.part.text);
        }
      }
      done++;
      onProgress?.(done, toTranslate.length);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(toTranslate.length, 1)) }, () => worker())
  );

  // 修订时间线内正文一并翻译（展开编辑详情时也是译文）
  const revJobs: Array<{ msgIndex: number; revIndex: number; text: string }> = [];
  payload.messages.forEach((msg, msgIndex) => {
    (msg.revisions ?? []).forEach((rev, revIndex) => {
      const t = (rev.content || "").trim();
      if (!t || rev.op === "delete") return;
      if (/^https?:\/\//i.test(t) && !t.includes("\n") && !t.includes(" ")) return;
      revJobs.push({
        msgIndex,
        revIndex,
        text: t,
      });
    });
  });
  const translatedRevs = new Map<string, string>();
  let revCursor = 0;
  async function revWorker() {
    while (revCursor < revJobs.length) {
      const i = revCursor++;
      const job = revJobs[i] as (typeof revJobs)[number];
      try {
        const res = await translateReceived({
          redacted_text: job.text,
          target_lang: targetLang,
          source_lang: "auto",
          direction: "inbound",
          platform: "whatsapp",
          fallback_provider: "none",
          retry_count_limit: 1,
        });
        translatedRevs.set(
          `${job.msgIndex}:${job.revIndex}`,
          (res.translated_text || "").trim() || job.text
        );
      } catch {
        failed++;
        translatedRevs.set(`${job.msgIndex}:${job.revIndex}`, job.text);
      }
      done++;
      onProgress?.(done, toTranslate.length + revJobs.length);
    }
  }
  if (revJobs.length > 0) {
    onProgress?.(done, toTranslate.length + revJobs.length);
    await Promise.all(
      Array.from({ length: Math.min(concurrency, revJobs.length) }, () => revWorker())
    );
  }

  const messages = payload.messages.map((msg, index) => {
    const next = translatedBodies.get(index);
    const revisions = (msg.revisions ?? []).map((rev, revIndex) => {
      const key = `${index}:${revIndex}`;
      const content = translatedRevs.has(key) ? (translatedRevs.get(key) as string) : rev.content;
      return { ...rev, content };
    });
    return {
      ...msg,
      body: next ?? msg.body,
      revisions: revisions.length > 0 ? revisions : msg.revisions,
    };
  });
  const title = `${payload.title}（译文·${targetLangLabel(targetLang)}）`;
  return {
    payload: {
      ...payload,
      title,
      messages,
    },
    failed,
  };
}

function FileCard({
  url,
  kind,
  caption,
  onPreview,
}: {
  url: string;
  kind: MediaKind;
  caption?: string;
  onPreview: (url: string, kind: MediaKind, name: string) => void;
}) {
  const name = filenameFromUrl(url);
  const kindLabelMap: Record<string, string> = {
    file: "文件",
    pdf: "PDF",
    text: "文本",
    audio: "音频",
  };
  const kindLabel = kindLabelMap[kind] ?? "附件";
  return (
    <div className="hx-wx-file">
      <div className="hx-wx-file__name">
        {kindLabel}：{name}
      </div>
      <div className="hx-wx-file__actions">
        <button type="button" onClick={() => onPreview(url, kind, name)}>
          预览
        </button>
        <a href={url} target="_blank" rel="noreferrer">
          打开
        </a>
        <a href={url} target="_blank" rel="noreferrer" download={name}>
          下载
        </a>
      </div>
      {kind === "pdf" || kind === "text" || kind === "file" ? (
        <iframe className="hx-wx-file__frame" title={name} src={url} />
      ) : null}
      {kind === "image" ? <img src={url} alt={name} /> : null}
      {kind === "video" ? <video src={url} controls playsInline preload="metadata" /> : null}
      {kind === "audio" ? <audio src={url} controls style={{ width: "100%" }} /> : null}
      {caption ? <div style={{ marginTop: 6, fontSize: 13 }}>{caption}</div> : null}
    </div>
  );
}

function FilePreviewModal({
  open,
  url,
  kind,
  name,
  onClose,
}: {
  open: boolean;
  url: string;
  kind: MediaKind;
  name: string;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="hx-wx-file-modal" onClick={onClose}>
      <div className="hx-wx-file-modal__panel" onClick={(e) => e.stopPropagation()}>
        <div className="hx-wx-file-modal__header">
          <span>{name}</span>
          <div
            style={{
              display: "flex",
              gap: 8,
              alignItems: "center",
            }}
          >
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              download={name}
              style={{ fontSize: 13, color: "#576b95" }}
            >
              下载
            </a>
            <button type="button" className="hx-iconbtn" aria-label="关闭" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>
        <div className="hx-wx-file-modal__body">
          {kind === "image" ? <img src={url} alt={name} /> : null}
          {kind === "video" ? (
            <video src={url} controls playsInline preload="metadata" style={{ width: "100%" }} />
          ) : null}
          {kind === "audio" ? <audio src={url} controls style={{ width: "100%" }} /> : null}
          {kind === "pdf" || kind === "text" || kind === "file" ? (
            <iframe title={name} src={url} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function renderBody(
  msg: ArchiveExportMessage,
  onPreview: (url: string, kind: MediaKind, name: string) => void
) {
  if (msg.deleted) return <span style={{ color: "#999" }}>[已删除]</span>;
  const raw = (msg.body || "").trim();
  const url = looksLikeUrl(raw);
  if (url) {
    const caption = raw.replace(url, "").trim() || undefined;
    const kind = detectMediaKind(url, msg.type);
    if (
      kind === "image" &&
      (msg.type === "image" || msg.type === "sticker" || /\.(png|jpe?g|gif|webp)(\?|$)/i.test(url))
    ) {
      return (
        <div>
          <img
            src={url}
            alt="图片"
            style={{ cursor: "pointer" }}
            onClick={() => onPreview(url, "image", filenameFromUrl(url))}
          />
          {caption ? <div style={{ marginTop: 4 }}>{caption}</div> : null}
        </div>
      );
    }
    if (kind === "video") {
      return (
        <div>
          <video src={url} controls playsInline preload="metadata" />
          {caption ? <div style={{ marginTop: 4 }}>{caption}</div> : null}
        </div>
      );
    }
    // 文件 / PDF / 文本 / 音频 / 无扩展名的归档附件
    return <FileCard url={url} kind={kind} caption={caption} onPreview={onPreview} />;
  }
  if (
    raw.length > 80 &&
    /^[A-Za-z0-9+/=\s]+$/.test(raw) &&
    (msg.type === "image" || msg.type === "sticker" || msg.type === "video")
  ) {
    return <span>{mediaHint(msg.type, "")}</span>;
  }
  return <span>{mediaHint(msg.type, raw)}</span>;
}

function ExportMsgBody({
  msg,
  onPreview,
}: {
  msg: ArchiveExportMessage;
  onPreview: (url: string, kind: MediaKind, name: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const history = hasEditHistory(msg);
  return (
    <div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 8,
          alignItems: "center",
        }}
      >
        {msg.edited ? <span className="hx-page-sub">已编辑</span> : null}
        {msg.deleted ? <span className="hx-page-sub">已删除</span> : null}
        {history ? (
          <EditHistoryToggle expanded={expanded} onToggle={() => setExpanded((v) => !v)} />
        ) : null}
      </div>
      <div className="hx-wx-msg__body">{renderBody(msg, onPreview)}</div>
      {expanded && msg.revisions && msg.revisions.length > 0 ? (
        <MessageEditHistoryTimeline revisions={msg.revisions} />
      ) : null}
      {expanded && history && (!msg.revisions || msg.revisions.length === 0) ? (
        <div className="hx-page-sub" style={{ marginTop: 6 }}>
          暂无修订记录
        </div>
      ) : null}
    </div>
  );
}

function WxHistoryView({ payload }: { payload: ArchiveExportPayload }) {
  const [preview, setPreview] = useState<{ url: string; kind: MediaKind; name: string } | null>(
    null
  );
  return (
    <>
      <div className="hx-wx-history hx-wx-print-root">
        <div className="hx-wx-history__title">{payload.title}</div>
        <div className="hx-wx-history__list">
          {payload.messages.map((msg, idx) => {
            const prev = idx > 0 ? payload.messages[idx - 1] : null;
            const showAvatar = !prev || prev.sender_name !== msg.sender_name;
            const name = msg.sender_name || "—";
            return (
              <div className="hx-wx-msg" key={msg.id}>
                <div
                  className={`hx-wx-msg__avatar${showAvatar ? "" : " is-spacer"}`}
                  style={{ background: avatarColor(name) }}
                  aria-hidden={!showAvatar}
                >
                  {avatarLetter(name)}
                </div>
                <div>
                  <div className="hx-wx-msg__meta">
                    <span className="hx-wx-msg__name">{name}</span>
                    <span className="hx-wx-msg__time">
                      {fmtWxTime(msg.sent_at || msg.captured_at)}
                    </span>
                  </div>
                  <ExportMsgBody
                    msg={msg}
                    onPreview={(url, kind, fileName) =>
                      setPreview({
                        url,
                        kind,
                        name: fileName,
                      })
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
        <div className="hx-wx-history__end">·</div>
      </div>
      <FilePreviewModal
        open={!!preview}
        url={preview?.url || ""}
        kind={preview?.kind || "file"}
        name={preview?.name || "附件"}
        onClose={() => setPreview(null)}
      />
    </>
  );
}

function buildExportHtml(payload: ArchiveExportPayload): string {
  const escape = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const rows = payload.messages
    .map((msg, idx) => {
      const prev = idx > 0 ? payload.messages[idx - 1] : null;
      const showAvatar = !prev || prev.sender_name !== msg.sender_name;
      const name = msg.sender_name || "—";
      const color = avatarColor(name);
      const letter = escape(avatarLetter(name));
      const time = escape(fmtWxTime(msg.sent_at || msg.captured_at));
      let bodyHtml: string;
      if (msg.deleted) bodyHtml = '<span style="color:#999">[已删除]</span>';
      else {
        const raw = (msg.body || "").trim();
        const url = looksLikeUrl(raw);
        if (url) {
          const kind = detectMediaKind(url, msg.type);
          const fileName = escape(filenameFromUrl(url));
          const caption = escape(raw.replace(url, "").trim());
          if (kind === "image") {
            bodyHtml = `<img src="${escape(url)}" style="max-width:220px;max-height:180px;border-radius:4px" alt="" />`;
          } else if (kind === "video") {
            bodyHtml = `<video src="${escape(url)}" controls style="max-width:220px"></video>`;
          } else if (kind === "audio") {
            bodyHtml = `<audio src="${escape(url)}" controls style="width:100%"></audio>`;
          } else if (kind === "pdf" || kind === "text") {
            bodyHtml = `<div style="border:1px solid #e5e5e5;border-radius:8px;padding:10px;background:#fafafa;max-width:320px">
              <div style="font-size:13px;margin-bottom:6px">${fileName}</div>
              <div style="margin-bottom:8px"><a href="${escape(url)}" target="_blank">打开</a> · <a href="${escape(url)}" download>下载</a></div>
              <iframe src="${escape(url)}" style="width:100%;height:220px;border:1px solid #eee;border-radius:4px;background:#fff"></iframe>
            </div>`;
          } else {
            bodyHtml = `<div style="border:1px solid #e5e5e5;border-radius:8px;padding:10px;background:#fafafa;max-width:320px">
              <div style="font-size:13px;margin-bottom:6px">文件：${fileName}</div>
              <a href="${escape(url)}" target="_blank">预览/打开</a> · <a href="${escape(url)}" download>下载</a>
            </div>`;
          }
          if (caption) bodyHtml += `<div style="margin-top:6px;font-size:13px">${caption}</div>`;
        } else {
          bodyHtml = escape(mediaHint(msg.type, raw));
        }
      }
      const revs = msg.revisions ?? [];
      const historyHtml =
        revs.length > 0
          ? `<details style="margin-top:8px;font-size:12px;color:#666">
  <summary style="cursor:pointer;color:#576b95">查看详情（${revs.length}）</summary>
  <div style="margin-top:8px;padding:8px;border:1px solid #eee;border-radius:6px;background:#fafafa">
    ${revs
      .map((r) => {
        const opLabels: Record<string, string> = {
          create: "发送",
          edit: "编辑",
          delete: "删除",
        };
        const op = opLabels[r.op] ?? r.op;
        const content = r.op === "delete" ? "（已删除）" : escape((r.content || "").trim() || "—");
        return `<div style="margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid #eee">
      <div><strong>${escape(op)}#${r.revision}</strong> · ${escape(fmtWxTime(r.occurred_at))}</div>
      <div style="white-space:pre-wrap;word-break:break-word;margin-top:4px">${content}</div>
    </div>`;
      })
      .join("")}
  </div>
</details>`
          : "";
      return `<div style="display:grid;grid-template-columns:40px 1fr;gap:10px;padding:12px 4px;border-bottom:1px solid #eee">
  <div style="width:36px;height:36px;border-radius:4px;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;${showAvatar ? "" : "visibility:hidden"}">${letter}</div>
  <div>
    <div style="display:flex;justify-content:space-between;gap:12px;margin-bottom:4px">
      <span style="color:#888;font-size:13px">${escape(name)}</span>
      <span style="color:#aaa;font-size:12px">${time}</span>
    </div>
    <div style="font-size:15px;line-height:1.45;white-space:pre-wrap;word-break:break-word">${bodyHtml}</div>
    ${historyHtml}
  </div>
</div>`;
    })
    .join("\n");
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><title>${escape(payload.title)}</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;background:#f5f5f5;margin:0;padding:24px}main{max-width:560px;margin:0 auto;background:#fff;border-radius:4px;padding:0 12px 8px}h1{font-size:15px;margin:0;padding:14px 4px 10px;border-bottom:1px solid #eee}</style>
</head><body><main><h1>${escape(payload.title)}</h1>${rows}<div style="text-align:center;color:#bbb;padding:18px 0">·</div></main></body></html>`;
}

function downloadHtml(payload: ArchiveExportPayload) {
  const html = buildExportHtml(payload);
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${payload.title.replace(/[\\/:*?"<>|]/g, "_")}.html`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function printHtml(payload: ArchiveExportPayload) {
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(buildExportHtml(payload));
  w.document.close();
  w.focus();
  setTimeout(() => {
    try {
      w.print();
    } catch {
      /* ignore */
    }
  }, 250);
}

export function ChatArchiveExportDialog({
  open,
  onClose,
  mode = "whatsapp",
}: {
  open: boolean;
  onClose: () => void;
  mode?: ArchiveExportMode;
}) {
  useLocale();
  const isIm = mode === "im";
  const accountLabel = isIm ? t("账号") : t("客服");
  const dialogTitle = isIm ? t("导出 IM 聊天记录") : t("导出聊天记录");

  const [step, setStep] = useState<Step>("type");
  const [chatType, setChatType] = useState<ChatTypePick | null>(null);
  const [operators, setOperators] = useState<ArchiveExportOperator[]>([]);
  const [operatorId, setOperatorId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ArchiveExportConversation[]>([]);
  const [conversationRef, setConversationRef] = useState<string | null>(null);
  const [exportMode, setExportMode] = useState<ExportMode>("original");
  const [targetLang, setTargetLang] = useState("zh-cn");
  const [payload, setPayload] = useState<ArchiveExportPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [translateProgress, setTranslateProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStep("type");

      setChatType(null);

      setOperators([]);

      setOperatorId(null);

      setConversations([]);

      setConversationRef(null);

      setExportMode("original");

      setTargetLang("zh-cn");

      setPayload(null);

      setError(null);

      setLoading(false);

      setTranslateProgress(null);
    }
  }, [open]);

  const operatorName = useMemo(
    () =>
      operators.find((o) => o.operator_user_id === operatorId)?.operator_name || operatorId || "",
    [operators, operatorId]
  );

  async function pickType(t: ChatTypePick) {
    setChatType(t);
    setError(null);
    setLoading(true);
    try {
      const list = isIm
        ? await listImArchiveExportOperators(t)
        : await listArchiveExportOperators(t);
      setOperators(list);
      setStep("operator");
    } catch {
      setError(`加载${accountLabel}列表失败`);
    } finally {
      setLoading(false);
    }
  }

  async function pickOperator(id: string) {
    if (!chatType) return;
    setOperatorId(id);
    setError(null);
    setLoading(true);
    try {
      const list = isIm
        ? await listImArchiveExportConversations(chatType, id)
        : await listArchiveExportConversations(chatType, id);
      setConversations(list);
      setStep("conversation");
    } catch {
      setError("加载会话列表失败");
    } finally {
      setLoading(false);
    }
  }

  function pickConversation(ref: string) {
    setConversationRef(ref);
    setExportMode("original");
    setTargetLang("zh-cn");
    setError(null);
    setStep("options");
  }

  async function confirmExport() {
    if (!chatType || !operatorId || !conversationRef) return;
    setError(null);
    setLoading(true);
    setTranslateProgress(null);
    try {
      const input = {
        chat_type: chatType,
        operator_user_id: operatorId,
        conversation_ref: conversationRef,
      };
      const data = isIm
        ? await exportImArchiveConversation(input)
        : await exportArchiveConversation(input);
      if (exportMode === "translated") {
        setTranslateProgress("翻译中…");
        const { payload: translated, failed } = await translateExportPayload(
          data,
          targetLang,
          (done, total) => {
            setTranslateProgress(`翻译中… ${done}/${total}`);
          }
        );
        setPayload(translated);
        if (failed > 0) setError(`有 ${failed} 条消息翻译失败，已保留原文`);
      } else {
        setPayload(data);
      }
      setStep("preview");
    } catch {
      setError(exportMode === "translated" ? "翻译导出失败" : "导出失败");
    } finally {
      setLoading(false);
      setTranslateProgress(null);
    }
  }

  if (!open) return null;

  const preview = step === "preview" && payload;
  const stepDoneAfter = (s: Step) => {
    const order: Step[] = ["type", "operator", "conversation", "options", "preview"];
    return order.indexOf(step) > order.indexOf(s);
  };
  const stepClass = (s: Step) => {
    if (step === s) return " is-active";
    if (stepDoneAfter(s)) return " is-done";
    return "";
  };
  const chatTypeLabel = chatType === "group" ? t("群聊") : t("会话");

  return (
    <div className="hx-archive-export-overlay" onClick={onClose}>
      <div
        className={`hx-archive-export-panel${preview ? " hx-archive-export-panel--preview" : ""}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="hx-archive-export-header">
          <span>{preview ? payload.title : dialogTitle}</span>
          <button type="button" className="hx-iconbtn" aria-label="关闭" onClick={onClose}>
            ✕
          </button>
        </div>

        {!preview ? (
          <div className="hx-archive-export-steps">
            <span className={`hx-archive-export-step${stepClass("type")}`}>1. {t("类型")}</span>
            <span className={`hx-archive-export-step${stepClass("operator")}`}>
              2. {accountLabel}
            </span>
            <span className={`hx-archive-export-step${stepClass("conversation")}`}>
              3. {chatTypeLabel}
            </span>
            <span className={`hx-archive-export-step${stepClass("options")}`}>
              4. {t("导出方式")}
            </span>
          </div>
        ) : null}

        <div className="hx-archive-export-body">
          {error ? <Alert tone={step === "preview" ? "warning" : "danger"}>{error}</Alert> : null}
          {loading ? (
            <div className="hx-page-sub">{translateProgress || t("加载中…")}</div>
          ) : null}

          {!loading && step === "type" ? (
            <div className="hx-archive-export-choice-grid">
              <button
                type="button"
                className="hx-archive-export-choice"
                onClick={() => void pickType("direct")}
              >
                <strong>{t("单聊")}</strong>
                <span className="hx-page-sub">选择{accountLabel}后导出一对一会话</span>
              </button>
              <button
                type="button"
                className="hx-archive-export-choice"
                onClick={() => void pickType("group")}
              >
                <strong>{t("群聊")}</strong>
                <span className="hx-page-sub">选择{accountLabel}后导出群会话</span>
              </button>
            </div>
          ) : null}

          {!loading &&
            step === "operator" &&
            (operators.length === 0 ? (
              <Alert tone="info">该类型下暂无归档数据</Alert>
            ) : (
              <div className="hx-archive-export-list">
                {operators.map((op) => (
                  <button
                    key={op.operator_user_id}
                    type="button"
                    className="hx-archive-export-item"
                    onClick={() => void pickOperator(op.operator_user_id)}
                  >
                    <span>
                      <strong>{op.operator_name?.trim() || `未命名${accountLabel}`}</strong>
                      <div className="hx-page-sub">{op.operator_user_id}</div>
                    </span>
                    <span className="hx-archive-export-item__meta">
                      {op.conversation_count} 会话 · {op.message_count} 条
                    </span>
                  </button>
                ))}
              </div>
            ))}

          {!loading &&
            step === "conversation" &&
            (conversations.length === 0 ? (
              <Alert tone="info">
                该{accountLabel}下暂无{chatTypeLabel}
              </Alert>
            ) : (
              <div className="hx-archive-export-list">
                <div className="hx-page-sub" style={{ marginBottom: 4 }}>
                  {accountLabel}：{operatorName}
                </div>
                {conversations.map((c) => (
                  <button
                    key={c.conversation_ref}
                    type="button"
                    className="hx-archive-export-item"
                    onClick={() => pickConversation(c.conversation_ref)}
                  >
                    <span>
                      <strong>{c.title}</strong>
                      <div className="hx-page-sub">
                        {chatType === "group"
                          ? c.group_name || "群聊"
                          : `${c.operator_name?.trim() || operatorName || accountLabel} · ${c.peer_name?.trim() || "对方"}`}
                      </div>
                    </span>
                    <span className="hx-archive-export-item__meta">
                      {c.message_count} 条
                      {c.last_at ? ` · ${new Date(c.last_at).toLocaleString()}` : ""}
                    </span>
                  </button>
                ))}
              </div>
            ))}

          {!loading && step === "options" ? (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              <Alert tone="info">
                源语言自动检测（与桌面端一致）。选择「翻译导出」时仅导出译文版聊天记录。
              </Alert>
              <div className="hx-archive-export-choice-grid">
                <button
                  type="button"
                  className={`hx-archive-export-choice${exportMode === "original" ? " is-selected" : ""}`}
                  onClick={() => setExportMode("original")}
                >
                  <strong>原文导出</strong>
                  <span className="hx-page-sub">按归档原文预览 / 下载 / 打印</span>
                </button>
                <button
                  type="button"
                  className={`hx-archive-export-choice${exportMode === "translated" ? " is-selected" : ""}`}
                  onClick={() => setExportMode("translated")}
                >
                  <strong>翻译导出</strong>
                  <span className="hx-page-sub">自动检测原文语言，翻译后仅导出译文</span>
                </button>
              </div>
              {exportMode === "translated" ? (
                <Select
                  label="翻译成"
                  value={targetLang}
                  options={TARGET_LANG_OPTS}
                  onChange={(e) => setTargetLang(e.target.value)}
                />
              ) : null}
            </div>
          ) : null}

          {!loading && preview ? <WxHistoryView payload={payload} /> : null}
        </div>

        <div className="hx-archive-export-footer">
          {step !== "type" && step !== "preview" ? (
            <Button
              variant="ghost"
              onClick={() => {
                setError(null);
                if (step === "operator") setStep("type");
                if (step === "conversation") setStep("operator");
                if (step === "options") setStep("conversation");
              }}
            >
              {t("上一步")}
            </Button>
          ) : null}
          {step === "options" ? (
            <Button variant="primary" disabled={loading} onClick={() => void confirmExport()}>
              {exportMode === "translated" ? t("开始翻译导出") : t("开始导出")}
            </Button>
          ) : null}
          {step === "preview" && payload ? (
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  setPayload(null);
                  setError(null);
                  setStep("options");
                }}
              >
                {t("重选导出方式")}
              </Button>
              <Button variant="secondary" onClick={() => downloadHtml(payload)}>
                {t("下载 HTML")}
              </Button>
              <Button variant="primary" onClick={() => printHtml(payload)}>
                {t("打印")}
              </Button>
            </>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            {t("关闭")}
          </Button>
        </div>
      </div>
    </div>
  );
}
