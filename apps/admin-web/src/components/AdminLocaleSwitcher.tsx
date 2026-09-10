import { useEffect, useRef, useState } from "react";
import { getLocale, setLocale, subscribeLocale, type UiLocale } from "../i18n/localePreference.js";
import { t } from "../i18n/t.js";
import { useLocale } from "../i18n/I18nContext.js";

const OPTIONS: { id: UiLocale; labelKey: string }[] = [
  { id: "zh", labelKey: "中文" },
  { id: "en", labelKey: "English" },
];

/** 顶栏语言下拉：中文 / English。 */
export function AdminLocaleSwitcher() {
  useLocale();
  const [open, setOpen] = useState(false);
  const [locale, setLocaleState] = useState<UiLocale>(() => getLocale());
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => subscribeLocale(setLocaleState), []);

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

  const choose = (id: UiLocale) => {
    setLocale(id);
    setLocaleState(id);
    setOpen(false);
  };

  const currentLabel = locale === "zh" ? t("中文") : t("English");

  return (
    <div className="hx-admin-locale" ref={rootRef}>
      <button
        type="button"
        className={open ? "hx-admin-locale__trigger is-open" : "hx-admin-locale__trigger"}
        aria-label={t("语言")}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
      >
        <span>{currentLabel}</span>
        <span className="hx-admin-locale__chevron" aria-hidden>
          ▾
        </span>
      </button>
      {open ? (
        <ul className="hx-admin-locale__menu" role="listbox" aria-label={t("语言")}>
          {OPTIONS.map((opt) => {
            const selected = locale === opt.id;
            return (
              <li key={opt.id} role="option" aria-selected={selected}>
                <button
                  type="button"
                  className={selected ? "hx-admin-locale__option is-active" : "hx-admin-locale__option"}
                  onClick={() => choose(opt.id)}
                >
                  {t(opt.labelKey)}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
