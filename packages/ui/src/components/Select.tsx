import { useEffect, useRef, useState, type SelectHTMLAttributes } from "react";

export interface SelectOption { value: string; label: string; }
export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "className" | "children"> { label?: string; options: SelectOption[]; }

/** 自定义下拉，避免原生 select 弹层覆盖其它输入控件。 */
export function Select({ label, options, id, value, onChange, disabled }: SelectProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value) ?? options[0];
  useEffect(() => { const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); }; window.addEventListener("mousedown", close); return () => window.removeEventListener("mousedown", close); }, []);
  const choose = (next: string) => { const target = { value: next }; onChange?.({ target, currentTarget: target } as React.ChangeEvent<HTMLSelectElement>); setOpen(false); };
  return <div ref={root} className="hx-select-wrap">{label && <label className="hx-field-label" htmlFor={id}>{label}</label>}<button id={id} type="button" className="hx-select" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{selected?.label}<span className="hx-select__arrow" /></button>{open && <div className="hx-select__menu" role="listbox">{options.map((o) => <button type="button" role="option" aria-selected={o.value === value} className={`hx-select__option${o.value === value ? " hx-select__option--selected" : ""}`} key={o.value} onClick={() => choose(o.value)}>{o.label}</button>)}</div>}</div>;
}
