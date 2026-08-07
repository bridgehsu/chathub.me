import { useEffect, type CSSProperties, type ReactNode } from "react";

export interface ModalProps {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  /** Applied to the dialog panel (e.g. taller export modals). */
  style?: CSSProperties;
}

export function Modal({ open, title, onClose, footer, children, style }: ModalProps) {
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
    <div className="hx-overlay hx-overlay--center" onClick={onClose}>
      <div
        className="hx-modal"
        role="dialog"
        aria-modal="true"
        style={style}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hx-modal__header">
          <span>{title}</span>
          <button className="hx-iconbtn" aria-label="关闭" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="hx-modal__body">{children}</div>
        {footer && <div className="hx-modal__footer">{footer}</div>}
      </div>
    </div>
  );
}
