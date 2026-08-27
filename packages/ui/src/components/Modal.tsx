import { useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface ModalProps {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  /** Applied to the dialog panel (e.g. taller export modals). */
  style?: CSSProperties;
  /** 隐藏右上角关闭按钮。 */
  hideCloseButton?: boolean;
  /** 点击遮罩关闭；默认 true。 */
  closeOnBackdropClick?: boolean;
  /** 按 Escape 关闭；默认 true。 */
  closeOnEscape?: boolean;
}

export function Modal({
  open,
  title,
  onClose,
  footer,
  children,
  style,
  hideCloseButton = false,
  closeOnBackdropClick = true,
  closeOnEscape = true
}: ModalProps) {
  const [portalReady, setPortalReady] = useState(false);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, closeOnEscape]);

  const onBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!closeOnBackdropClick) return;
    if (e.target !== e.currentTarget) return;
    onClose();
  };

  if (!open || !portalReady) return null;

  return createPortal(
    <div className="hx-overlay hx-overlay--center" onClick={onBackdropClick}>
      <div
        className="hx-modal"
        role="dialog"
        aria-modal="true"
        style={style}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hx-modal__header">
          <span>{title}</span>
          {hideCloseButton ? null : (
            <button type="button" className="hx-iconbtn" aria-label="关闭" onClick={onClose}>
              ✕
            </button>
          )}
        </div>
        <div className="hx-modal__body">{children}</div>
        {footer && <div className="hx-modal__footer">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}
