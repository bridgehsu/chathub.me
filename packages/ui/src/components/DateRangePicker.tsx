import { useEffect, useMemo, useRef, useState, type ChangeEventHandler } from "react";
import { IconCalendar } from "./icons";

export interface DateRangePickerProps {
  start: string;
  end: string;
  onStartChange: ChangeEventHandler<HTMLInputElement>;
  onEndChange: ChangeEventHandler<HTMLInputElement>;
  label?: string;
  disabled?: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");
const datePart = (value: string) => value.slice(0, 10);
const timePart = (value: string) => value.slice(11, 16) || "00:00";
const emit = (onChange: ChangeEventHandler<HTMLInputElement>, value: string) => onChange({ target: { value }, currentTarget: { value } } as React.ChangeEvent<HTMLInputElement>);

/** 不依赖浏览器原生弹层的深色日期时间范围选择器。 */
export function DateRangePicker({ start, end, onStartChange, onEndChange, label = "时间范围", disabled }: DateRangePickerProps) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draftStart, setDraftStart] = useState(start);
  const [draftEnd, setDraftEnd] = useState(end);
  const initial = start ? new Date(`${datePart(start)}T00:00`) : new Date();
  const [month, setMonth] = useState(() => new Date(initial.getFullYear(), initial.getMonth(), 1));
  useEffect(() => { const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); }; window.addEventListener("mousedown", close); return () => window.removeEventListener("mousedown", close); }, []);
  const days = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const offset = first.getDay();
    return Array.from({ length: 42 }, (_, index) => { const d = new Date(month.getFullYear(), month.getMonth(), 1 - offset + index); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; });
  }, [month]);
  const openPanel = () => { setDraftStart(start); setDraftEnd(end); const d = start ? new Date(`${datePart(start)}T00:00`) : new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setOpen(true); };
  const choose = (day: string) => {
    if (!datePart(draftStart) || datePart(draftEnd)) { setDraftStart(`${day}T${timePart(draftStart)}`); setDraftEnd(""); return; }
    if (day < datePart(draftStart)) { setDraftEnd(draftStart); setDraftStart(`${day}T${timePart(draftStart)}`); }
    else setDraftEnd(`${day}T${timePart(draftEnd || draftStart)}`);
  };
  const setTime = (kind: "start" | "end", value: string) => { const date = kind === "start" ? datePart(draftStart) : datePart(draftEnd); if (date) (kind === "start" ? setDraftStart : setDraftEnd)(`${date}T${value}`); };
  const apply = () => { emit(onStartChange, draftStart); emit(onEndChange, draftEnd); setOpen(false); };
  const caption = start || end ? `${start ? start.replace("T", " ") : "开始时间"}  —  ${end ? end.replace("T", " ") : "结束时间"}` : "开始时间  —  结束时间";
  return <div className="hx-date-range" ref={root}>
    <button type="button" className="hx-date-range__trigger" onClick={openPanel} disabled={disabled} aria-haspopup="dialog" aria-expanded={open}><IconCalendar size={17} /><span>{label}</span><strong>{caption}</strong></button>
    {open && <div className="hx-date-range__popover" role="dialog" aria-label={label}>
      <div className="hx-date-range__head"><button type="button" onClick={() => setMonth((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))}>‹</button><strong>{month.getFullYear()} 年 {month.getMonth() + 1} 月</strong><button type="button" onClick={() => setMonth((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))}>›</button></div>
      <div className="hx-date-range__week">{["日", "一", "二", "三", "四", "五", "六"].map((v) => <span key={v}>{v}</span>)}</div>
      <div className="hx-date-range__days">{days.map((day) => { const inMonth = new Date(`${day}T00:00`).getMonth() === month.getMonth(); const selected = day === datePart(draftStart) || day === datePart(draftEnd); const between = datePart(draftStart) && datePart(draftEnd) && day > datePart(draftStart) && day < datePart(draftEnd); return <button type="button" key={day} onClick={() => choose(day)} className={`${!inMonth ? "is-outside" : ""} ${selected ? "is-selected" : ""} ${between ? "is-between" : ""}`}>{Number(day.slice(-2))}</button>; })}</div>
      <div className="hx-date-range__times"><label>开始 <input type="time" value={timePart(draftStart)} onChange={(e) => setTime("start", e.target.value)} disabled={!draftStart} /></label><label>结束 <input type="time" value={timePart(draftEnd)} onChange={(e) => setTime("end", e.target.value)} disabled={!draftEnd} /></label></div>
      <div className="hx-date-range__actions"><button type="button" onClick={() => { setDraftStart(""); setDraftEnd(""); }}>清空</button><span /><button type="button" onClick={() => setOpen(false)}>取消</button><button type="button" className="is-primary" onClick={apply}>确定</button></div>
    </div>}
  </div>;
}
