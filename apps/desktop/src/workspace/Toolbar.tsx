import type { ComponentType } from "react";
import {
  IconExpand, IconProxy, IconTranslate, IconProfile,
  IconSession, IconBroadcast, IconMaterial, IconAi
} from "@hx/ui";
import type { ToolPanel } from "../state/useWorkspace";
import type { Role } from "../api/types";
import { desktopCapabilities } from "../auth/rbac";

type IconC = ComponentType<{ size?: number }>;
type Tool =
  | { key: string; label: string; Icon: IconC; kind: "placeholder" }
  | { key: "expand"; label: string; Icon: IconC; kind: "expand" }
  | { key: ToolPanel; label: string; Icon: IconC; kind: "panel" }
  | { kind: "divider" };

const TOOLS: Tool[] = [
  { key: "expand", label: "展开", Icon: IconExpand, kind: "expand" },
  { key: "proxy", label: "代理", Icon: IconProxy, kind: "placeholder" },
  { kind: "divider" },
  { key: "translation", label: "翻译", Icon: IconTranslate, kind: "panel" },
  { key: "profile", label: "画像", Icon: IconProfile, kind: "panel" },
  { key: "session", label: "会话", Icon: IconSession, kind: "panel" },
  { key: "ai", label: "AI 助手", Icon: IconAi, kind: "panel" },
  { kind: "divider" },
  { key: "mass", label: "群发", Icon: IconBroadcast, kind: "placeholder" },
  { key: "material", label: "素材", Icon: IconMaterial, kind: "panel" }
];

export interface ToolbarProps {
  activePanel: ToolPanel | null;
  role: Role;
  windowFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onOpen: (p: ToolPanel) => void;
  onPermissionDenied: (reasonCode: string) => Promise<void>;
  onOpenInternalChat: () => void;
}

export function Toolbar({
  activePanel,
  role,
  windowFullscreen = false,
  onToggleFullscreen,
  onOpen,
  onPermissionDenied,
  onOpenInternalChat
}: ToolbarProps) {
  const caps = desktopCapabilities(role);
  return (
    <div className="hx-toolbar">
      {caps.canManageDlpRules && (
        <button className="hx-tool hx-tool--placeholder" disabled title="DLP 规则管理请在 Admin Web 操作">
          <span className="hx-tool__glyph"><IconMaterial size={18} /></span>
          DLP规则
        </button>
      )}
      {TOOLS.map((t, i) => {
        if (t.kind === "divider") return <div key={`d${i}`} className="hx-toolbar__divider" />;
        const Icon = t.Icon;
        if (t.kind === "expand") {
          return (
            <button
              key={t.key}
              type="button"
              className={["hx-tool", windowFullscreen ? "hx-tool--active" : ""].filter(Boolean).join(" ")}
              onClick={() => onToggleFullscreen?.()}
              disabled={!onToggleFullscreen}
              title={windowFullscreen ? "退出全屏（Esc）" : "桌面全屏（保留侧栏与顶栏）"}
            >
              <span className="hx-tool__glyph"><Icon size={18} /></span>
              {windowFullscreen ? "收起" : t.label}
            </button>
          );
        }
        if (t.kind === "placeholder") {
          return (
            <button key={t.key} className="hx-tool hx-tool--placeholder" disabled title={`${t.label}（即将上线）`}>
              <span className="hx-tool__glyph"><Icon size={18} /></span>
              {t.label}
            </button>
          );
        }
        return (
          <button
            key={t.key}
            className={["hx-tool", activePanel === t.key ? "hx-tool--active" : ""].filter(Boolean).join(" ")}
            onClick={() => {
              if (t.key === "ai" && role === "Agent") {
                void onPermissionDenied("AGENT_AI_PANEL_DENIED");
                return;
              }
              onOpen(t.key);
            }}
            title={t.label}
          >
            <span className="hx-tool__glyph"><Icon size={18} /></span>
            {t.label}
          </button>
        );
      })}
      <div className="hx-toolbar__divider" />
      <button className="hx-tool" onClick={onOpenInternalChat} title="内部聊天（员工）">
        <span className="hx-tool__glyph"><IconSession size={18} /></span>
        内聊
      </button>
    </div>
  );
}
