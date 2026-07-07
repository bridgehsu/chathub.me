import { useEffect, type ReactNode } from "react";

export interface DrawerProps {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

export function Drawer({ open, title, onClose, children }: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="hx-overlay hx-overlay--right" onClick={onClose}>
      <aside className="hx-drawer" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="hx-drawer__header">
          <span>{title}</span>
          <button className="hx-iconbtn" aria-label="关闭" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="hx-drawer__body">{children}</div>
      </aside>
    </div>
  );
}
