import { useEffect, useMemo, useRef, useState, type SelectHTMLAttributes } from "react";

export interface SelectOption { value: string; label: string; }
export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "className" | "children"> {
  label?: string;
  options: SelectOption[];
  /** 打开菜单后可输入过滤选项 */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** 未选中时的展示文案（调用方可用 t() 传入） */
  placeholder?: string;
  /** 搜索无结果时的文案 */
  emptyText?: string;
}

/** 自定义下拉，避免原生 select 弹层覆盖其它输入控件。 */
export function Select({
  label,
  options,
  id,
  value,
  defaultValue,
  onChange,
  disabled,
  searchable = false,
  searchPlaceholder = "搜索…",
  placeholder = "请选择",
  emptyText = "无匹配选项"
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const resolvedValue = value ?? defaultValue;
  const selected =
    options.find((o) => o.value === resolvedValue) ??
    (resolvedValue != null && resolvedValue !== ""
      ? { value: String(resolvedValue), label: String(resolvedValue) }
      : null);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    if (searchable) {
      const t = window.setTimeout(() => searchRef.current?.focus(), 0);
      return () => window.clearTimeout(t);
    }
  }, [open, searchable]);

  const choose = (next: string) => {
    const target = { value: next };
    onChange?.({ target, currentTarget: target } as React.ChangeEvent<HTMLSelectElement>);
    setOpen(false);
    setQuery("");
  };

  return (
    <div ref={root} className="hx-select-wrap">
      {label && (
        <label className="hx-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      <button
        id={id}
        type="button"
        className="hx-select"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {selected?.label || placeholder}
        <span className="hx-select__arrow" />
      </button>
      {open && (
        <div className="hx-select__menu" role="listbox">
          {searchable && (
            <div className="hx-select__search">
              <input
                ref={searchRef}
                className="hx-input"
                value={query}
                placeholder={searchPlaceholder}
                onChange={(e) => setQuery(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </div>
          )}
          {filtered.length === 0 ? (
            <div className="hx-select__empty">{emptyText}</div>
          ) : (
            filtered.map((o) => (
              <button
                type="button"
                role="option"
                aria-selected={o.value === value}
                className={`hx-select__option${o.value === value ? " hx-select__option--selected" : ""}`}
                key={o.value}
                onClick={() => choose(o.value)}
              >
                {o.label}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
