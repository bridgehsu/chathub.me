import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AuthUser } from "../api/types";
import {
  addMembers, createDirect, createGroup, deleteMessage, editMessage, listConversations, listDirectory,
  loadHistory, markRead, sendMessage,
  type ImConversationRow, type ImDirectoryUser, type ImMessageRow
} from "../api/imApi";
import { openImSocket, type ImSocketEvent, type ImSocketHandle } from "./imSocket";

/** 内部员工 IM 独立页（与 WhatsApp/TG 无关）。接后端 REST + /realtime WS。 */
export function ImPage({ user, onClose }: { user: AuthUser; onClose: () => void }) {
  const [convs, setConvs] = useState<ImConversationRow[]>([]);
  const [directory, setDirectory] = useState<ImDirectoryUser[]>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ImMessageRow[]>([]);
  const [composer, setComposer] = useState("");
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<Record<string, boolean>>({});
  const [typingBy, setTypingBy] = useState<string | null>(null);
  const [tab, setTab] = useState<"chats" | "people">("chats");

  const selRef = useRef<string | null>(null);
  selRef.current = selId;
  const socketRef = useRef<ImSocketHandle | null>(null);
  const typingSentAt = useRef(0);
  const typingClear = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);

  const nameOf = useCallback(
    (uid: string): string => {
      if (uid === user.user_id) return "我";
      const d = directory.find((x) => x.user_id === uid);
      return d?.username ?? uid.slice(0, 6);
    },
    [directory, user.user_id]
  );

  const reloadConvs = useCallback(async () => {
    try {
      setConvs(await listConversations());
    } catch {
      /* 网络抖动忽略，WS/下次刷新会补 */
    }
  }, []);

  const addMessage = useCallback((m: ImMessageRow) => {
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev.map((x) => (x.id === m.id ? m : x)) : [...prev, m]));
  }, []);

  // 初次加载 + 建立 WS
  useEffect(() => {
    void (async () => {
      try {
        const [c, dir] = await Promise.all([listConversations(), listDirectory()]);
        setConvs(c);
        setDirectory(dir);
        setPresence(Object.fromEntries(dir.map((d) => [d.user_id, d.online])));
      } catch {
        /* ignore */
      }
    })();

    const onEvent = (e: ImSocketEvent) => {
      const d = e.data;
      switch (e.event) {
        case "im.message": {
          const m = d as unknown as ImMessageRow;
          if (m.conversation_id === selRef.current) addMessage(m);
          void reloadConvs();
          break;
        }
        case "im.message_edited": {
          const m = d as unknown as ImMessageRow;
          if (m.conversation_id === selRef.current) addMessage(m);
          break;
        }
        case "im.message_deleted": {
          if (d.conversation_id === selRef.current) {
            setMessages((prev) => prev.map((x) => (x.id === d.message_id ? { ...x, deleted: true, body: null } : x)));
          }
          break;
        }
        case "im.presence": {
          setPresence((prev) => ({ ...prev, [d.user_id as string]: d.status === "online" }));
          break;
        }
        case "im.typing": {
          if (d.conversation_id === selRef.current && d.user_id !== user.user_id) {
            setTypingBy(d.user_id as string);
            if (typingClear.current) clearTimeout(typingClear.current);
            typingClear.current = setTimeout(() => setTypingBy(null), 3000);
          }
          break;
        }
        case "im.conversation_updated":
          void reloadConvs();
          break;
      }
    };
    socketRef.current = openImSocket(onEvent, (s) => setConnected(s === "open"));
    return () => {
      socketRef.current?.close();
      if (typingClear.current) clearTimeout(typingClear.current);
    };
  }, [addMessage, reloadConvs, user.user_id]);

  // 选中会话 → 拉历史 + 标记已读
  useEffect(() => {
    if (!selId) return;
    setTypingBy(null);
    void (async () => {
      try {
        const hist = await loadHistory(selId, { limit: 50 });
        const chrono = [...hist].reverse();
        setMessages(chrono);
        const last = chrono[chrono.length - 1];
        if (last) {
          await markRead(selId, last.id).catch(() => undefined);
          void reloadConvs();
        }
      } catch {
        setMessages([]);
      }
    })();
  }, [selId, reloadConvs]);

  // 新消息滚到底
  useEffect(() => {
    const el = streamRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const selConv = useMemo(() => convs.find((c) => c.id === selId) ?? null, [convs, selId]);

  const doSend = async () => {
    const text = composer.trim();
    if (!text || !selId) return;
    setComposer("");
    try {
      const row = await sendMessage(selId, crypto.randomUUID(), text);
      addMessage(row);
      void reloadConvs();
    } catch {
      setComposer(text); // 发送失败回填
    }
  };

  const onComposerChange = (v: string) => {
    setComposer(v);
    const now = Date.now();
    if (selId && now - typingSentAt.current > 1500) {
      typingSentAt.current = now;
      socketRef.current?.sendTyping(selId);
    }
  };

  const startDirect = async (u: ImDirectoryUser) => {
    if (u.user_id === user.user_id) return;
    // 若当前选中的是群，则把该同事加入群
    if (selConv?.type === "group") {
      await addMembers(selConv.id, [u.user_id]).catch(() => undefined);
      void reloadConvs();
      return;
    }
    try {
      const r = await createDirect(u.user_id);
      await reloadConvs();
      setSelId(r.id);
      setTab("chats");
    } catch {
      /* ignore */
    }
  };

  const doCreateGroup = async () => {
    const title = window.prompt("群聊名称");
    if (!title) return;
    try {
      const r = await createGroup(title.trim(), []);
      await reloadConvs();
      setSelId(r.id);
      setTab("chats");
    } catch {
      /* ignore */
    }
  };

  const doEdit = async (m: ImMessageRow) => {
    const next = window.prompt("编辑消息", m.edited ? "" : (m.body ?? ""));
    if (next == null || !next.trim()) return;
    const row = await editMessage(m.id, next.trim()).catch(() => null);
    if (row) addMessage(row);
  };
  const doDelete = async (m: ImMessageRow) => {
    if (!window.confirm("撤回这条消息？")) return;
    const row = await deleteMessage(m.id).catch(() => null);
    if (row) addMessage(row);
  };

  const convTitle = (c: ImConversationRow) => c.title ?? (c.peer ? c.peer.username : "（会话）");
  const convOnline = (c: ImConversationRow) => (c.peer ? presence[c.peer.user_id] : false);

  return (
    <div className="hx-im">
      <header className="hx-im__bar">
        <button className="hx-im__back" onClick={onClose} title="返回工作台">← 返回</button>
        <span className="hx-im__title">内部聊天</span>
        <span className={`hx-im__conn ${connected ? "is-on" : "is-off"}`}>{connected ? "已连接" : "连接中…"}</span>
        <span className="hx-im__me">我：{user.username}</span>
      </header>

      <div className="hx-im__body">
        <aside className="hx-im__side">
          <div className="hx-im__tabs">
            <button className={tab === "chats" ? "is-active" : ""} onClick={() => setTab("chats")}>会话</button>
            <button className={tab === "people" ? "is-active" : ""} onClick={() => setTab("people")}>同事</button>
            <button className="hx-im__newgroup" onClick={() => void doCreateGroup()} title="新建群聊">＋群</button>
          </div>

          {tab === "chats" ? (
            <ul className="hx-im__list">
              {convs.length === 0 && <li className="hx-im__empty">还没有会话，去「同事」发起私聊</li>}
              {convs.map((c) => (
                <li
                  key={c.id}
                  className={`hx-im__conv ${c.id === selId ? "is-active" : ""}`}
                  onClick={() => setSelId(c.id)}
                >
                  <span className={`hx-im__avatar ${c.type === "group" ? "is-group" : ""}`}>
                    {c.type === "group" ? "群" : convTitle(c).slice(0, 1)}
                    {c.type === "direct" && convOnline(c) && <i className="hx-im__dot" />}
                  </span>
                  <span className="hx-im__conv-main">
                    <span className="hx-im__conv-top">
                      <span className="hx-im__conv-name">
                        {convTitle(c)}
                        {c.type === "group" && <em className="hx-im__cnt"> · {c.member_count}人</em>}
                        {c.status === "dissolved" && <em className="hx-im__cnt"> · 已解散</em>}
                      </span>
                      {c.unread_count > 0 && <span className="hx-im__badge">{c.unread_count}</span>}
                    </span>
                    <span className="hx-im__conv-sub">{c.last_message?.preview || "暂无消息"}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="hx-im__list">
              {directory
                .filter((d) => d.user_id !== user.user_id)
                .map((d) => (
                  <li key={d.user_id} className="hx-im__person" onClick={() => void startDirect(d)}>
                    <span className="hx-im__avatar">
                      {d.username.slice(0, 1)}
                      {presence[d.user_id] && <i className="hx-im__dot" />}
                    </span>
                    <span className="hx-im__conv-main">
                      <span className="hx-im__conv-name">{d.username}</span>
                      <span className="hx-im__conv-sub">{d.role} · {presence[d.user_id] ? "在线" : "离线"}</span>
                    </span>
                  </li>
                ))}
              {selConv?.type === "group" && <li className="hx-im__hint">点同事可加入当前群「{convTitle(selConv)}」</li>}
            </ul>
          )}
        </aside>

        <section className="hx-im__main">
          {!selConv ? (
            <div className="hx-im__placeholder">选择左侧会话开始聊天</div>
          ) : (
            <>
              <div className="hx-im__mainhead">
                <span className="hx-im__mainname">
                  {convTitle(selConv)}
                  {selConv.type === "group" && <em> · {selConv.member_count} 人</em>}
                  {selConv.type === "direct" && (
                    <em className={convOnline(selConv) ? "on" : "off"}> · {convOnline(selConv) ? "在线" : "离线"}</em>
                  )}
                </span>
              </div>

              <div className="hx-im__stream" ref={streamRef}>
                {messages.map((m) => {
                  const mine = m.sender_id === user.user_id;
                  return (
                    <div key={m.id} className={`hx-im__msg ${mine ? "is-mine" : ""}`}>
                      {!mine && selConv.type === "group" && <span className="hx-im__sender">{nameOf(m.sender_id)}</span>}
                      <div className="hx-im__bubble">
                        {m.deleted ? (
                          <span className="hx-im__deleted">已撤回</span>
                        ) : (
                          <>
                            <span className="hx-im__text">{m.body}</span>
                            {m.edited && <span className="hx-im__edited">已编辑</span>}
                          </>
                        )}
                      </div>
                      <span className="hx-im__time">{new Date(m.created_at).toLocaleTimeString().slice(0, 5)}</span>
                      {mine && !m.deleted && (
                        <span className="hx-im__acts">
                          <button onClick={() => void doEdit(m)}>编辑</button>
                          <button onClick={() => void doDelete(m)}>撤回</button>
                        </span>
                      )}
                    </div>
                  );
                })}
                {typingBy && <div className="hx-im__typing">{nameOf(typingBy)} 正在输入…</div>}
              </div>

              <div className="hx-im__composer">
                <textarea
                  value={composer}
                  placeholder={selConv.status === "dissolved" ? "群已解散" : "输入消息，Enter 发送"}
                  disabled={selConv.status === "dissolved"}
                  onChange={(e) => onComposerChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void doSend();
                    }
                  }}
                />
                <button disabled={!composer.trim() || selConv.status === "dissolved"} onClick={() => void doSend()}>
                  发送
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
