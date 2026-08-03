import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, StatusDot, Badge, SidebarItem } from "@hx/ui";
import type { DotStatus } from "@hx/ui";
import type { Group, SessionEnv } from "@hx/shared-types";

const loginDot = (s: SessionEnv["loginStatus"]): DotStatus =>
  s === "online" ? "online" : s === "logged_out" ? "error" : "offline";

/** 右键菜单优先出现在鼠标左侧，并尽量限制在会话环境栏内，避免被原生 WhatsApp 层遮挡。 */
function placeCtxMenu(
  anchorX: number,
  anchorY: number,
  width: number,
  height: number,
  sidebarRight?: number
): { left: number; top: number } {
  const pad = 8;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const maxRight = Math.min(vw - pad, sidebarRight != null ? sidebarRight - pad : vw - pad);
  // 默认：菜单右边缘贴着点击点（整体在左侧）
  let left = anchorX - width;
  if (left < pad) left = pad;
  if (left + width > maxRight) left = Math.max(pad, maxRight - width);
  let top = anchorY;
  if (top + height > vh - pad) top = Math.max(pad, vh - height - pad);
  if (top < pad) top = pad;
  return { left, top };
}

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

export function EnvSidebar({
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
}: EnvSidebarProps) {
  const selected = sessionEnvs.find((e) => e.id === selectedEnvId);
  const [ctx, setCtx] = useState<CtxMenu>(null);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renamingEnvId, setRenamingEnvId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const sidebarRight = () => rootRef.current?.getBoundingClientRect().right;

  useEffect(() => {
    if (!ctx) return;
    const onDoc = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setCtx(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCtx(null);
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
    if (next.left !== ctx.left || next.top !== ctx.top) {
      setCtx({ ...ctx, left: next.left, top: next.top });
    }
  }, [ctx]);

  useEffect(() => {
    if (renamingGroupId || renamingEnvId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingGroupId, renamingEnvId]);

  const commitRename = () => {
    const name = renameDraft.trim();
    if (renamingGroupId) {
      if (name) onRenameGroup(renamingGroupId, name);
      setRenamingGroupId(null);
    }
    if (renamingEnvId) {
      if (name) onRenameEnv(renamingEnvId, name);
      setRenamingEnvId(null);
    }
    setRenameDraft("");
  };

  const startRenameGroup = (g: Group) => {
    setCtx(null);
    setRenamingEnvId(null);
    setRenamingGroupId(g.id);
    setRenameDraft(g.name);
  };

  const startRenameEnv = (env: SessionEnv) => {
    setCtx(null);
    setRenamingGroupId(null);
    setRenamingEnvId(env.id);
    setRenameDraft(env.name);
  };

  if (collapsed) {
    return (
      <div className="hx-env hx-env--rail">
        <button
          type="button"
          className="hx-env__rail-expand"
          title="展开会话环境"
          aria-expanded={false}
          onClick={() => onCollapsedChange(false)}
        >
          <span className="hx-env__rail-chevron" aria-hidden>
            ›
          </span>
          <span className="hx-env__rail-label">会话环境</span>
          {selected ? <StatusDot status={loginDot(selected.loginStatus)} label={selected.loginStatus} /> : null}
        </button>
      </div>
    );
  }

  const ctxEnv = ctx?.kind === "env" ? sessionEnvs.find((e) => e.id === ctx.envId) : null;

  return (
    <div className="hx-env" ref={rootRef}>
      <div className="hx-env__head">
        <button
          type="button"
          className="hx-env__collapse-btn"
          title="向左收起"
          aria-expanded={true}
          onClick={() => onCollapsedChange(true)}
        >
          <span className="hx-env__collapse-chevron" aria-hidden>
            ‹
          </span>
          <span>会话环境</span>
        </button>
      </div>
      <div className="hx-env__actions">
        <Button variant="secondary" onClick={onNewGroup}>
          + 新增分组
        </Button>
        <Button variant="primary" onClick={onNewSession}>
          + 新增会话
        </Button>
      </div>
      <div style={{ padding: "0 var(--hx-space-2)" }}>
        <SidebarItem label="聚合会话" icon="✦" />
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
                  title={isCollapsed ? "展开分组" : "收起分组"}
                  aria-expanded={!isCollapsed}
                  onClick={() => onToggleGroupCollapsed(g.id)}
                >
                  <span className="hx-env__group-chevron" aria-hidden>
                    {isCollapsed ? "▸" : "▾"}
                  </span>
                </button>
                {renamingGroupId === g.id ? (
                  <input
                    ref={renameInputRef}
                    className="hx-env__rename-input"
                    value={renameDraft}
                    maxLength={64}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename();
                      if (e.key === "Escape") {
                        setRenamingGroupId(null);
                        setRenameDraft("");
                      }
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="hx-env__group-name"
                    title="双击改名"
                    onDoubleClick={() => startRenameGroup(g)}
                  >
                    {g.name}
                  </button>
                )}
                {g.isDefault ? <Badge tone="neutral">默认</Badge> : null}
                <button
                  type="button"
                  className="hx-env__group-edit"
                  title="重命名分组"
                  onClick={() => startRenameGroup(g)}
                >
                  ✎
                </button>
                {!g.isDefault ? (
                  <button
                    type="button"
                    className="hx-env__group-delete"
                    title="删除分组"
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
                      className={["hx-env__item", e.id === selectedEnvId ? "hx-env__item--selected" : ""]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => onSelectEnv(e.id)}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter" || ev.key === " ") {
                          ev.preventDefault();
                          onSelectEnv(e.id);
                        }
                      }}
                      onContextMenu={(ev) => {
                        ev.preventDefault();
                        const pos = placeCtxMenu(ev.clientX, ev.clientY, 180, 200, sidebarRight());
                        setCtx({
                          kind: "env",
                          x: ev.clientX,
                          y: ev.clientY,
                          left: pos.left,
                          top: pos.top,
                          envId: e.id
                        });
                      }}
                    >
                      {renamingEnvId === e.id ? (
                        <input
                          ref={renameInputRef}
                          className="hx-env__rename-input"
                          value={renameDraft}
                          maxLength={64}
                          onClick={(ev) => ev.stopPropagation()}
                          onChange={(ev) => setRenameDraft(ev.target.value)}
                          onBlur={commitRename}
                          onKeyDown={(ev) => {
                            if (ev.key === "Enter") commitRename();
                            if (ev.key === "Escape") {
                              setRenamingEnvId(null);
                              setRenameDraft("");
                            }
                          }}
                        />
                      ) : (
                        <span className="hx-env__item-name">
                          <StatusDot status={loginDot(e.loginStatus)} label={e.loginStatus} />
                          <span className="hx-env__item-name-text">{e.name}</span>
                          <button
                            type="button"
                            className="hx-env__item-delete"
                            title="删除会话"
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
                        <Badge tone="neutral">代理 off</Badge>
                        <button
                          type="button"
                          className="hx-env__fingerprint-button"
                          title="查看当前环境指纹信息"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onViewFingerprint?.(e.id);
                          }}
                        >
                          <Badge tone={e.fingerprintOn ? "success" : "neutral"}>
                            指纹 {e.fingerprintOn ? "on" : "off"}
                          </Badge>
                        </button>
                        <Badge tone="neutral">@{e.nickname || e.owner}</Badge>
                      </span>
                      <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>
                        最近同步 {e.lastSyncAt || "—"}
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
            <div
              ref={menuRef}
              className="hx-env__ctx"
              style={{ left: ctx.left, top: ctx.top }}
              role="menu"
            >
              <button type="button" className="hx-env__ctx-item" role="menuitem" onClick={() => startRenameEnv(ctxEnv)}>
                重命名环境
              </button>
              {onEditFingerprint ? (
                <button
                  type="button"
                  className="hx-env__ctx-item"
                  role="menuitem"
                  onClick={() => {
                    onEditFingerprint(ctxEnv.id);
                    setCtx(null);
                  }}
                >
                  编辑指纹
                </button>
              ) : null}
              {onViewFingerprint ? (
                <button
                  type="button"
                  className="hx-env__ctx-item"
                  role="menuitem"
                  onClick={() => {
                    onViewFingerprint(ctxEnv.id);
                    setCtx(null);
                  }}
                >
                  查看当前指纹
                </button>
              ) : null}
              <div className="hx-env__ctx-sep" />
              <div className="hx-env__ctx-label">迁移到分组</div>
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="hx-env__ctx-item"
                  role="menuitem"
                  disabled={g.id === ctxEnv.groupId}
                  onClick={() => {
                    onMoveEnv(ctxEnv.id, g.id);
                    setCtx(null);
                  }}
                >
                  {g.name}
                  {g.id === ctxEnv.groupId ? " · 当前" : ""}
                </button>
              ))}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
