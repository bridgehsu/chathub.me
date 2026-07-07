import { PlatformIconButton } from "@hx/ui";
import { platforms } from "@hx/mock-data";
import type { Platform } from "@hx/shared-types";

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

/** Telegram / Instagram 显示「后续接入」，其余占位平台显示「即将上线」。 */
const NOTE: Partial<Record<Platform, string>> = {
  telegram: "后续接入",
  instagram: "后续接入"
};

export interface PlatformRailProps {
  selected: Platform;
  onSelect: (p: Platform) => void;
}

export function PlatformRail({ selected, onSelect }: PlatformRailProps) {
  return (
    <div className="hx-rail">
      {platforms.map((p) => (
        <PlatformIconButton
          key={p.key}
          label={p.label}
          glyph={GLYPH[p.key]}
          active={p.status === "active" && selected === p.key}
          placeholder={p.status === "placeholder"}
          note={NOTE[p.key] ?? "即将上线"}
          onClick={() => p.status === "active" && onSelect(p.key)}
        />
      ))}
    </div>
  );
}
