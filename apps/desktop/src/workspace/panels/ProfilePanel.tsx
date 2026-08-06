import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, Textarea } from "@hx/ui";
import type { CustomerProfileRecord } from "@hx/shared-types";
import {
  emptyCustomerProfile,
  lookupCustomerProfile,
  requestCustomerProfileAiInit,
  upsertCustomerProfile
} from "../../api/customerProfileApi.js";
import { ApiError } from "../../api/errors.js";

type ActiveConversation = {
  conversation_id: string;
  peer_name?: string | null;
};

const AI_STATUS_LABEL: Record<string, string> = {
  none: "未初始化",
  pending: "AI 初始化中",
  done: "AI 已初始化",
  manual: "人工维护"
};

function tagsToString(tags: string[]): string {
  return tags.join(", ");
}

function stringToTags(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 32);
}

function followUpsToString(items: string[]): string {
  return items.join("\n");
}

function stringToFollowUps(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 50);
}

export function ProfilePanel({
  accountEnvId,
  platform,
  conversationId,
  peerName,
  waMode = false
}: {
  accountEnvId: string;
  platform: "whatsapp" | "telegram";
  conversationId: string;
  peerName?: string;
  waMode?: boolean;
}) {
  const [liveConv, setLiveConv] = useState<ActiveConversation | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [exists, setExists] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveOk, setSaveOk] = useState<string | null>(null);
  const [form, setForm] = useState<CustomerProfileRecord | null>(null);
  const [tagsInput, setTagsInput] = useState("");
  const [followUpsInput, setFollowUpsInput] = useState("");

  const effectiveConversationId = waMode ? (liveConv?.conversation_id || "") : conversationId;
  const effectivePeerName = waMode ? (liveConv?.peer_name || peerName || "") : (peerName || "");

  const contextReady = Boolean(accountEnvId && effectiveConversationId);

  const loadProfile = useCallback(async () => {
    if (!contextReady) {
      setForm(null);
      setExists(false);
      return;
    }
    setLoading(true);
    setError(null);
    setSaveOk(null);
    try {
      const res = await lookupCustomerProfile({
        env_id: accountEnvId,
        platform,
        conversation_id: effectiveConversationId
      });
      setExists(res.exists);
      const profile = {
        ...res.profile,
        env_id: accountEnvId,
        platform,
        conversation_id: effectiveConversationId,
        peer_name: effectivePeerName || res.profile.peer_name || null
      };
      setForm(profile);
      setTagsInput(tagsToString(profile.tags));
      setFollowUpsInput(followUpsToString(profile.follow_ups));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "加载客户画像失败");
      setForm(
        emptyCustomerProfile({
          env_id: accountEnvId,
          platform,
          conversation_id: effectiveConversationId,
          peer_name: effectivePeerName || null
        })
      );
      setTagsInput("");
      setFollowUpsInput("");
      setExists(false);
    } finally {
      setLoading(false);
    }
  }, [accountEnvId, contextReady, effectiveConversationId, effectivePeerName, platform]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (!waMode) return;
    let cancelled = false;
    const poll = async () => {
      const bridge = platform === "telegram" ? window.hx?.tg : window.hx?.wa;
      if (!bridge?.getActiveConversation) return;
      try {
        const got = await bridge.getActiveConversation();
        if (cancelled || !got?.ok || !got.conversation_id) return;
        setLiveConv({ conversation_id: got.conversation_id, peer_name: got.peer_name ?? null });
      } catch {
        /* ignore */
      }
    };
    void poll();
    const timer = window.setInterval(() => { void poll(); }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [platform, waMode]);

  const patchField = <K extends keyof CustomerProfileRecord>(key: K, value: CustomerProfileRecord[K]) => {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
    setSaveOk(null);
  };

  const onSave = async () => {
    if (!form || !contextReady) return;
    setSaving(true);
    setError(null);
    setSaveOk(null);
    try {
      const payload: CustomerProfileRecord = {
        ...form,
        env_id: accountEnvId,
        platform,
        conversation_id: effectiveConversationId,
        peer_name: effectivePeerName || form.peer_name || null,
        tags: stringToTags(tagsInput),
        follow_ups: stringToFollowUps(followUpsInput)
      };
      const saved = await upsertCustomerProfile(payload);
      setExists(true);
      setForm(saved);
      setTagsInput(tagsToString(saved.tags));
      setFollowUpsInput(followUpsToString(saved.follow_ups));
      setSaveOk("已保存");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const onAiInit = async () => {
    if (!contextReady) return;
    setAiBusy(true);
    setError(null);
    try {
      await requestCustomerProfileAiInit({
        env_id: accountEnvId,
        platform,
        conversation_id: effectiveConversationId,
        peer_name: effectivePeerName || undefined
      });
    } catch (e) {
      if (e instanceof ApiError && (e.reasonCode === "ai_not_enabled" || e.status === 501)) {
        setError("AI 初始化尚未接入，当前请手动维护画像。");
      } else {
        setError(e instanceof ApiError ? e.message : "AI 初始化请求失败");
      }
    } finally {
      setAiBusy(false);
    }
  };

  const statusLabel = useMemo(() => AI_STATUS_LABEL[form?.ai_init_status || "none"] || form?.ai_init_status, [form?.ai_init_status]);

  if (!accountEnvId) {
    return <Alert tone="info">请先选择会话环境。</Alert>;
  }
  if (waMode && !effectiveConversationId) {
    return <Alert tone="info">请在 {platform === "telegram" ? "Telegram" : "WhatsApp"} 中打开一个聊天后再编辑客户画像。</Alert>;
  }
  if (!waMode && !conversationId) {
    return <Alert tone="info">请先选择会话。</Alert>;
  }

  return (
    <div className="hx-stack">
      <Card title="会话上下文">
        <div className="hx-stack" style={{ gap: "var(--hx-space-1)" }}>
          <div className="hx-panel-row"><span className="hx-panel-label">平台</span><Badge tone="neutral">{platform}</Badge></div>
          <div className="hx-panel-row"><span className="hx-panel-label">环境</span><span>{accountEnvId}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">会话 ID</span><span style={{ wordBreak: "break-all" }}>{effectiveConversationId}</span></div>
          <div className="hx-panel-row"><span className="hx-panel-label">联系人</span><span>{effectivePeerName || "—"}</span></div>
          <div className="hx-panel-row">
            <span className="hx-panel-label">画像状态</span>
            <Badge tone={exists ? "success" : "neutral"}>{exists ? "已建档" : "未建档"}</Badge>
            <Badge tone="info">{statusLabel}</Badge>
          </div>
        </div>
      </Card>

      {error && <Alert tone="danger">{error}</Alert>}
      {saveOk && <Alert tone="success">{saveOk}</Alert>}
      {loading && <Alert tone="info">加载中…</Alert>}

      {form && (
        <>
          <Card title="客户基础信息">
            <div className="hx-stack">
              <Input label="姓名" value={form.name} onChange={(e) => patchField("name", e.target.value)} />
              <Input label="地区" value={form.region} onChange={(e) => patchField("region", e.target.value)} />
              <Input label="语言" value={form.language} onChange={(e) => patchField("language", e.target.value)} />
              <Input label="手机号（脱敏展示）" value={form.phone_masked} onChange={(e) => patchField("phone_masked", e.target.value)} />
              <Input label="邮箱（脱敏展示）" value={form.email_masked} onChange={(e) => patchField("email_masked", e.target.value)} />
            </div>
          </Card>

          <Card title="最近聊天摘要">
            <Textarea value={form.summary} onChange={(e) => patchField("summary", e.target.value)} rows={4} />
          </Card>

          <Card title="标签">
            <Input label="标签（逗号分隔）" value={tagsInput} onChange={(e) => { setTagsInput(e.target.value); setSaveOk(null); }} />
          </Card>

          <Card title="历史充值">
            <Input value={form.recharge_history_placeholder} onChange={(e) => patchField("recharge_history_placeholder", e.target.value)} />
          </Card>

          <Card title="来源渠道">
            <Input value={form.source} onChange={(e) => patchField("source", e.target.value)} />
          </Card>

          <Card title="风险提示">
            <Textarea value={form.risk} onChange={(e) => patchField("risk", e.target.value)} rows={3} />
          </Card>

          <Card title="AI 总结">
            <Textarea value={form.ai_summary} onChange={(e) => patchField("ai_summary", e.target.value)} rows={4} placeholder="AI 接入后可自动填充，当前可手动填写" />
          </Card>

          <Card title="跟进记录">
            <Textarea label="每行一条" value={followUpsInput} onChange={(e) => { setFollowUpsInput(e.target.value); setSaveOk(null); }} rows={4} />
          </Card>

          <Card title="客服备注">
            <Textarea value={form.agent_note} onChange={(e) => patchField("agent_note", e.target.value)} rows={4} />
          </Card>

          <div className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button variant="primary" disabled={saving || loading} onClick={() => void onSave()}>
              {saving ? "保存中…" : "保存画像"}
            </Button>
            <Button variant="secondary" disabled={aiBusy || loading} onClick={() => void onAiInit()}>
              {aiBusy ? "请求中…" : "AI 初始化（预留）"}
            </Button>
            <Button variant="ghost" disabled={loading} onClick={() => void loadProfile()}>刷新</Button>
          </div>

          <Alert tone="info">
            当前为手动维护版本。AI 接入后将支持：1）AI 初始化基础信息；2）人工校准后保存。
          </Alert>
        </>
      )}
    </div>
  );
}
