import { useEffect, useMemo, useRef, useState } from "react";
import { t, useLocale } from "../i18n";

type Props = {
  value?: string;
  onChange: (next: string | undefined) => void;
  "aria-label"?: string;
};

const WEEKDAYS_ZH = ["一", "二", "三", "四", "五", "六", "日"];
const WEEKDAYS_EN = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function parseYmd(value?: string): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

function formatYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

/** 跟随界面语言的日期选择（不用原生 type=date，避免系统中文日历）。值格式 YYYY-MM-DD。 */
export function LocaleDateInput({ value, onChange, "aria-label": ariaLabel }: Props) {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = parseYmd(value);
  const [cursor, setCursor] = useState(() => startOfMonth(selected ?? new Date()));

  useEffect(() => {
    if (selected) setCursor(startOfMonth(selected));
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  const cells = useMemo(() => {
    const first = startOfMonth(cursor);
    // Monday-first
    const mondayOffset = (first.getDay() + 6) % 7;
    const start = new Date(first);
    start.setDate(first.getDate() - mondayOffset);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [cursor]);

  const weekdays = locale === "en" ? WEEKDAYS_EN : WEEKDAYS_ZH;
  const monthLabel =
    locale === "en"
      ? cursor.toLocaleString("en-US", { month: "long", year: "numeric" })
      : `${cursor.getFullYear()}年${cursor.getMonth() + 1}月`;
  const placeholder = locale === "en" ? "YYYY-MM-DD" : t("年/月/日");
  const display = value || "";

  return (
    <div className="hx-locale-date" ref={rootRef}>
      <button
        type="button"
        className="hx-locale-date__trigger"
        aria-label={ariaLabel ?? t("选择日期")}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        <span className={display ? undefined : "hx-locale-date__placeholder"}>{display || placeholder}</span>
        <span className="hx-locale-date__icon" aria-hidden />
      </button>
      {open ? (
        <div className="hx-locale-date__panel" role="dialog">
          <div className="hx-locale-date__nav">
            <button
              type="button"
              className="hx-locale-date__navbtn"
              aria-label={t("上个月")}
              onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
            >
              ‹
            </button>
            <strong>{monthLabel}</strong>
            <button
              type="button"
              className="hx-locale-date__navbtn"
              aria-label={t("下个月")}
              onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
            >
              ›
            </button>
          </div>
          <div className="hx-locale-date__week">
            {weekdays.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="hx-locale-date__grid">
            {cells.map((d, i) => {
              const inMonth = d.getMonth() === cursor.getMonth();
              const ymd = formatYmd(d);
              const isSelected = value === ymd;
              return (
                <button
                  key={`${ymd}-${i}`}
                  type="button"
                  className={[
                    "hx-locale-date__day",
                    inMonth ? "" : "is-muted",
                    isSelected ? "is-selected" : ""
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => {
                    onChange(ymd);
                    setOpen(false);
                  }}
                >
                  {d.getDate()}
                </button>
              );
            })}
          </div>
          <div className="hx-locale-date__foot">
            <button
              type="button"
              className="hx-locale-date__link"
              onClick={() => {
                onChange(formatYmd(new Date()));
                setOpen(false);
              }}
            >
              {t("今天")}
            </button>
            <button
              type="button"
              className="hx-locale-date__link"
              onClick={() => {
                onChange(undefined);
                setOpen(false);
              }}
            >
              {t("清除")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
