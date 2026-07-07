import { Modal, Button, SafetyNotice } from "@hx/ui";
import { defaultTranslationSettings } from "@hx/mock-data";

export interface TranslateConfirmModalProps {
  open: boolean;
  original: string;
  onCancel: () => void;
  /** MVP 1：仅关闭弹窗，不触发任何发送路径。 */
  onConfirm: () => void;
}

const mockPreview = (zh: string): string => (zh.trim() ? `[EN · mock] ${zh}` : "（无内容）");

export function TranslateConfirmModal({ open, original, onCancel, onConfirm }: TranslateConfirmModalProps) {
  const ts = defaultTranslationSettings;
  return (
    <Modal
      open={open}
      title="确认发送翻译内容"
      onClose={onCancel}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>取消（Esc）</Button>
          <Button variant="primary" onClick={onConfirm}>确认发送</Button>
        </>
      }
    >
      <div className="hx-stack">
        <div className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
          <span className="hx-lang-pill">发送：{ts.sendLang}</span>
          <span className="hx-lang-pill">接收：{ts.recvLang}</span>
        </div>
        <div>
          <div className="hx-field-label">原文（中文）</div>
          <div style={{ background: "var(--hx-bg-space-700)", borderRadius: "var(--hx-radius-md)", padding: "var(--hx-space-2) var(--hx-space-3)" }}>
            {original.trim() || "（无内容）"}
          </div>
        </div>
        <div>
          <div className="hx-field-label">译文（{ts.sendLang}）</div>
          <div style={{ background: "var(--hx-bg-space-700)", borderRadius: "var(--hx-radius-md)", padding: "var(--hx-space-2) var(--hx-space-3)", color: "var(--hx-accent-green-400)" }}>
            {mockPreview(original)}
          </div>
        </div>
        <SafetyNotice>确认前不会发送。T2 中「确认发送」仅关闭弹窗，不触发任何真实发送路径。</SafetyNotice>
      </div>
    </Modal>
  );
}
