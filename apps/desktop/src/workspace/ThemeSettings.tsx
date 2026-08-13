export interface ThemeSettingsProps {
  active?: boolean;
  onOpen: () => void;
}

/** 左下角设置入口：打开会话环境栏内的设置列表。 */
export function ThemeSettings({ active = false, onOpen }: ThemeSettingsProps) {
  return (
    <div className="hx-rail__footer">
      <button
        type="button"
        className={active ? "hx-rail__settings is-open" : "hx-rail__settings"}
        aria-label="设置"
        aria-pressed={active}
        title="设置"
        onClick={onOpen}
      >
        <span className="hx-rail__settings-icon" aria-hidden>
          ⚙
        </span>
        <span className="hx-rail__settings-label">设置</span>
      </button>
    </div>
  );
}
