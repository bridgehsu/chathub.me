import { t } from "../i18n/t";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Modal } from "@hx/ui";
import type { AuthUser } from "../api/types";
import {
  addMembers,
  createDirect,
  createGroup,
  deleteMessage,
  dissolveConversation,
  getConversation,
  listConversations,
  listDirectory,
  loadHistory,
  markRead,
  removeMember,
  renameConversation,
  sendMessage,
  setMemberRole,
  transferOwnership,
  uploadImAttachment,
  type ImConversationDetail,
  type ImConversationRow,
  type ImDirectoryUser,
  type ImMessageRow
} from "../api/imApi";
import { ImAttachmentView } from "./ImAttachmentView";
import { openImSocket, type ImSocketEvent, type ImSocketHandle } from "./imSocket";

type SideTab = "chats" | "people";
type Panel = null | "members" | "addMembers" | "newGroup";

type ImConfirmState = {
  title: string;
  body: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
};

const PAGE_SIZE = 50;
/** 本人撤回时限：发送后 5 分钟内。 */
const RECALL_WINDOW_MS = 5 * 60 * 1000;
/** 群聊名称最多字数。 */
const GROUP_TITLE_MAX = 20;

function roleLabel(role: string): string {
  if (role === "owner") return t("群主");
  if (role === "admin") return t("管理员");
  return t("成员");
}

function canRecallOwn(m: ImMessageRow, now = Date.now()): boolean {
  if (m.deleted) return false;
  const t = new Date(m.created_at).getTime();
  return Number.isFinite(t) && now - t <= RECALL_WINDOW_MS;
}

/** 内部员工 IM 独立页（与 WhatsApp/TG 无关）。接后端 REST + /realtime WS。 */
export function ImPage({ user, onClose }: { user: AuthUser; onClose: () => void }) {
  const [convs, setConvs] = useState<ImConversationRow[]>([]);
  const [directory, setDirectory] = useState<ImDirectoryUser[]>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ImConversationDetail | null>(null);
  const [messages, setMessages] = useState<ImMessageRow[]>([]);
  const [composer, setComposer] = useState("");
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<Record<string, boolean>>({});
  const [typingBy, setTypingBy] = useState<string | null>(null);
  const [tab, setTab] = useState<SideTab>("chats");
  const [panel, setPanel] = useState<Panel>(null);
  const [searchQ, setSearchQ] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDlg, setConfirmDlg] = useState<ImConfirmState | null>(null);
  const [pickIds, setPickIds] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState("");
  /** 强制重建输入控件：规避 Windows 上 native confirm / WebContentsView 导致的输入失效。 */
  const [inputEpoch, setInputEpoch] = useState(0);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<{ kind: "image" | "video"; url: string; name: string } | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const groupTitleRef = useRef<HTMLInputElement | null>(null);

  const selRef = useRef<string | null>(null);
  selRef.current = selId;
  const loadSeq = useRef(0);
  const socketRef = useRef<ImSocketHandle | null>(null);
  const typingSentAt = useRef(0);
  const typingClear = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  const stickBottom = useRef(true);
  const composing = useRef(false);

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  /** 内聊页打开时强制隐藏 WhatsApp 原生层，避免盖住输入框（Windows 上更易复现）。 */
  const ensureWaHidden = useCallback(() => {
    try {
      window.hx?.wa?.setVisible?.(false);
    } catch {
      /* ignore */
    }
  }, []);

  const recoverInputs = useCallback(() => {
    ensureWaHidden();
    setBusy(false);
    setUploading(false);
    setInputEpoch((n) => n + 1);
  }, [ensureWaHidden]);

  const openConfirm = useCallback((dlg: ImConfirmState) => {
    ensureWaHidden();
    setConfirmDlg(dlg);
  }, [ensureWaHidden]);

  useEffect(() => {
    ensureWaHidden();
  }, [ensureWaHidden]);

  const nameOf = useCallback(
    (uid: string): string => {
      if (uid === user.user_id) return t("我");
      const fromDir = directory.find((x) => x.user_id === uid)?.username;
      if (fromDir) return fromDir;
      const fromMem = detail?.members.find((m) => m.user_id === uid)?.username;
      return fromMem ?? uid.slice(0, 6);
    },
    [detail?.members, directory, user.user_id]
  );

  const reloadConvs = useCallback(async () => {
    try {
      setConvs(await listConversations());
    } catch {
      /* 网络抖动忽略，WS/下次刷新会补 */
    }
  }, []);

  const reloadDetail = useCallback(async (id: string) => {
    try {
      setDetail(await getConversation(id));
    } catch {
      setDetail(null);
    }
  }, []);

  const addMessage = useCallback((m: ImMessageRow) => {
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev.map((x) => (x.id === m.id ? m : x)) : [...prev, m]));
  }, []);

  const markLatestRead = useCallback(
    async (convId: string, list: ImMessageRow[]) => {
      const last = [...list].reverse().find((m) => !m.deleted) ?? list[list.length - 1];
      if (!last) return;
      try {
        await markRead(convId, last.id);
        void reloadConvs();
      } catch {
        /* ignore */
      }
    },
    [reloadConvs]
  );

  // 初次加载 + 建立 WS
  useEffect(() => {
    void (async () => {
      try {
        const [c, dir] = await Promise.all([listConversations(), listDirectory()]);
        setConvs(c);
        setDirectory(dir);
        setPresence(Object.fromEntries(dir.map((d) => [d.user_id, d.online])));
      } catch {
        flash(t("加载会话失败，请稍后重试"));
      }
    })();

    const onEvent = (e: ImSocketEvent) => {
      const d = e.data;
      switch (e.event) {
        case "im.message": {
          const m = d as unknown as ImMessageRow;
          if (m.conversation_id === selRef.current) {
            addMessage(m);
            if (m.sender_id !== user.user_id) {
              void markRead(m.conversation_id, m.id)
                .then(() => reloadConvs())
                .catch(() => undefined);
            }
          }
          void reloadConvs();
          break;
        }
        case "im.message_edited": {
          const m = d as unknown as ImMessageRow;
          if (m.conversation_id === selRef.current) addMessage(m);
          void reloadConvs();
          break;
        }
        case "im.message_deleted": {
          if (d.conversation_id === selRef.current) {
            setMessages((prev) => prev.map((x) => (x.id === d.message_id ? { ...x, deleted: true, body: null } : x)));
          }
          void reloadConvs();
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
        case "im.conversation_updated": {
          void reloadConvs();
          if (d.id === selRef.current) {
            if (d.removed) {
              setSelId(null);
              setDetail(null);
              setMessages([]);
              setPanel(null);
              flash(t("你已离开该会话"));
            } else {
              void reloadDetail(String(d.id));
            }
          }
          break;
        }
      }
    };
    socketRef.current = openImSocket(onEvent, (s) => setConnected(s === "open"));
    return () => {
      socketRef.current?.close();
      if (typingClear.current) clearTimeout(typingClear.current);
    };
  }, [addMessage, flash, reloadConvs, reloadDetail, user.user_id]);

  const selectConv = useCallback((id: string) => {
    setSearchInput("");
    setSearchQ("");
    setShowSearch(false);
    setRenaming(false);
    setPanel(null);
    setBusy(false);
    setUploading(false);
    setComposer("");
    // 先清掉旧详情，避免短暂仍用上一会话（已解散）的 status 锁死输入框
    setDetail(null);
    setMessages([]);
    setSelId(id);
    setInputEpoch((n) => n + 1);
    ensureWaHidden();
  }, [ensureWaHidden]);

  // 选中会话 → 拉详情 / 历史 + 标记已读
  useEffect(() => {
    if (!selId) {
      setDetail(null);
      setMessages([]);
      setHasMore(true);
      return;
    }
    setTypingBy(null);
    stickBottom.current = true;
    const seq = ++loadSeq.current;
    void (async () => {
      try {
        const [hist, det] = await Promise.all([
          loadHistory(selId, { limit: PAGE_SIZE, q: searchQ || undefined }),
          getConversation(selId)
        ]);
        if (seq !== loadSeq.current) return;
        const chrono = [...hist].reverse();
        setMessages(chrono);
        setDetail(det);
        setHasMore(hist.length >= PAGE_SIZE);
        if (!searchQ) await markLatestRead(selId, chrono);
      } catch {
        if (seq !== loadSeq.current) return;
        setMessages([]);
        setDetail(null);
        flash(t("加载消息失败"));
      }
    })();
  }, [selId, searchQ, flash, markLatestRead]);

  // 新消息滚到底（仅当用户已贴底）
  useEffect(() => {
    const el = streamRef.current;
    if (el && stickBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, typingBy]);

  const selConv = useMemo(() => convs.find((c) => c.id === selId) ?? null, [convs, selId]);
  /** 列表 + 详情双源：解散后详情里的 status 可能先更新，避免切会话短暂错态。 */
  const chatStatus = useMemo(() => {
    if (detail && selId && detail.id === selId) return detail.status;
    return selConv?.status ?? "active";
  }, [detail, selId, selConv?.status]);
  const chatLocked = chatStatus === "dissolved" || uploading;
  const myRole = useMemo(
    () => detail?.members.find((m) => m.user_id === user.user_id)?.role ?? null,
    [detail?.members, user.user_id]
  );
  const canManage = myRole === "owner" || myRole === "admin";
  const isOwner = myRole === "owner";
  const isAdmin = myRole === "admin";
  const memberIdSet = useMemo(() => new Set(detail?.members.map((m) => m.user_id) ?? []), [detail?.members]);
  const canRemoveMember = (targetRole: string) => {
    if (targetRole === "owner") return false;
    if (isOwner) return targetRole === "admin" || targetRole === "member";
    if (isAdmin) return targetRole === "member";
    return false;
  };

  const doSend = async () => {
    const text = composer.trim();
    if (!text || !selId || chatStatus === "dissolved" || busy) return;
    setComposer("");
    stickBottom.current = true;
    try {
      const row = await sendMessage(selId, crypto.randomUUID(), text);
      addMessage(row);
      void reloadConvs();
    } catch {
      setComposer(text);
      flash(t("发送失败"));
    }
  };

  const sendAttachmentFile = async (file: File) => {
    if (!selId || chatStatus === "dissolved" || uploading) return;
    setUploading(true);
    stickBottom.current = true;
    const caption = composer.trim();
    try {
      const uploaded = await uploadImAttachment(file);
      const row = await sendMessage(selId, crypto.randomUUID(), caption, uploaded);
      setComposer("");
      addMessage(row);
      void reloadConvs();
      flash(
        t("{kind}已发送", {
          kind: uploaded.kind === "image" ? t("图片") : uploaded.kind === "video" ? t("视频") : t("文件")
        })
      );
    } catch {
      flash(t("附件发送失败（请检查大小：图片≤10MB / 视频≤200MB / 文件≤50MB）"));
    } finally {
      setUploading(false);
    }
  };

  const onPickFile = (input: HTMLInputElement | null) => {
    const file = input?.files?.[0];
    if (input) input.value = "";
    if (file) void sendAttachmentFile(file);
  };

  const onComposerChange = (v: string) => {
    setComposer(v);
    if (chatStatus === "dissolved") return;
    const now = Date.now();
    if (selId && now - typingSentAt.current > 1500) {
      typingSentAt.current = now;
      socketRef.current?.sendTyping(selId);
    }
  };

  const startDirect = async (u: ImDirectoryUser) => {
    if (u.user_id === user.user_id || busy) return;
    setBusy(true);
    try {
      const r = await createDirect(u.user_id);
      await reloadConvs();
      setTab("chats");
      selectConv(r.id);
    } catch {
      flash(t("发起私聊失败"));
    } finally {
      setBusy(false);
    }
  };

  const togglePick = (uid: string) => {
    setPickIds((prev) => (prev.includes(uid) ? prev.filter((x) => x !== uid) : [...prev, uid]));
  };

  const openNewGroup = () => {
    setGroupTitle("");
    setPickIds([]);
    setPanel("newGroup");
    setTab("people");
    recoverInputs();
    window.setTimeout(() => groupTitleRef.current?.focus(), 50);
  };

  const submitNewGroup = async () => {
    const title = groupTitle.trim();
    if (!title) {
      flash(t("请先填写群名称"));
      groupTitleRef.current?.focus();
      return;
    }
    if (title.length > GROUP_TITLE_MAX) {
      flash(t("群名称最多 {max} 字", { max: GROUP_TITLE_MAX }));
      return;
    }
    setBusy(true);
    try {
      const r = await createGroup(title, pickIds);
      await reloadConvs();
      setTab("chats");
      setPickIds([]);
      setGroupTitle("");
      selectConv(r.id);
    } catch {
      flash(t("建群失败"));
    } finally {
      setBusy(false);
    }
  };

  const submitAddMembers = async () => {
    if (!selId || !canManage || pickIds.length === 0) return;
    setBusy(true);
    try {
      const r = await addMembers(selId, pickIds);
      flash(r.added > 0 ? t("已添加 {count} 人", { count: r.added }) : t("没有新成员被添加"));
      setPickIds([]);
      setPanel("members");
      await Promise.all([reloadConvs(), reloadDetail(selId)]);
    } catch {
      flash(t("添加成员失败（需群主/管理员）"));
    } finally {
      setBusy(false);
    }
  };

  const openRename = () => {
    if (!canManage || selConv?.type !== "group") return;
    setRenameDraft(selConv.title ?? detail?.title ?? "");
    setRenaming(true);
  };

  const submitRename = async () => {
    if (!selId || !canManage || selConv?.type !== "group") return;
    const next = renameDraft.trim();
    if (!next) {
      flash(t("群名称不能为空"));
      return;
    }
    if (next.length > GROUP_TITLE_MAX) {
      flash(t("群名称最多 {max} 字", { max: GROUP_TITLE_MAX }));
      return;
    }
    if (next === (selConv.title ?? detail?.title ?? "")) {
      setRenaming(false);
      return;
    }
    setBusy(true);
    try {
      const res = await renameConversation(selId, next);
      setConvs((prev) => prev.map((c) => (c.id === selId ? { ...c, title: res.title } : c)));
      setDetail((d) => (d && d.id === selId ? { ...d, title: res.title } : d));
      setRenaming(false);
      flash(t("群名称已更新"));
      void reloadConvs();
    } catch {
      flash(t("改名失败（需群主/管理员）"));
    } finally {
      setBusy(false);
    }
  };

  const doLeave = async () => {
    if (!selId || selConv?.type !== "group" || isOwner) return;
    openConfirm({
      title: t("退出群聊"),
      body: t("确定退出该群？"),
      confirmLabel: t("退出"),
      onConfirm: async () => {
        setBusy(true);
        try {
          await removeMember(selId, user.user_id);
          setSelId(null);
          setDetail(null);
          setMessages([]);
          setPanel(null);
          setComposer("");
          await reloadConvs();
          recoverInputs();
        } catch {
          flash(t("退群失败"));
        } finally {
          setBusy(false);
        }
      }
    });
  };

  const doSetRole = async (uid: string, role: "admin" | "member") => {
    if (!selId || !isOwner) return;
    setBusy(true);
    try {
      await setMemberRole(selId, uid, role);
      await reloadDetail(selId);
      flash(role === "admin" ? t("已设为管理员") : t("已取消管理员"));
    } catch {
      flash(t("操作失败（仅群主可设置管理员）"));
    } finally {
      setBusy(false);
    }
  };

  const doTransfer = async (uid: string) => {
    if (!selId || !isOwner) return;
    openConfirm({
      title: t("转让群主"),
      body: t("将群主转让给「{name}」？转让后你将变为管理员。", { name: nameOf(uid) }),
      confirmLabel: t("确认转让"),
      onConfirm: async () => {
        setBusy(true);
        try {
          await transferOwnership(selId, uid);
          await Promise.all([reloadConvs(), reloadDetail(selId)]);
          flash(t("群主已转让"));
          recoverInputs();
        } catch {
          flash(t("转让失败（只能转让给管理员）"));
        } finally {
          setBusy(false);
        }
      }
    });
  };

  const doDissolve = async () => {
    if (!selId || !isOwner) return;
    const dissolvingId = selId;
    openConfirm({
      title: t("解散群聊"),
      body: t("解散后无法继续发消息，确定解散该群？"),
      confirmLabel: t("确认解散"),
      onConfirm: async () => {
        setBusy(true);
        try {
          await dissolveConversation(dissolvingId);
          // 关键清空选择：避免停留在已解散会话导致输入框长期 disabled，
          // 并规避 Windows 上原生对话框/WebContentsView 抢焦点后切会话仍无法输入。
          setSelId(null);
          setDetail(null);
          setMessages([]);
          setPanel(null);
          setComposer("");
          setConvs((prev) =>
            prev.map((c) => (c.id === dissolvingId ? { ...c, status: "dissolved" as const } : c))
          );
          await reloadConvs();
          flash(t("群已解散，请选择其他会话继续聊天"));
          recoverInputs();
        } catch {
          flash(t("解散失败（仅群主）"));
        } finally {
          setBusy(false);
        }
      }
    });
  };

  const doRemoveMember = async (uid: string) => {
    const targetRole = detail?.members.find((m) => m.user_id === uid)?.role ?? "member";
    if (!selId || !canRemoveMember(targetRole) || uid === user.user_id) return;
    openConfirm({
      title: t("移出成员"),
      body: t("将「{name}」移出群聊？", { name: nameOf(uid) }),
      confirmLabel: t("移出"),
      onConfirm: async () => {
        setBusy(true);
        try {
          await removeMember(selId, uid);
          await Promise.all([reloadConvs(), reloadDetail(selId)]);
          recoverInputs();
        } catch {
          flash(t("移除失败"));
        } finally {
          setBusy(false);
        }
      }
    });
  };

  /** 本人撤回：无二次确认；≤5 分钟；原文填回输入框便于重发。群管删除他人消息同样不弹确认。 */
  const doRecallOwn = async (m: ImMessageRow) => {
    if (m.deleted || m.sender_id !== user.user_id) return;
    if (!canRecallOwn(m)) {
      flash(t("已超过 5 分钟，无法撤回"));
      return;
    }
    const text = m.body ?? "";
    const row = await deleteMessage(m.id).catch(() => null);
    if (!row) {
      flash(t("撤回失败（可能已超时）"));
      return;
    }
    addMessage(row);
    setComposer(row.recalled_body ?? text);
    stickBottom.current = true;
    void reloadConvs();
    flash(t("已撤回，内容已填回输入框，可修改后重发"));
  };

  const doDeleteOthers = async (m: ImMessageRow) => {
    if (m.deleted || m.sender_id === user.user_id || !canManage) return;
    const row = await deleteMessage(m.id).catch(() => null);
    if (row) {
      addMessage(row);
      void reloadConvs();
    } else flash(t("删除失败"));
  };

  const loadOlder = async () => {
    if (!selId || loadingOlder || !hasMore || messages.length === 0) return;
    setLoadingOlder(true);
    const el = streamRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    try {
      const older = await loadHistory(selId, {
        before: messages[0].id,
        limit: PAGE_SIZE,
        q: searchQ || undefined
      });
      if (older.length < PAGE_SIZE) setHasMore(false);
      if (older.length === 0) return;
      const chrono = [...older].reverse();
      stickBottom.current = false;
      setMessages((prev) => {
        const ids = new Set(prev.map((x) => x.id));
        return [...chrono.filter((m) => !ids.has(m.id)), ...prev];
      });
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - prevHeight;
      });
    } catch {
      flash(t("加载更早消息失败"));
    } finally {
      setLoadingOlder(false);
    }
  };

  const onStreamScroll = () => {
    const el = streamRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickBottom.current = dist < 48;
    if (el.scrollTop < 40 && hasMore && !loadingOlder) void loadOlder();
  };

  const applySearch = () => {
    stickBottom.current = true;
    setSearchQ(searchInput.trim());
  };

  const clearSearch = () => {
    setSearchInput("");
    setSearchQ("");
    setShowSearch(false);
  };

  const convTitle = (c: ImConversationRow) => c.title ?? (c.peer ? c.peer.username : t("（会话）"));
  const convOnline = (c: ImConversationRow) => (c.peer ? !!presence[c.peer.user_id] : false);

  const peopleForPanel = directory.filter((d) => d.user_id !== user.user_id);
  const picking = panel === "newGroup" || panel === "addMembers";

  return (
    <div className="hx-im">
      <header className="hx-im__bar">
        <button type="button" className="hx-im__back" onClick={onClose} title={t("返回工作台")}>
          {t("← 返回")}
        </button>
        <span className="hx-im__title">{t("内部聊天")}</span>
        <span className={`hx-im__conn ${connected ? "is-on" : "is-off"}`}>{connected ? t("已连接") : t("连接中…")}</span>
        {notice && <span className="hx-im__notice">{typeof notice === "string" ? t(notice) : notice}</span>}
        <span className="hx-im__me">{t("我：{name}", { name: user.username })}</span>
      </header>

      <div className="hx-im__body">
        <aside className={`hx-im__side ${picking ? "is-picking" : ""}`}>
          {picking ? (
            <div className="hx-im__pickhead">
              <strong>{panel === "newGroup" ? t("新建群聊") : t("添加成员")}</strong>
              <span>
                {panel === "newGroup"
                  ? t("填写群名并勾选同事")
                  : t("加入「{name}」", { name: selConv ? convTitle(selConv) : "" })}
              </span>
            </div>
          ) : (
            <div className="hx-im__tabs">
              <button type="button" className={tab === "chats" ? "is-active" : ""} onClick={() => setTab("chats")}>
                {t("会话")}
              </button>
              <button
                type="button"
                className={tab === "people" ? "is-active" : ""}
                onClick={() => {
                  setTab("people");
                  setPanel(null);
                }}
              >
                {t("同事")}
              </button>
              <button type="button" className="hx-im__newgroup" onClick={openNewGroup} title={t("新建群聊")}>
                {t("＋群")}
              </button>
            </div>
          )}

          {panel === "newGroup" && (
            <div className="hx-im__picker">
              <input
                key={`group-title-${inputEpoch}`}
                ref={groupTitleRef}
                className="hx-im__picker-input"
                placeholder={t("群名称必填（最多 {max} 字）", { max: GROUP_TITLE_MAX })}
                value={groupTitle}
                maxLength={GROUP_TITLE_MAX}
                onChange={(e) => setGroupTitle(e.target.value.slice(0, GROUP_TITLE_MAX))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void submitNewGroup();
                  }
                }}
              />
              <p className="hx-im__picker-hint">
                {t("请先填写群名；下方勾选同事可选（可稍后加人） · 已选 {count} 人 · {len}/{max}", {
                  count: pickIds.length,
                  len: groupTitle.trim().length,
                  max: GROUP_TITLE_MAX
                })}
              </p>
            </div>
          )}

          {panel === "addMembers" && (
            <div className="hx-im__picker">
              <p className="hx-im__picker-hint">
                {t("勾选要加入的同事，已选 {count} 人", { count: pickIds.length })}
              </p>
            </div>
          )}

          {tab === "chats" && !picking ? (
            <ul className="hx-im__list">
              {convs.length === 0 && <li className="hx-im__empty">{t("还没有会话，去「同事」发起私聊或点「＋群」")}</li>}
              {convs.map((c) => (
                <li
                  key={c.id}
                  className={`hx-im__conv ${c.id === selId ? "is-active" : ""}`}
                  onClick={() => selectConv(c.id)}
                >
                  <span className={`hx-im__avatar ${c.type === "group" ? "is-group" : ""}`}>
                    {c.type === "group" ? t("群") : convTitle(c).slice(0, 1)}
                    {c.type === "direct" && convOnline(c) && <i className="hx-im__dot" />}
                  </span>
                  <span className="hx-im__conv-main">
                    <span className="hx-im__conv-top">
                      <span className="hx-im__conv-name">
                        {convTitle(c)}
                        {c.type === "group" && (
                          <em className="hx-im__cnt"> · {t("{count}人", { count: c.member_count })}</em>
                        )}
                        {c.status === "dissolved" && <em className="hx-im__cnt"> {t("· 已解散")}</em>}
                      </span>
                      {c.unread_count > 0 && <span className="hx-im__badge">{c.unread_count}</span>}
                    </span>
                    <span className="hx-im__conv-sub">{c.last_message?.preview || t("暂无消息")}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="hx-im__list">
              {peopleForPanel.map((d) => {
                const alreadyIn = panel === "addMembers" && memberIdSet.has(d.user_id);
                const checked = pickIds.includes(d.user_id);
                return (
                  <li
                    key={d.user_id}
                    className={`hx-im__person ${checked ? "is-checked" : ""} ${alreadyIn ? "is-disabled" : ""}`}
                    onClick={() => {
                      if (alreadyIn) return;
                      if (picking) togglePick(d.user_id);
                      else void startDirect(d);
                    }}
                  >
                    {picking && (
                      <input type="checkbox" readOnly checked={checked || alreadyIn} disabled={alreadyIn} />
                    )}
                    <span className="hx-im__avatar">
                      {d.username.slice(0, 1)}
                      {presence[d.user_id] && <i className="hx-im__dot" />}
                    </span>
                    <span className="hx-im__conv-main">
                      <span className="hx-im__conv-name">{d.username}</span>
                      <span className="hx-im__conv-sub">
                        {alreadyIn ? t("已在群内") : `${d.role} · ${presence[d.user_id] ? t("在线") : t("离线")}`}
                      </span>
                    </span>
                  </li>
                );
              })}
              {!picking && <li className="hx-im__hint">{t("点击同事发起私聊")}</li>}
            </ul>
          )}

          {picking && (
            <div className="hx-im__pickfoot">
              <button
                type="button"
                className="hx-im__btn hx-im__btn--ghost"
                onClick={() => {
                  setPickIds([]);
                  setGroupTitle("");
                  if (panel === "addMembers") setPanel("members");
                  else setPanel(null);
                }}
              >
                {t("取消")}
              </button>
              {panel === "newGroup" ? (
                <button
                  type="button"
                  className="hx-im__btn hx-im__btn--primary"
                  disabled={busy}
                  title={groupTitle.trim() ? t("创建群聊") : t("请先填写上方群名称")}
                  onClick={() => void submitNewGroup()}
                >
                  {t("创建群聊")}
                </button>
              ) : (
                <button
                  type="button"
                  className="hx-im__btn hx-im__btn--primary"
                  disabled={busy || pickIds.length === 0}
                  onClick={() => void submitAddMembers()}
                >
                  {t("添加 ({count})", { count: pickIds.length })}
                </button>
              )}
            </div>
          )}
        </aside>

        <section className="hx-im__main">
          {!selConv ? (
            <div className="hx-im__placeholder">{t("选择左侧会话开始聊天")}</div>
          ) : (
            <>
              <div className="hx-im__mainhead">
                <span className="hx-im__mainname">
                  {convTitle(selConv)}
                  {selConv.type === "group" && <em> · {t("{count} 人", { count: selConv.member_count })}</em>}
                  {selConv.type === "direct" && (
                    <em className={convOnline(selConv) ? "on" : "off"}>
                      {" "}
                      · {convOnline(selConv) ? t("在线") : t("离线")}
                    </em>
                  )}
                  {myRole && selConv.type === "group" && <em> · {roleLabel(myRole)}</em>}
                </span>
                <div className="hx-im__headacts">
                  <button
                    type="button"
                    className={showSearch ? "is-active" : ""}
                    onClick={() => setShowSearch((v) => !v)}
                  >
                    {t("搜索")}
                  </button>
                  {selConv.type === "group" && (
                    <>
                      <button
                        type="button"
                        className={panel === "members" ? "is-active" : ""}
                        onClick={() => {
                          setPanel((p) => (p === "members" ? null : "members"));
                          void reloadDetail(selConv.id);
                        }}
                      >
                        {t("成员")}
                      </button>
                      {canManage && selConv.status === "active" && (
                        <button
                          type="button"
                          className={panel === "addMembers" ? "is-active" : ""}
                          onClick={() => {
                            if (panel === "addMembers") {
                              setPickIds([]);
                              setPanel("members");
                              return;
                            }
                            setPickIds([]);
                            setPanel("addMembers");
                            setTab("people");
                          }}
                        >
                          {t("加人")}
                        </button>
                      )}
                      {canManage && selConv.status === "active" && (
                        <button
                          type="button"
                          className={renaming ? "is-active" : ""}
                          onClick={() => (renaming ? setRenaming(false) : openRename())}
                        >
                          {t("改名")}
                        </button>
                      )}
                      {/* 群主不能退群，只能解散；管理员/成员可退群；管理员不能解散 */}
                      {selConv.status === "active" && !isOwner && (
                        <button type="button" onClick={() => void doLeave()}>
                          {t("退群")}
                        </button>
                      )}
                      {isOwner && selConv.status === "active" && (
                        <button type="button" className="is-danger" onClick={() => void doDissolve()}>
                          {t("解散")}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {renaming && selConv.type === "group" && (
                <div className="hx-im__search">
                  <input
                    value={renameDraft}
                    placeholder={t("输入新的群名称（最多 {max} 字）", { max: GROUP_TITLE_MAX })}
                    maxLength={GROUP_TITLE_MAX}
                    autoFocus
                    onChange={(e) => setRenameDraft(e.target.value.slice(0, GROUP_TITLE_MAX))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void submitRename();
                      if (e.key === "Escape") setRenaming(false);
                    }}
                  />
                  <span className="hx-im__cnt" style={{ alignSelf: "center" }}>
                    {renameDraft.trim().length}/{GROUP_TITLE_MAX}
                  </span>
                  <button type="button" disabled={busy || !renameDraft.trim()} onClick={() => void submitRename()}>
                    {t("保存")}
                  </button>
                  <button type="button" className="is-ghost" onClick={() => setRenaming(false)}>
                    {t("取消")}
                  </button>
                </div>
              )}

              {showSearch && (
                <div className="hx-im__search">
                  <input
                    value={searchInput}
                    placeholder={t("搜索历史消息")}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") applySearch();
                    }}
                  />
                  <button type="button" onClick={applySearch}>
                    {t("查找")}
                  </button>
                  {searchQ && (
                    <button type="button" className="is-ghost" onClick={clearSearch}>
                      {t("清除")}
                    </button>
                  )}
                </div>
              )}

              <div className="hx-im__chatwrap">
                <div className="hx-im__stream" ref={streamRef} onScroll={onStreamScroll}>
                  {hasMore && messages.length > 0 && (
                    <button
                      type="button"
                      className="hx-im__loadmore"
                      disabled={loadingOlder}
                      onClick={() => void loadOlder()}
                    >
                      {loadingOlder ? t("加载中…") : t("加载更早消息")}
                    </button>
                  )}
                  {messages.length === 0 && (
                    <div className="hx-im__empty-stream">{searchQ ? t("没有匹配的消息") : t("暂无消息，打个招呼吧")}</div>
                  )}
                  {messages.map((m) => {
                    const mine = m.sender_id === user.user_id;
                    const showRecall = mine && canRecallOwn(m);
                    const showModDelete = !mine && canManage && !m.deleted;
                    return (
                      <div key={m.id} className={`hx-im__msg ${mine ? "is-mine" : ""}`}>
                        {!mine && selConv.type === "group" && (
                          <span className="hx-im__sender">{nameOf(m.sender_id)}</span>
                        )}
                        <div className="hx-im__bubble">
                          {m.deleted ? (
                            <span className="hx-im__deleted">{t("已撤回")}</span>
                          ) : (
                            <>
                              {m.attachment && (
                                <ImAttachmentView message={m} onPreview={(kind, url, name) => setPreview({ kind, url, name })} />
                              )}
                              {m.body && (!m.attachment || m.body !== m.attachment.file_name) && (
                                <span className="hx-im__text">{m.body}</span>
                              )}
                              {m.edited && <span className="hx-im__edited">{t("已编辑")}</span>}
                            </>
                          )}
                        </div>
                        <span className="hx-im__time">{formatTime(m.created_at)}</span>
                        {!m.deleted && showRecall && (
                          <span className="hx-im__acts">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                void doRecallOwn(m);
                              }}
                            >
                              {t("撤回")}
                            </button>
                          </span>
                        )}
                        {!m.deleted && showModDelete && (
                          <span className="hx-im__acts is-mod">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                void doDeleteOthers(m);
                              }}
                            >
                              {t("删除")}
                            </button>
                          </span>
                        )}
                      </div>
                    );
                  })}
                  {typingBy && (
                    <div className="hx-im__typing">{t("{name} 正在输入…", { name: nameOf(typingBy) })}</div>
                  )}
                </div>

                {panel === "members" && detail && (
                  <aside className="hx-im__members">
                    <header>
                      <strong>{t("成员 ({count})", { count: detail.members.length })}</strong>
                      <button type="button" className="is-ghost" onClick={() => setPanel(null)}>
                        {t("关闭")}
                      </button>
                    </header>
                    {isOwner && selConv.status === "active" && (
                      <p className="hx-im__members-tip">{t("可设管理员；转让群主仅限管理员。")}</p>
                    )}
                    <ul>
                      {detail.members.map((m) => (
                        <li key={m.user_id}>
                          <span className="hx-im__avatar">
                            {(m.username ?? "?").slice(0, 1)}
                            {presence[m.user_id] && <i className="hx-im__dot" />}
                          </span>
                          <span className="hx-im__conv-main">
                            <span className="hx-im__conv-name">
                              {m.username ?? m.user_id.slice(0, 6)}
                              {m.user_id === user.user_id ? t("（我）") : ""}
                            </span>
                            <span className="hx-im__conv-sub">{roleLabel(m.role)}</span>
                          </span>
                          {selConv.status === "active" && m.user_id !== user.user_id && (
                            <span className="hx-im__member-acts">
                              {isOwner && m.role === "member" && (
                                <button
                                  type="button"
                                  className="hx-im__chip hx-im__chip--accent"
                                  disabled={busy}
                                  onClick={() => void doSetRole(m.user_id, "admin")}
                                >
                                  {t("设管理员")}
                                </button>
                              )}
                              {isOwner && m.role === "admin" && (
                                <>
                                  <button
                                    type="button"
                                    className="hx-im__chip hx-im__chip--warn"
                                    disabled={busy}
                                    onClick={() => void doTransfer(m.user_id)}
                                  >
                                    {t("转让群主")}
                                  </button>
                                  <button
                                    type="button"
                                    className="hx-im__chip"
                                    disabled={busy}
                                    onClick={() => void doSetRole(m.user_id, "member")}
                                  >
                                    {t("取消管理")}
                                  </button>
                                </>
                              )}
                              {canRemoveMember(m.role) && (
                                <button
                                  type="button"
                                  className="hx-im__chip hx-im__chip--danger"
                                  disabled={busy}
                                  onClick={() => void doRemoveMember(m.user_id)}
                                >
                                  {t("移出")}
                                </button>
                              )}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </aside>
                )}
              </div>

              <div className="hx-im__composer-wrap">
                <div className="hx-im__attach-tools">
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={() => onPickFile(imageInputRef.current)}
                  />
                  <input
                    ref={videoInputRef}
                    type="file"
                    accept="video/*"
                    hidden
                    onChange={() => onPickFile(videoInputRef.current)}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    hidden
                    onChange={() => onPickFile(fileInputRef.current)}
                  />
                  <button
                    type="button"
                    className="hx-im__attach-btn"
                    disabled={chatLocked}
                    onClick={() => imageInputRef.current?.click()}
                  >
                    {t("图片")}
                  </button>
                  <button
                    type="button"
                    className="hx-im__attach-btn"
                    disabled={chatLocked}
                    onClick={() => videoInputRef.current?.click()}
                  >
                    {t("视频")}
                  </button>
                  <button
                    type="button"
                    className="hx-im__attach-btn"
                    disabled={chatLocked}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {t("文件")}
                  </button>
                  {uploading && <span className="hx-im__attach-uploading">{t("上传发送中…")}</span>}
                </div>
                <div className="hx-im__composer">
                  <textarea
                    key={`composer-${selId ?? "none"}-${inputEpoch}`}
                    value={composer}
                    placeholder={
                      chatStatus === "dissolved"
                        ? t("群已解散，无法发送")
                        : t("输入消息，Enter 发送；也可先写说明再点图片/视频/文件")
                    }
                    disabled={chatLocked}
                    onChange={(e) => onComposerChange(e.target.value)}
                    onCompositionStart={() => {
                      composing.current = true;
                    }}
                    onCompositionEnd={() => {
                      composing.current = false;
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !composing.current && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void doSend();
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={!composer.trim() || chatLocked}
                    onClick={() => void doSend()}
                  >
                    {t("发送")}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {preview && (
        <div className="hx-im__lightbox" onClick={() => setPreview(null)} role="presentation">
          <div className="hx-im__lightbox-inner" onClick={(e) => e.stopPropagation()} role="dialog">
            <header>
              <strong>{preview.name}</strong>
              <button type="button" onClick={() => setPreview(null)}>
                {t("关闭")}
              </button>
            </header>
            {preview.kind === "image" ? (
              <img src={preview.url} alt={preview.name} />
            ) : (
              <video src={preview.url} controls autoPlay />
            )}
          </div>
        </div>
      )}

      <Modal
        open={Boolean(confirmDlg)}
        title={confirmDlg?.title ?? t("确认")}
        onClose={() => {
          setConfirmDlg(null);
          recoverInputs();
        }}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setConfirmDlg(null);
                recoverInputs();
              }}
            >
              {t("取消")}
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => {
                const run = confirmDlg?.onConfirm;
                setConfirmDlg(null);
                if (run) void Promise.resolve(run()).finally(() => recoverInputs());
              }}
            >
              {confirmDlg?.confirmLabel ?? t("确认")}
            </Button>
          </span>
        }
      >
        <p style={{ margin: 0 }}>{confirmDlg?.body}</p>
      </Modal>
    </div>
  );
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch {
    return "";
  }
}
