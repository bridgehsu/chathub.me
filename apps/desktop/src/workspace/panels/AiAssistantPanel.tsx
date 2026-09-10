import { t } from "../../i18n/t";
import { useState } from "react";
import { Button, Card, SafetyNotice, Skeleton } from "@hx/ui";
import { aiSuggestions, conversationItems } from "@hx/mock-data";

export interface AiAssistantPanelProps {
  conversationId: string;
  onInsert: (text: string) => void;
}

export function AiAssistantPanel({ conversationId, onInsert }: AiAssistantPanelProps) {
  const conv = conversationItems.find((c) => c.id === conversationId);
  const [generating, setGenerating] = useState(false);

  const regenerate = () => {
    setGenerating(true);
    // 仅 UI 加载态演示，不调用真实模型。
    window.setTimeout(() => setGenerating(false), 700);
  };

  return (
    <div className="hx-stack">
      <Card title={t("当前会话摘要")}>
        <div style={{ color: "var(--hx-text-secondary)" }}>
          {t("与 {name} 的会话：客户咨询价格与配送，意向较高（mock 摘要）。", {
            name: conv?.peerName ?? t("客户")
          })}
        </div>
      </Card>

      <SafetyNotice>{t("AI 只生成建议，")}<b>{t("不会自动发送")}</b>{t("；点击「插入输入框」仅填入 mock 输入框，需用户确认后才发送。")}</SafetyNotice>

      {generating ? (
        <div className="hx-stack">
          <Skeleton width="90%" /><Skeleton /><Skeleton width="80%" />
        </div>
      ) : (
        aiSuggestions.map((s) => (
          <Card key={s.id}>
            <div className="hx-stack">
              <span>{s.text}</span>
              <div className="hx-row">
                <Button variant="secondary" onClick={() => onInsert(s.text)}>{t("插入输入框")}</Button>
              </div>
            </div>
          </Card>
        ))
      )}

      <div className="hx-row">
        <Button variant="ghost" loading={generating} onClick={regenerate}>{t("重新生成")}</Button>
      </div>
    </div>
  );
}
