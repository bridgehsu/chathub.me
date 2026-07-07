import type { ReactNode } from "react";

export interface TabItem {
  key: string;
  label: string;
  disabled?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange?: (key: string) => void;
  children?: ReactNode;
}

export function Tabs({ items, value, onChange, children }: TabsProps) {
  return (
    <div>
      <div className="hx-tabs" role="tablist">
        {items.map((item) => (
          <button
            key={item.key}
            role="tab"
            aria-selected={item.key === value}
            disabled={item.disabled}
            className={["hx-tab", item.key === value ? "hx-tab--selected" : ""]
              .filter(Boolean)
              .join(" ")}
            onClick={() => onChange?.(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}
