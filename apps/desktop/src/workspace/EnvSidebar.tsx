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
  /** 整栏向左收起（通知外壳改 grid 列宽） */
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}

export function EnvSidebar({
  sessionEnvs,
  selectedEnvId,
  onSelectEnv,
  onNewSession,
  collapsed,
  onCollapsedChange
}: EnvSidebarProps) {
  const selected = sessionEnvs.find((e) => e.id === selectedEnvId);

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

  return (
    <div className="hx-env">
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
  );
}
