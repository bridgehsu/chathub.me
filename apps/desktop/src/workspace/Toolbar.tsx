import { t } from "../i18n/t";
import type { ComponentType } from "react";
import {
  IconExpand, IconProxy, IconTranslate, IconProfile, IconMic,
  IconSession, IconBroadcast, IconMaterial, IconAi
} from "@hx/ui";
import type { ToolPanel } from "../state/useWorkspace";
import type { Role } from "../api/types";
import { desktopCapabilities } from "../auth/rbac";

type IconC = ComponentType<{ size?: number }>;
type Tool =
  | { key: string; label: string; Icon: IconC; kind: "placeholder" }
  | { key: "expand"; label: string; Icon: IconC; kind: "expand" }
  | { key: "proxy"; label: string; Icon: IconC; kind: "proxy" }
  | { key: "tts"; label: string; Icon: IconC; kind: "tts" }
  | { key: ToolPanel; label: string; Icon: IconC; kind: "panel" }
  | { kind: "divider" };

/** label 存中文源文，渲染时再 t()，以便切换语言生效。 */
const TOOLS: Tool[] = [
  { key: "expand", label: "展开", Icon: IconExpand, kind: "expand" },
  { key: "proxy", label: "代理", Icon: IconProxy, kind: "proxy" },
  { kind: "divider" },
  { key: "translation", label: "翻译", Icon: IconTranslate, kind: "panel" },
  { key: "profile", label: "画像", Icon: IconProfile, kind: "panel" },
  { key: "tts", label: "文字转语音", Icon: IconMic, kind: "tts" },
  { key: "session", label: "会话", Icon: IconSession, kind: "panel" },
  { key: "ai", label: "AI 助手", Icon: IconAi, kind: "panel" },
  { kind: "divider" },
  { key: "mass", label: "群发", Icon: IconBroadcast, kind: "placeholder" },
  { key: "material", label: "素材", Icon: IconMaterial, kind: "panel" }
];

export interface ToolbarProps {
  activePanel: ToolPanel | null;
  role: Role;
  waExpanded?: boolean;
  onToggleExpand?: () => void;
  onOpen: (p: ToolPanel) => void;
  /** 打开当前会话的代理配置（复用 SessionConfigModal） */
  onOpenProxy?: () => void;
  proxyDisabledReason?: string;
  onOpenTts?: () => void;
  ttsDisabledReason?: string;
  onPermissionDenied: (reasonCode: string) => Promise<void>;
  onOpenInternalChat: () => void;
}

export function Toolbar({
  activePanel,
  role,
  waExpanded = false,
  onToggleExpand,
  onOpen,
  onOpenProxy,
  proxyDisabledReason,
  onOpenTts,
  ttsDisabledReason,
  onPermissionDenied,
  onOpenInternalChat
}: ToolbarProps) {
  const caps = desktopCapabilities(role);
  return (
    <div className="hx-toolbar">
      {caps.canManageDlpRules && (
        <button className="hx-tool hx-tool--placeholder" disabled title={t("DLP 规则管理请在 Admin Web 操作")}>
          <span className="hx-tool__glyph"><IconMaterial size={18} /></span>
          {t("DLP规则")}
        </button>
      )}
      {TOOLS.map((tool, i) => {
        if (tool.kind === "divider") return <div key={`d${i}`} className="hx-toolbar__divider" />;
        const Icon = tool.Icon;
        const label = t(tool.label);
        if (tool.kind === "expand") {
          return (
            <button
              key={tool.key}
              type="button"
              className={["hx-tool", waExpanded ? "hx-tool--active" : ""].filter(Boolean).join(" ")}
              onClick={() => onToggleExpand?.()}
              title={waExpanded ? t("退出全屏（Esc / 再次点击）") : t("整个桌面端全屏")}
            >
              <span className="hx-tool__glyph"><Icon size={18} /></span>
              {waExpanded ? t("收起") : label}
            </button>
          );
        }
        if (tool.kind === "proxy") {
          const disabled = Boolean(proxyDisabledReason) || !onOpenProxy;
          return (
            <button
              key={tool.key}
              type="button"
              className={["hx-tool", disabled ? "hx-tool--placeholder" : ""].filter(Boolean).join(" ")}
              disabled={disabled}
              onClick={() => onOpenProxy?.()}
              title={proxyDisabledReason || t("配置当前会话代理")}
            >
              <span className="hx-tool__glyph"><Icon size={18} /></span>
              {label}
            </button>
          );
        }
        if (tool.kind === "tts") {
          const disabled = Boolean(ttsDisabledReason) || !onOpenTts;
          return (
            <button
              key={tool.key}
              type="button"
              className={["hx-tool", disabled ? "hx-tool--placeholder" : ""].filter(Boolean).join(" ")}
              disabled={disabled}
              onClick={() => onOpenTts?.()}
              title={ttsDisabledReason || label}
            >
              <span className="hx-tool__glyph"><Icon size={18} /></span>
              {label}
            </button>
          );
        }
        if (tool.kind === "placeholder") {
          return (
            <button key={tool.key} className="hx-tool hx-tool--placeholder" disabled title={`${label}${t("（即将上线）")}`}>
              <span className="hx-tool__glyph"><Icon size={18} /></span>
              {label}
            </button>
          );
        }
        return (
          <button
            key={tool.key}
            className={["hx-tool", activePanel === tool.key ? "hx-tool--active" : ""].filter(Boolean).join(" ")}
            onClick={() => {
              if (tool.key === "ai" && role === "Agent") {
                void onPermissionDenied("AGENT_AI_PANEL_DENIED");
                return;
              }
              onOpen(tool.key);
            }}
            title={label}
          >
            <span className="hx-tool__glyph"><Icon size={18} /></span>
            {label}
          </button>
        );
      })}
      <div className="hx-toolbar__divider" />
      <button className="hx-tool" onClick={onOpenInternalChat} title={t("内部聊天（员工）")}>
        <span className="hx-tool__glyph"><IconSession size={18} /></span>
        {t("内聊")}
      </button>
    </div>
  );
}
