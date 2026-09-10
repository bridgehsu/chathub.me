import { t } from "../i18n/t";
import { PlatformIconButton } from "@hx/ui";
import { platforms } from "@hx/mock-data";
import type { Platform } from "@hx/shared-types";
import { ThemeSettings } from "./ThemeSettings";

const GLYPH: Record<Platform, string> = {
  whatsapp: "WA",
  telegram: "TG",
  line: "LN",
  messenger: "MS",
  instagram: "IG",
  facebook: "FB",
  zalo: "ZL",
  chrome: "CR"
};

/** Instagram 等仍占位；Telegram 已启用不再显示「后续接入」。中文源键，渲染时 t()。 */
const NOTE_ZH: Partial<Record<Platform, string>> = {
  instagram: "后续接入"
};

export interface PlatformRailProps {
  selected: Platform;
  onSelect: (p: Platform) => void;
  settingsActive?: boolean;
  onOpenSettings?: () => void;
}

export function PlatformRail({ selected, onSelect, settingsActive = false, onOpenSettings }: PlatformRailProps) {
  return (
    <div className="hx-rail">
      <div className="hx-rail__platforms">
        {platforms.map((p) => (
          <PlatformIconButton
            key={p.key}
            label={p.label}
            glyph={GLYPH[p.key]}
            active={p.status === "active" && selected === p.key}
            placeholder={p.status === "placeholder"}
            note={t(NOTE_ZH[p.key] ?? "即将上线")}
            onClick={() => p.status === "active" && onSelect(p.key)}
          />
        ))}
      </div>
      <ThemeSettings active={settingsActive} onOpen={() => onOpenSettings?.()} />
    </div>
  );
}
