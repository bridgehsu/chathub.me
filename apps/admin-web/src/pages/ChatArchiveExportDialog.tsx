/*
 * 聊天归档导出向导：类型 → 客服 → 会话 → 微信式预览/打印/下载 HTML。
 */
import { useEffect, useMemo, useState } from "react";
import { Alert, Button } from "@hx/ui";
import {
  exportArchiveConversation,
  listArchiveExportConversations,
  listArchiveExportOperators
} from "../api/archiveApi";
import type {
  ArchiveExportConversation,
  ArchiveExportMessage,
  ArchiveExportOperator,
  ArchiveExportPayload,
  MsgType
} from "../api/types";
import "./chatArchiveExport.css";

type ChatTypePick = "direct" | "group";
type Step = "type" | "operator" | "conversation" | "preview";

const AVATAR_COLORS = ["#07c160", "#10aeff", "#fa9d3b", "#f85959", "#576b95", "#91d300", "#c396ed", "#00ced1"];

function avatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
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
  const m = /^(https?:\/\/\S+)/i.exec(text.trim());
  return m ? m[1]! : null;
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

function renderBody(msg: ArchiveExportMessage) {
  if (msg.deleted) return <span style={{ color: "#999" }}>[已删除]</span>;
  const raw = (msg.body || "").trim();
  const url = looksLikeUrl(raw);
  if (url) {
    const caption = raw.slice(url.length).trim();
    const isImg = /\.(png|jpe?g|gif|webp)(\?|$)/i.test(url) || msg.type === "image" || msg.type === "sticker";
    const isVid = /\.(mp4|webm|mov)(\?|$)/i.test(url) || msg.type === "video";
    return (
      <div>
        {isImg ? <img src={url} alt="图片" /> : null}
        {isVid ? <video src={url} controls playsInline preload="metadata" /> : null}
        {!isImg && !isVid ? (
          <a href={url} target="_blank" rel="noreferrer">
            {mediaHint(msg.type, url)}
          </a>
        ) : null}
        {caption ? <div style={{ marginTop: 4 }}>{caption}</div> : null}
      </div>
    );
  }
  if (raw.length > 80 && /^[A-Za-z0-9+/=\s]+$/.test(raw) && (msg.type === "image" || msg.type === "sticker" || msg.type === "video")) {
    return <span>{mediaHint(msg.type, "")}</span>;
  }
  return <span>{mediaHint(msg.type, raw)}</span>;
}

function WxHistoryView({ payload }: { payload: ArchiveExportPayload }) {
  return (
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
                  <span className="hx-wx-msg__time">{fmtWxTime(msg.sent_at || msg.captured_at)}</span>
                </div>
                <div className="hx-wx-msg__body">{renderBody(msg)}</div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="hx-wx-history__end">·</div>
    </div>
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
        if (url && (msg.type === "image" || msg.type === "sticker" || /\.(png|jpe?g|gif|webp)(\?|$)/i.test(url))) {
          bodyHtml = `<img src="${escape(url)}" style="max-width:220px;max-height:180px;border-radius:4px" alt="" />`;
        } else if (url && (msg.type === "video" || /\.(mp4|webm|mov)(\?|$)/i.test(url))) {
          bodyHtml = `<video src="${escape(url)}" controls style="max-width:220px"></video>`;
        } else if (url) {
          bodyHtml = `<a href="${escape(url)}">${escape(mediaHint(msg.type, url))}</a>`;
        } else {
          bodyHtml = escape(mediaHint(msg.type, raw));
        }
      }
      return `<div style="display:grid;grid-template-columns:40px 1fr;gap:10px;padding:12px 4px;border-bottom:1px solid #eee">
  <div style="width:36px;height:36px;border-radius:4px;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;${showAvatar ? "" : "visibility:hidden"}">${letter}</div>
  <div>
    <div style="display:flex;justify-content:space-between;gap:12px;margin-bottom:4px">
      <span style="color:#888;font-size:13px">${escape(name)}</span>
      <span style="color:#aaa;font-size:12px">${time}</span>
    </div>
    <div style="font-size:15px;line-height:1.45;white-space:pre-wrap;word-break:break-word">${bodyHtml}</div>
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

export function ChatArchiveExportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState<Step>("type");
  const [chatType, setChatType] = useState<ChatTypePick | null>(null);
  const [operators, setOperators] = useState<ArchiveExportOperator[]>([]);
  const [operatorId, setOperatorId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ArchiveExportConversation[]>([]);
  const [payload, setPayload] = useState<ArchiveExportPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setStep("type");
      setChatType(null);
      setOperators([]);
      setOperatorId(null);
      setConversations([]);
      setPayload(null);
      setError(null);
      setLoading(false);
    }
  }, [open]);

  const operatorName = useMemo(
    () => operators.find((o) => o.operator_user_id === operatorId)?.operator_name || operatorId || "",
    [operators, operatorId]
  );

  async function pickType(t: ChatTypePick) {
    setChatType(t);
    setError(null);
    setLoading(true);
    try {
      const list = await listArchiveExportOperators(t);
      setOperators(list);
      setStep("operator");
    } catch {
      setError("加载客服列表失败");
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
      const list = await listArchiveExportConversations(chatType, id);
      setConversations(list);
      setStep("conversation");
    } catch {
      setError("加载会话列表失败");
    } finally {
      setLoading(false);
    }
  }

  async function pickConversation(ref: string) {
    if (!chatType || !operatorId) return;
    setError(null);
    setLoading(true);
    try {
      const data = await exportArchiveConversation({
        chat_type: chatType,
        operator_user_id: operatorId,
        conversation_ref: ref
      });
      setPayload(data);
      setStep("preview");
    } catch {
      setError("导出失败");
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  const preview = step === "preview" && payload;

  return (
    <div className="hx-archive-export-overlay" onClick={onClose}>
      <div
        className={`hx-archive-export-panel${preview ? " hx-archive-export-panel--preview" : ""}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="hx-archive-export-header">
          <span>{preview ? payload.title : "导出聊天记录"}</span>
          <button type="button" className="hx-iconbtn" aria-label="关闭" onClick={onClose}>
            ✕
          </button>
        </div>

        {!preview ? (
          <div className="hx-archive-export-steps">
            <span className={`hx-archive-export-step${step === "type" ? " is-active" : " is-done"}`}>1. 类型</span>
            <span className={`hx-archive-export-step${step === "operator" ? " is-active" : step === "conversation" || step === "preview" ? " is-done" : ""}`}>
              2. 客服
            </span>
            <span className={`hx-archive-export-step${step === "conversation" ? " is-active" : step === "preview" ? " is-done" : ""}`}>
              3. {chatType === "group" ? "群聊" : "会话"}
            </span>
          </div>
        ) : null}

        <div className="hx-archive-export-body">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {loading ? <div className="hx-page-sub">加载中…</div> : null}

          {!loading && step === "type" ? (
            <div className="hx-archive-export-choice-grid">
              <button type="button" className="hx-archive-export-choice" onClick={() => void pickType("direct")}>
                <strong>单聊</strong>
                <span className="hx-page-sub">选择客服后导出一对一会话</span>
              </button>
              <button type="button" className="hx-archive-export-choice" onClick={() => void pickType("group")}>
                <strong>群聊</strong>
                <span className="hx-page-sub">选择客服后导出群会话</span>
              </button>
            </div>
          ) : null}

          {!loading && step === "operator" ? (
            operators.length === 0 ? (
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
                      <strong>{op.operator_name?.trim() || "未命名客服"}</strong>
                      <div className="hx-page-sub">{op.operator_user_id}</div>
                    </span>
                    <span className="hx-archive-export-item__meta">
                      {op.conversation_count} 会话 · {op.message_count} 条
                    </span>
                  </button>
                ))}
              </div>
            )
          ) : null}

          {!loading && step === "conversation" ? (
            conversations.length === 0 ? (
              <Alert tone="info">该客服下暂无{chatType === "group" ? "群聊" : "会话"}</Alert>
            ) : (
              <div className="hx-archive-export-list">
                <div className="hx-page-sub" style={{ marginBottom: 4 }}>
                  客服：{operatorName}
                </div>
                {conversations.map((c) => (
                  <button
                    key={c.conversation_ref}
                    type="button"
                    className="hx-archive-export-item"
                    onClick={() => void pickConversation(c.conversation_ref)}
                  >
                    <span>
                      <strong>{c.title}</strong>
                      <div className="hx-page-sub">
                        {chatType === "group"
                          ? c.group_name || "—"
                          : `${c.peer_name || c.peer_account || "对方"} · ${c.self_name || c.self_account || "我方"}`}
                      </div>
                    </span>
                    <span className="hx-archive-export-item__meta">
                      {c.message_count} 条
                      {c.last_at ? ` · ${new Date(c.last_at).toLocaleString()}` : ""}
                    </span>
                  </button>
                ))}
              </div>
            )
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
              }}
            >
              上一步
            </Button>
          ) : null}
          {step === "preview" && payload ? (
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  setPayload(null);
                  setStep("conversation");
                }}
              >
                重选会话
              </Button>
              <Button variant="secondary" onClick={() => downloadHtml(payload)}>
                下载 HTML
              </Button>
              <Button variant="primary" onClick={() => printHtml(payload)}>
                打印
              </Button>
            </>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </div>
      </div>
    </div>
  );
}
