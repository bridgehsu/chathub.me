import { useState } from "react";
import { Button } from "@hx/ui";
import type { MockBubble } from "@hx/shared-types";

/** 三段式静态气泡（脱敏原文 / 分隔线 / 译文）。
 * 红线：MVP 2/3 必须在原 WhatsApp 气泡内部替换内容；禁止 overlay/遮罩/浮层；T2/T3 仅静态样式演示。 */
export function ChatBubble({ bubble }: { bubble: MockBubble }) {
  const isImage = bubble.rawMasked === "[图片]";
  const [ocrMsg, setOcrMsg] = useState<string | null>(null);
  const cls = ["hx-bubble", bubble.direction === "outgoing" ? "hx-bubble--outgoing" : "hx-bubble--incoming"].join(" ");

  if (isImage) {
    return (
      <div className={cls}>
        <div className="hx-bubble__image" aria-hidden>图片消息</div>
        <Button variant="secondary" onClick={() => setOcrMsg("请在 WhatsApp 实机会话中使用图片/语音翻译（需管理端启用 Google OCR/STT）")} style={{ marginTop: "var(--hx-space-2)" }}>
          点击翻译图片
        </Button>
        {ocrMsg && <div className="hx-bubble__meta">{ocrMsg}</div>}
        <div className="hx-bubble__meta">{bubble.time}</div>
      </div>
    );
  }

  return (
    <div className={cls}>
      <div className="hx-bubble__seg-label">原文{bubble.redacted ? " · 已脱敏" : ""}</div>
      <div className="hx-bubble__raw">{bubble.rawMasked}</div>
      <div className="hx-bubble__divider" />
      <div className="hx-bubble__seg-label">译文</div>
      <div className="hx-bubble__translated">{bubble.translated}</div>
      <div className="hx-bubble__meta">
        {bubble.time} {bubble.readState === "read" ? "✓✓" : ""}
      </div>
    </div>
  );
}
