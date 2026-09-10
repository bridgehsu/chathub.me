import { t } from "../i18n/t";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Button, StatusDot, Badge, SidebarItem } from "@hx/ui";
import type { DotStatus } from "@hx/ui";
import type { Group, SessionEnv } from "@hx/shared-types";
import { isFptOpen } from "../config/desktopUiConfig";

const loginDot = (s: SessionEnv["loginStatus"]): DotStatus =>
  s === "online" ? "online" : s === "logged_out" ? "error" : "offline";

const cls = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

/** 右键菜单优先出现在鼠标左侧，并尽量限制在会话环境栏内，避免被原生 WhatsApp 层遮挡。 */
const placeCtxMenu = (
  anchorX: number,
  anchorY: number,
  width: number,
  height: number,
  sidebarRight?: number
): { left: number; top: number } => {
  const pad = 8;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const maxRight = Math.min(vw - pad, sidebarRight != null ? sidebarRight - pad : vw - pad);
  let left = Math.max(pad, anchorX - width);
  if (left + width > maxRight) left = Math.max(pad, maxRight - width);
  let top = Math.min(Math.max(pad, anchorY), Math.max(pad, vh - height - pad));
  return { left, top };
};

export interface EnvSidebarProps {
  sessionEnvs: SessionEnv[];
  groups: Group[];
  selectedEnvId: string;
  onSelectEnv: (id: string) => void;
  onNewSession: () => void;
  onNewGroup: () => void;
  onRenameGroup: (groupId: string, name: string) => void;
  onRenameEnv: (envId: string, name: string) => void;
  onMoveEnv: (envId: string, groupId: string) => void;
  onRequestDeleteGroup: (groupId: string) => void;
  onRequestDeleteEnv: (envId: string) => void;
  onEditFingerprint?: (envId: string) => void;
  onViewFingerprint?: (envId: string) => void;
  collapsedGroupIds: Set<string>;
  onToggleGroupCollapsed: (groupId: string) => void;
  /** 整栏向左收起（通知外壳改 grid 列宽） */
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}

type CtxMenu =
  | { kind: "env"; x: number; y: number; left: number; top: number; envId: string }
  | null;

export const EnvSidebar = ({
  sessionEnvs,
  groups,
  selectedEnvId,
  onSelectEnv,
  onNewSession,
  onNewGroup,
  onRenameGroup,
  onRenameEnv,
  onMoveEnv,
  onRequestDeleteGroup,
  onRequestDeleteEnv,
  onEditFingerprint,
  onViewFingerprint,
  collapsedGroupIds,
  onToggleGroupCollapsed,
  collapsed,
  onCollapsedChange
}: EnvSidebarProps) => {
  const selected = sessionEnvs.find((e) => e.id === selectedEnvId);
  const [ctx, setCtx] = useState<CtxMenu>(null);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renamingEnvId, setRenamingEnvId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const sidebarRight = () => rootRef.current?.getBoundingClientRect().right;
  const closeCtx = () => setCtx(null);

  const cancelRename = () => {
    setRenamingGroupId(null);
    setRenamingEnvId(null);
    setRenameDraft("");
  };

  const commitRename = () => {
    const name = renameDraft.trim();
    if (renamingGroupId && name) onRenameGroup(renamingGroupId, name);
    if (renamingEnvId && name) onRenameEnv(renamingEnvId, name);
    cancelRename();
  };

  const startRenameGroup = (g: Group) => {
    closeCtx();
    setRenamingEnvId(null);
    setRenamingGroupId(g.id);
    setRenameDraft(g.name);
  };

  const startRenameEnv = (env: SessionEnv) => {
    closeCtx();
    setRenamingGroupId(null);
    setRenamingEnvId(env.id);
    setRenameDraft(env.name);
  };

  const onRenameKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") commitRename();
    if (e.key === "Escape") cancelRename();
  };

  const openEnvMenu = (ev: MouseEvent, envId: string) => {
    ev.preventDefault();
    const pos = placeCtxMenu(ev.clientX, ev.clientY, 180, 200, sidebarRight());
    setCtx({ kind: "env", x: ev.clientX, y: ev.clientY, left: pos.left, top: pos.top, envId });
  };

  const selectEnvByKey = (ev: KeyboardEvent, envId: string) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    ev.preventDefault();
    onSelectEnv(envId);
  };

  useEffect(() => {
    if (!ctx) return;
    const onDoc = (e: globalThis.MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) closeCtx();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") closeCtx();
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [ctx]);

  // 按实际尺寸把菜单钳到侧栏/视口内，并保持在点击点左侧（不被 WA 原生层盖住）
  useLayoutEffect(() => {
    if (!ctx || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const next = placeCtxMenu(ctx.x, ctx.y, rect.width || 180, rect.height || 160, sidebarRight());
    if (next.left !== ctx.left || next.top !== ctx.top) setCtx({ ...ctx, ...next });
  }, [ctx]);

  useEffect(() => {
    if (!renamingGroupId && !renamingEnvId) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingGroupId, renamingEnvId]);

  if (collapsed) {
    return (
      <div className="hx-env hx-env--rail">
        <button
          type="button"
          className="hx-env__rail-expand"
          title={t("展开会话环境")}
          aria-expanded={false}
          onClick={() => onCollapsedChange(false)}
        >
          <span className="hx-env__rail-chevron" aria-hidden>
            ›
          </span>
          <span className="hx-env__rail-label">{t("会话环境")}</span>
          {selected ? <StatusDot status={loginDot(selected.loginStatus)} label={selected.loginStatus} /> : null}
        </button>
      </div>
    );
  }

  const ctxEnv = ctx?.kind === "env" ? sessionEnvs.find((e) => e.id === ctx.envId) : null;

  const renameInput = (opts?: { stopClick?: boolean }) => (
    <input
      ref={renameInputRef}
      className="hx-env__rename-input"
      value={renameDraft}
      maxLength={64}
      onClick={opts?.stopClick ? (ev) => ev.stopPropagation() : undefined}
      onChange={(ev) => setRenameDraft(ev.target.value)}
      onBlur={commitRename}
      onKeyDown={onRenameKeyDown}
    />
  );

  return (
    <div className="hx-env" ref={rootRef}>
      <div className="hx-env__head">
        <button
          type="button"
          className="hx-env__collapse-btn"
          title={t("向左收起")}
          aria-expanded
          onClick={() => onCollapsedChange(true)}
        >
          <span className="hx-env__collapse-chevron" aria-hidden>
            ‹
          </span>
          <span>{t("会话环境")}</span>
        </button>
      </div>
      <div className="hx-env__actions">
        <Button variant="secondary" onClick={onNewGroup}>
          {t("+ 新增分组")}
        </Button>
        <Button variant="primary" onClick={onNewSession}>
          {t("+ 新增会话")}
        </Button>
      </div>
      <div style={{ padding: "0 var(--hx-space-2)" }}>
        <SidebarItem label={t("聚合会话")} icon="✦" />
      </div>
      <div className="hx-col-scroll">
        {groups.map((g) => {
          const isCollapsed = collapsedGroupIds.has(g.id);
          const envs = sessionEnvs.filter((e) => e.groupId === g.id);
          return (
            <div key={g.id} className="hx-env__group">
              <div className="hx-env__group-title">
                <button
                  type="button"
                  className="hx-env__group-toggle"
                  title={isCollapsed ? t("展开分组") : t("收起分组")}
                  aria-expanded={!isCollapsed}
                  onClick={() => onToggleGroupCollapsed(g.id)}
                >
                  <span className="hx-env__group-chevron" aria-hidden>
                    {isCollapsed ? "▸" : "▾"}
                  </span>
                </button>
                {renamingGroupId === g.id ? (
                  renameInput()
                ) : (
                  <button
                    type="button"
                    className="hx-env__group-name"
                    title={t("双击改名")}
                    onDoubleClick={() => startRenameGroup(g)}
                  >
                    {g.isDefault ? t("默认分组") : g.name}
                  </button>
                )}
                {g.isDefault ? <Badge tone="neutral">{t("默认")}</Badge> : null}
                <button
                  type="button"
                  className="hx-env__group-edit"
                  title={t("重命名分组")}
                  onClick={() => startRenameGroup(g)}
                >
                  ✎
                </button>
                {!g.isDefault ? (
                  <button
                    type="button"
                    className="hx-env__group-delete"
                    title={t("删除分组")}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onRequestDeleteGroup(g.id);
                    }}
                  >
                    🗑
                  </button>
                ) : null}
              </div>
              {!isCollapsed
                ? envs.map((e) => (
                    <div
                      key={e.id}
                      role="button"
                      tabIndex={0}
                      className={cls("hx-env__item", e.id === selectedEnvId && "hx-env__item--selected")}
                      onClick={() => onSelectEnv(e.id)}
                      onKeyDown={(ev) => selectEnvByKey(ev, e.id)}
                      onContextMenu={(ev) => openEnvMenu(ev, e.id)}
                    >
                      {renamingEnvId === e.id ? (
                        renameInput({ stopClick: true })
                      ) : (
                        <span className="hx-env__item-name">
                          <StatusDot status={loginDot(e.loginStatus)} label={e.loginStatus} />
                          <span className="hx-env__item-name-text">{e.name}</span>
                          <button
                            type="button"
                            className="hx-env__item-delete"
                            title={t("删除会话")}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              onRequestDeleteEnv(e.id);
                            }}
                          >
                            🗑
                          </button>
                        </span>
                      )}
                      <span className="hx-env__item-meta">
                        <Badge tone="info">WhatsApp</Badge>
                        <Badge tone={e.proxyOn ? "success" : "neutral"}>
                          {t("代理")} {e.proxyOn ? "on" : "off"}
                        </Badge>
                        {isFptOpen() ? (
                          <button
                            type="button"
                            className="hx-env__fingerprint-button"
                            title={t("查看当前环境指纹信息")}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              onViewFingerprint?.(e.id);
                            }}
                          >
                            <Badge tone={e.fingerprintOn ? "success" : "neutral"}>
                              {t("指纹")} {e.fingerprintOn ? "on" : "off"}
                            </Badge>
                          </button>
                        ) : null}
                        <Badge tone="neutral">@{e.nickname || e.owner}</Badge>
                      </span>
                      <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>
                        {t("最近同步")} {e.lastSyncAt || "—"}
                      </span>
                    </div>
                  ))
                : null}
            </div>
          );
        })}
      </div>

      {ctx && ctxEnv && typeof document !== "undefined"
        ? createPortal(
            <div ref={menuRef} className="hx-env__ctx" style={{ left: ctx.left, top: ctx.top }} role="menu">
              <button type="button" className="hx-env__ctx-item" role="menuitem" onClick={() => startRenameEnv(ctxEnv)}>
                {t("重命名环境")}
              </button>
              {onEditFingerprint ? (
                <button
                  type="button"
                  className="hx-env__ctx-item"
                  role="menuitem"
                  onClick={() => {
                    onEditFingerprint(ctxEnv.id);
                    closeCtx();
                  }}
                >
                  {t("编辑指纹")}
                </button>
              ) : null}
              {onViewFingerprint ? (
                <button
                  type="button"
                  className="hx-env__ctx-item"
                  role="menuitem"
                  onClick={() => {
                    onViewFingerprint(ctxEnv.id);
                    closeCtx();
                  }}
                >
                  {t("查看当前指纹")}
                </button>
              ) : null}
              <div className="hx-env__ctx-sep" />
              <div className="hx-env__ctx-label">{t("迁移到分组")}</div>
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="hx-env__ctx-item"
                  role="menuitem"
                  disabled={g.id === ctxEnv.groupId}
                  onClick={() => {
                    onMoveEnv(ctxEnv.id, g.id);
                    closeCtx();
                  }}
                >
                  {g.isDefault ? t("默认分组") : g.name}
                  {g.id === ctxEnv.groupId ? t(" · 当前") : ""}
                </button>
              ))}
            </div>,
            document.body
          )
        : null}
    </div>
  );
};
