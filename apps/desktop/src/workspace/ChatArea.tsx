import { Textarea, Badge, EmptyState, Tooltip, Button } from "@hx/ui";
import { conversationItems, conversationBubbles, defaultTranslationSettings } from "@hx/mock-data";
import { ChatBubble } from "./ChatBubble";

export interface ChatAreaProps {
  conversationId: string;
  envId: string;
  envLoggedOut: boolean;
  composer: string;
  onComposer: (v: string) => void;
  onEnter: () => void;
  onOpenTts?: () => void;
  onOpenVoiceSample?: () => void;
  ttsAvailable?: boolean;
}

/** 外语预览：mock，不接真实翻译 API（MVP 3 才接入）。 */
const mockPreview = (zh: string): string => (zh.trim() ? `[EN · mock] ${zh}` : "");

export function ChatArea({ conversationId, envId, envLoggedOut, composer, onComposer, onEnter, onOpenTts, onOpenVoiceSample, ttsAvailable }: ChatAreaProps) {
  const conv = conversationItems.find((c) => c.id === conversationId && c.envId === envId);
  const ts = defaultTranslationSettings;

  if (envLoggedOut) {
    return (
      <div className="hx-chat">
        <div className="hx-state-fill">
          <EmptyState title="环境未登录" description="该会话环境尚未登录，请先扫码登录（MVP 2 接入真实 WebView，当前为 mock）" />
        </div>
      </div>
    );
  }
  if (!conv) {
    return (
      <div className="hx-chat">
        <div className="hx-state-fill">
          <EmptyState title="选择一个会话" description="从中间列表选择会话开始（mock）" />
        </div>
      </div>
    );
  }

  const bubbles = conversationBubbles[conversationId] ?? [];
  const preview = mockPreview(composer);

  return (
    <div className="hx-chat">
      <div className="hx-chat__header">
        <div className="hx-chat__peer">
          <span className="hx-conv__avatar" aria-hidden>{conv.avatar}</span>
          <div>
            <div style={{ fontWeight: "var(--hx-fw-semibold)" }}>{conv.peerName}</div>
            <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)", display: "flex", gap: "var(--hx-space-1)" }}>
              <Badge tone="info">WhatsApp</Badge>
              <Tooltip content="MVP 1 演示：无真实 WebView · 无真实发送 · 无真实翻译 API"><Badge tone="neutral">MVP 1 演示</Badge></Tooltip>
            </div>
          </div>
        </div>
        <div className="hx-chat__langbar">
          <span className="hx-lang-pill">发送 <b>{ts.sendLang}</b></span>
          <span className="hx-lang-pill">接收 <b>{ts.recvLang}</b></span>
          <span className="hx-lang-pill">通道 <b>{ts.channel}</b></span>
        </div>
      </div>

      <div className="hx-chat__msgs">
        {bubbles.map((b) => (
          <ChatBubble key={b.id} bubble={b} />
        ))}
      </div>

      <div className="hx-composer">
        {preview && <div className="hx-preview-bar">外语预览（mock）：{preview}</div>}
        <Textarea
          placeholder="输入中文…（mock，不会真实发送）"
          value={composer}
          onChange={(e) => onComposer(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onEnter();
            }
          }}
        />
        <div className="hx-composer__actions">
          {onOpenTts && (
            <Button variant="secondary" disabled={!ttsAvailable} onClick={onOpenTts}>
              文字转语音
            </Button>
          )}
          {onOpenVoiceSample && (
            <Button variant="secondary" disabled={!ttsAvailable} onClick={onOpenVoiceSample}>
              录制我的声音
            </Button>
          )}
        </div>
        <div className="hx-composer__hint">Enter 将打开确认弹窗 · Esc 取消 · 确认前不会发送</div>
      </div>
    </div>
  );
}
