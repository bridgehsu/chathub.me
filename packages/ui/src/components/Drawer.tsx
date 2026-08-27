import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface DrawerProps {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

export function Drawer({ open, title, onClose, children }: DrawerProps) {
  const [portalReady, setPortalReady] = useState(false);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const onBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    onClose();
  };

  if (!open || !portalReady) return null;

  return createPortal(
    <div className="hx-overlay hx-overlay--right" onClick={onBackdropClick}>
      <aside className="hx-drawer" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="hx-drawer__header">
          <span>{title}</span>
          <button type="button" className="hx-iconbtn" aria-label="关闭" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="hx-drawer__body">{children}</div>
      </aside>
    </div>,
    document.body
  );
}
