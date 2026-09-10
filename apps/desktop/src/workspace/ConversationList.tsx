import { t } from "../i18n/t";
import { Input, Badge, EmptyState } from "@hx/ui";
import { conversationItems } from "@hx/mock-data";
import type { SessionEnv } from "@hx/shared-types";

export interface ConversationListProps {
  envId: string;
  envLoginStatus: SessionEnv["loginStatus"];
  selectedConversationId: string;
  onSelect: (id: string) => void;
}

export function ConversationList({ envId, envLoginStatus, selectedConversationId, onSelect }: ConversationListProps) {
  const items = conversationItems.filter((c) => c.envId === envId);
  return (
    <>
      <div className="hx-conv__search">
        <Input placeholder={t("搜索会话（mock）")} />
      </div>
      <div className="hx-conv__note">
        {t("mock 会话列表 —— MVP 2 才替换为原生 WhatsApp Web 会话列表")}
      </div>
      {items.length === 0 ? (
        <div className="hx-state-fill">
          {envLoginStatus === "logged_out" ? (
            <EmptyState title={t("环境未登录")} description={t("请在该会话环境扫码登录后查看会话（MVP 2 接入，mock）")} />
          ) : (
            <EmptyState title={t("暂无会话")} description={t("该环境暂无会话记录（mock）")} />
          )}
        </div>
      ) : (
        <div className="hx-col-scroll">
          {items.map((c) => (
            <button
              key={c.id}
              className={["hx-conv__item", c.id === selectedConversationId ? "hx-conv__item--selected" : ""].filter(Boolean).join(" ")}
              onClick={() => onSelect(c.id)}
            >
              <span className="hx-conv__avatar" aria-hidden>{c.avatar}</span>
              <span style={{ minWidth: 0 }}>
                <span className="hx-conv__line1">
                  <span className="hx-conv__name">{c.peerName}</span>
                  <span className="hx-conv__time">{c.time}</span>
                </span>
                <span className="hx-conv__last">{c.lastMessage}</span>
                <span className="hx-conv__line3">
                  <span className="hx-conv__tags">
                    <Badge tone="info">WA</Badge>
                    {c.tags.map((t) => (
                      <Badge key={t} tone="neutral">{t}</Badge>
                    ))}
                  </span>
                  {c.unread > 0 && <span className="hx-conv__unread">{c.unread}</span>}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
