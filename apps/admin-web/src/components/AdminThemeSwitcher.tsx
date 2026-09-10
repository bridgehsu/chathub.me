import { useEffect, useRef, useState } from "react";
import { ADMIN_THEMES, type AdminThemeId } from "../theme/adminThemes";
import { getAdminTheme, setAdminTheme, subscribeAdminTheme } from "../theme/adminThemePreference";
import { t, useLocale } from "../i18n";

/** 右下角外观主题切换（色卡 5 套）。 */
export function AdminThemeSwitcher() {
  useLocale();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(() => getAdminTheme());
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => subscribeAdminTheme(setActive), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      const root = rootRef.current;
      if (root && !root.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  const choose = (id: AdminThemeId) => {
    setActive(setAdminTheme(id));
  };

  return (
    <div className="hx-admin-theme-switcher" ref={rootRef}>
      {open ? (
        <div className="hx-admin-theme-panel" role="dialog" aria-label={t("外观主题")}>
          <div className="hx-admin-theme-panel__head">
            <span>{t("外观主题")}</span>
            <button
              type="button"
              className="hx-admin-theme-panel__close"
              aria-label={t("关闭")}
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </div>
          <p className="hx-admin-theme-panel__hint">
            {t("切换顶栏与侧栏配色，功能色与正文色阶保持统一。")}
          </p>
          <div className="hx-admin-theme-grid">
            {ADMIN_THEMES.map((scheme) => {
              const selected = active.id === scheme.id;
              return (
                <button
                  key={scheme.id}
                  type="button"
                  className={selected ? "hx-admin-theme-card is-active" : "hx-admin-theme-card"}
                  aria-pressed={selected}
                  onClick={() => choose(scheme.id)}
                >
                  <span className="hx-admin-theme-card__preview" aria-hidden>
                    <span className="hx-admin-theme-card__top" style={{ background: scheme.primary }} />
                    <span className="hx-admin-theme-card__body">
                      <span className="hx-admin-theme-card__side" style={{ background: scheme.secondary }} />
                      <span className="hx-admin-theme-card__main" style={{ background: scheme.xlight }} />
                    </span>
                  </span>
                  <span className="hx-admin-theme-card__label">{t(scheme.label)}</span>
                  {selected ? <span className="hx-admin-theme-card__check" aria-hidden>✓</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      <button
        type="button"
        className={open ? "hx-admin-theme-fab is-open" : "hx-admin-theme-fab"}
        aria-label={t("外观主题")}
        aria-expanded={open}
        title={t("外观主题")}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="hx-admin-theme-fab__swatch" style={{ background: active.primary }} aria-hidden />
        {t("主题")}
      </button>
    </div>
  );
}
