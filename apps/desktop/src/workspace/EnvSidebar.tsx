import { useState } from "react";
import { Button, StatusDot, Badge, SidebarItem } from "@hx/ui";
import { groups } from "@hx/mock-data";
import type { DotStatus } from "@hx/ui";
import type { SessionEnv } from "@hx/shared-types";

const loginDot = (s: SessionEnv["loginStatus"]): DotStatus =>
  s === "online" ? "online" : s === "logged_out" ? "error" : "offline";

export interface EnvSidebarProps {
  sessionEnvs: SessionEnv[];
  selectedEnvId: string;
  onSelectEnv: (id: string) => void;
  onNewSession: () => void;
}

export function EnvSidebar({ sessionEnvs, selectedEnvId, onSelectEnv, onNewSession }: EnvSidebarProps) {
  const [open, setOpen] = useState(true);
  const selected = sessionEnvs.find((e) => e.id === selectedEnvId);

  return (
    <div className="hx-env">
      <button
        type="button"
        className="hx-env__accordion-trigger"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="hx-env__accordion-title">
          <span className="hx-env__accordion-chevron" aria-hidden>
            {open ? "▼" : "▶"}
          </span>
          会话环境
        </span>
        {!open && selected ? (
          <span className="hx-env__accordion-summary">
            <StatusDot status={loginDot(selected.loginStatus)} label={selected.loginStatus} />
            <span className="hx-page-sub">{selected.name}</span>
          </span>
        ) : (
          <span className="hx-page-sub">{open ? "收起" : "展开"}</span>
        )}
      </button>

      {open ? (
        <div className="hx-env__accordion-panel">
          <div className="hx-env__actions">
            <Button variant="secondary" onClick={() => undefined}>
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
            {groups.map((g) => (
              <div key={g.id}>
                <div className="hx-env__group-title">
                  <span>▾ {g.name}</span>
                  {g.isDefault && <Badge tone="neutral">默认</Badge>}
                </div>
                {sessionEnvs
                  .filter((e) => e.groupId === g.id)
                  .map((e) => (
                    <button
                      key={e.id}
                      className={["hx-env__item", e.id === selectedEnvId ? "hx-env__item--selected" : ""].filter(Boolean).join(" ")}
                      onClick={() => onSelectEnv(e.id)}
                    >
                      <span className="hx-env__item-name">
                        <StatusDot status={loginDot(e.loginStatus)} label={e.loginStatus} />
                        {e.name}
                      </span>
                      <span className="hx-env__item-meta">
                        <Badge tone="info">WhatsApp</Badge>
                        {/* 代理功能开发中：UI 固定展示 off */}
                        <Badge tone="neutral">代理 off</Badge>
                        <Badge tone="neutral">@{e.nickname || e.owner}</Badge>
                      </span>
                      <span style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>
                        最近同步 {e.lastSyncAt || "—"}
                      </span>
                    </button>
                  ))}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
