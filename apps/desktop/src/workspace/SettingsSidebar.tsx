import { useEffect, useState } from "react";
import { CHROME_THEMES, type ChromeThemeId } from "../theme/chromeThemes";
import { getChromeTheme, setChromeTheme, subscribeChromeTheme } from "../theme/chromeThemePreference";

type SettingsView = "list" | "theme";

export interface SettingsSidebarProps {
  onBack: () => void;
}

function ThemePreviewCard({
  label,
  topBar,
  sidebar,
  selected,
  onSelect
}: {
  label: string;
  topBar: string;
  sidebar: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={selected ? "hx-chrome-theme-card is-active" : "hx-chrome-theme-card"}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="hx-chrome-theme-card__preview" aria-hidden>
        <span className="hx-chrome-theme-card__top" style={{ background: topBar }} />
        <span className="hx-chrome-theme-card__body">
          <span className="hx-chrome-theme-card__rail" style={{ background: sidebar }} />
          <span className="hx-chrome-theme-card__side" style={{ background: sidebar }} />
          <span className="hx-chrome-theme-card__chat" />
        </span>
      </span>
      <span className="hx-chrome-theme-card__label">{label}</span>
      {selected ? <span className="hx-chrome-theme-card__check" aria-hidden>✓</span> : null}
    </button>
  );
}

/** 会话环境栏内的设置列表（替代弹窗）。 */
export function SettingsSidebar({ onBack }: SettingsSidebarProps) {
  const [view, setView] = useState<SettingsView>("list");
  const [activeId, setActiveId] = useState<ChromeThemeId>(() => getChromeTheme().id);

  useEffect(() => subscribeChromeTheme((scheme) => setActiveId(scheme.id)), []);

  const chooseTheme = (id: ChromeThemeId) => {
    setChromeTheme(id);
    setActiveId(id);
  };

  if (view === "theme") {
    return (
      <div className="hx-env hx-settings hx-chrome-sidebar">
        <div className="hx-env__head">
          <button type="button" className="hx-env__collapse-btn" onClick={() => setView("list")}>
            <span className="hx-env__collapse-chevron" aria-hidden>
              ‹
            </span>
            <span>设置</span>
          </button>
        </div>
        <div className="hx-settings__section-title">外观主题</div>
        <p className="hx-settings__hint">仅更改顶栏、侧栏与右侧抽屉配色，聊天界面保持原样。</p>
        <div className="hx-settings__section-title">UI 配色</div>
        <div className="hx-chrome-theme-grid">
          {CHROME_THEMES.slice(0, 5).map((scheme) => (
            <ThemePreviewCard
              key={scheme.id}
              label={scheme.label}
              topBar={scheme.topBar}
              sidebar={scheme.sidebar}
              selected={activeId === scheme.id}
              onSelect={() => chooseTheme(scheme.id)}
            />
          ))}
        </div>
        <div className="hx-settings__section-title">商务配色</div>
        <div className="hx-chrome-theme-grid">
          {CHROME_THEMES.slice(5).map((scheme) => (
            <ThemePreviewCard
              key={scheme.id}
              label={scheme.label}
              topBar={scheme.topBar}
              sidebar={scheme.sidebar}
              selected={activeId === scheme.id}
              onSelect={() => chooseTheme(scheme.id)}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="hx-env hx-settings hx-chrome-sidebar">
      <div className="hx-env__head">
        <span className="hx-settings__head-title">设置</span>
        <button type="button" className="hx-settings__back" onClick={onBack}>
          返回
        </button>
      </div>
      <div className="hx-col-scroll">
        <button type="button" className="hx-settings__item" onClick={() => setView("theme")}>
          <span className="hx-settings__item-label">外观主题</span>
          <span className="hx-settings__item-chevron" aria-hidden>
            ›
          </span>
        </button>
      </div>
    </div>
  );
}
