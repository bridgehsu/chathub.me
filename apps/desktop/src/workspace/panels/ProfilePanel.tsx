import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert, Badge, Button, Card, Input, Modal, Select, Textarea } from "@hx/ui";
import type { CustomerProfileRecord } from "@hx/shared-types";
import {
  emptyCustomerProfile,
  listCustomerProfiles,
  lookupCustomerProfile,
  requestCustomerProfileAiInit,
  upsertCustomerProfile,
  type CustomerProfileDto
} from "../../api/customerProfileApi.js";
import { ApiError } from "../../api/errors.js";
import {
  PROFILE_LANGUAGE_OPTIONS,
  PROFILE_REGION_OPTIONS,
  resolveProfileChatType,
  type ProfileChatType
} from "./profileOptions.js";

type ActiveConversation = {
  conversation_id: string;
  peer_name?: string | null;
  chat_type?: ProfileChatType | null;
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

function withCurrentOption(
  options: Array<{ value: string; label: string }>,
  current: string
): Array<{ value: string; label: string }> {
  const v = current.trim();
  if (!v || options.some((o) => o.value === v)) return options;
  return [{ value: v, label: v }, ...options];
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="hx-panel-row" style={{ alignItems: "flex-start", gap: "var(--hx-space-2)" }}>
      <span className="hx-panel-label" style={{ minWidth: 88 }}>
        {label}
      </span>
      <span style={{ flex: 1, wordBreak: "break-word", color: "var(--hx-text-secondary)" }}>{children}</span>
    </div>
  );
}

function ProfileDetailView({ profile }: { profile: CustomerProfileRecord }) {
  return (
    <div className="hx-stack" style={{ gap: "var(--hx-space-2)" }}>
      <DetailRow label="平台">
        <Badge tone="neutral">{profile.platform}</Badge>
      </DetailRow>
      <DetailRow label="环境">{profile.env_id}</DetailRow>
      <DetailRow label="联系人">{profile.peer_name || "—"}</DetailRow>
      <DetailRow label="会话 ID">{profile.conversation_id_masked || profile.conversation_id || "—"}</DetailRow>
      <DetailRow label="画像状态">
        <Badge tone="info">{AI_STATUS_LABEL[profile.ai_init_status] || profile.ai_init_status}</Badge>
      </DetailRow>
      <DetailRow label="姓名">{profile.name || "—"}</DetailRow>
      <DetailRow label="地区">{profile.region || "—"}</DetailRow>
      <DetailRow label="语言">{profile.language || "—"}</DetailRow>
      <DetailRow label="手机号">{profile.phone_masked || "—"}</DetailRow>
      <DetailRow label="邮箱">{profile.email_masked || "—"}</DetailRow>
      <DetailRow label="摘要">{profile.summary || "—"}</DetailRow>
      <DetailRow label="标签">{profile.tags?.length ? profile.tags.join(" · ") : "—"}</DetailRow>
      <DetailRow label="历史充值">{profile.recharge_history_placeholder || "—"}</DetailRow>
      <DetailRow label="来源渠道">{profile.source || "—"}</DetailRow>
      <DetailRow label="风险提示">{profile.risk || "—"}</DetailRow>
      <DetailRow label="AI 总结">{profile.ai_summary || "—"}</DetailRow>
      <DetailRow label="跟进记录">
        {profile.follow_ups?.length ? (
          <ul style={{ margin: 0, paddingLeft: "var(--hx-space-4)" }}>
            {profile.follow_ups.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        ) : (
          "—"
        )}
      </DetailRow>
      <DetailRow label="客服备注">{profile.agent_note || "—"}</DetailRow>
      <DetailRow label="最后编辑">{profile.updated_by_username || profile.updated_by_user_id || "—"}</DetailRow>
      <DetailRow label="更新时间">
        {profile.updated_at ? new Date(profile.updated_at).toLocaleString() : "—"}
      </DetailRow>
    </div>
  );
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

  const [listOpen, setListOpen] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [listRows, setListRows] = useState<CustomerProfileDto[]>([]);
  const [detailProfile, setDetailProfile] = useState<CustomerProfileDto | null>(null);

  const effectiveConversationId = waMode ? (liveConv?.conversation_id || "") : conversationId;
  const effectivePeerName = waMode ? (liveConv?.peer_name || peerName || "") : (peerName || "");
  const chatType = resolveProfileChatType(effectiveConversationId, liveConv?.chat_type);
  const isGroup = chatType === "group";
  const contextReady = Boolean(accountEnvId && effectiveConversationId && !isGroup);

  const regionOptions = useMemo(
    () => withCurrentOption(PROFILE_REGION_OPTIONS, form?.region || ""),
    [form?.region]
  );
  const languageOptions = useMemo(
    () => withCurrentOption(PROFILE_LANGUAGE_OPTIONS, form?.language || ""),
    [form?.language]
  );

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
        setLiveConv({
          conversation_id: got.conversation_id,
          peer_name: got.peer_name ?? null,
          chat_type: got.chat_type === "group" || got.chat_type === "direct" ? got.chat_type : null
        });
      } catch {
        /* ignore */
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [platform, waMode]);

  const openFiledList = async () => {
    if (!accountEnvId) return;
    setListOpen(true);
    setDetailProfile(null);
    setListLoading(true);
    setListError(null);
    try {
      const res = await listCustomerProfiles({
        env_id: accountEnvId,
        platform,
        page: 1,
        page_size: 50
      });
      setListRows(res.rows || []);
    } catch (e) {
      setListRows([]);
      setListError(e instanceof ApiError ? e.message : "加载已建档画像失败");
    } finally {
      setListLoading(false);
    }
  };

  const closeFiledModal = () => {
    setListOpen(false);
    setDetailProfile(null);
    setListError(null);
  };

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

  const statusLabel = useMemo(
    () => AI_STATUS_LABEL[form?.ai_init_status || "none"] || form?.ai_init_status,
    [form?.ai_init_status]
  );

  const filedModal = (
    <Modal
      open={listOpen}
      title={detailProfile ? "画像详情" : "已建档画像"}
      onClose={closeFiledModal}
      style={{ width: "min(560px, 92vw)", maxHeight: "80vh" }}
      footer={
        detailProfile ? (
          <div className="hx-row" style={{ gap: "var(--hx-space-2)", justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setDetailProfile(null)}>
              返回列表
            </Button>
            <Button variant="secondary" onClick={closeFiledModal}>
              关闭
            </Button>
          </div>
        ) : (
          <div className="hx-row" style={{ justifyContent: "flex-end" }}>
            <Button variant="secondary" onClick={closeFiledModal}>
              关闭
            </Button>
          </div>
        )
      }
    >
      {detailProfile ? (
        <div style={{ maxHeight: "58vh", overflow: "auto", paddingRight: 4 }}>
          <ProfileDetailView profile={detailProfile} />
        </div>
      ) : (
        <div className="hx-stack">
          {listLoading && <Alert tone="info">加载中…</Alert>}
          {listError && <Alert tone="danger">{listError}</Alert>}
          {!listLoading && !listError && listRows.length === 0 && (
            <Alert tone="info">当前环境暂无已建档画像。</Alert>
          )}
          {!listLoading &&
            listRows.map((row) => (
              <button
                key={row.id}
                type="button"
                className="hx-panel-row"
                style={{
                  width: "100%",
                  textAlign: "left",
                  cursor: "pointer",
                  border: "1px solid var(--hx-border-strong)",
                  borderRadius: "var(--hx-radius-md)",
                  padding: "var(--hx-space-3)",
                  background: "var(--hx-bg-space-800)",
                  color: "inherit",
                  font: "inherit"
                }}
                onClick={() => setDetailProfile(row)}
              >
                <div className="hx-stack" style={{ gap: 4, width: "100%" }}>
                  <div className="hx-row" style={{ justifyContent: "space-between", gap: 8 }}>
                    <strong>{row.name || row.peer_name || "未命名客户"}</strong>
                    <Badge tone="info">{AI_STATUS_LABEL[row.ai_init_status] || row.ai_init_status}</Badge>
                  </div>
                  <div className="hx-row" style={{ gap: 8, flexWrap: "wrap", color: "var(--hx-text-secondary)", fontSize: "var(--hx-fs-12)" }}>
                    <Badge tone="neutral">{row.platform}</Badge>
                    <span>{row.region || "未填地区"}</span>
                    <span>{row.language || "未填语言"}</span>
                    <span>{row.updated_at ? new Date(row.updated_at).toLocaleString() : ""}</span>
                  </div>
                </div>
              </button>
            ))}
        </div>
      )}
    </Modal>
  );

  if (!accountEnvId) {
    return <Alert tone="info">请先选择会话环境。</Alert>;
  }

  if (waMode && !effectiveConversationId) {
    return (
      <div className="hx-stack">
        <Button variant="secondary" onClick={() => void openFiledList()}>
          查看已建档画像
        </Button>
        <Alert tone="info">
          请在 {platform === "telegram" ? "Telegram" : "WhatsApp"} 中打开一个聊天后再编辑客户画像。
        </Alert>
        {filedModal}
      </div>
    );
  }
  if (!waMode && !conversationId) {
    return (
      <div className="hx-stack">
        <Button variant="secondary" onClick={() => void openFiledList()}>
          查看已建档画像
        </Button>
        <Alert tone="info">请先选择会话。</Alert>
        {filedModal}
      </div>
    );
  }
  if (isGroup) {
    return (
      <div className="hx-stack">
        <Button variant="secondary" onClick={() => void openFiledList()}>
          查看已建档画像
        </Button>
        <Alert tone="info">
          当前是群组聊天，不支持客户画像。请切换到与个人的私聊后再查看或编辑画像。
        </Alert>
        {filedModal}
      </div>
    );
  }

  return (
    <div className="hx-stack">
      <div className="hx-row" style={{ justifyContent: "flex-end" }}>
        <Button variant="secondary" onClick={() => void openFiledList()}>
          查看已建档画像
        </Button>
      </div>

      <Card title="会话上下文">
        <div className="hx-stack" style={{ gap: "var(--hx-space-1)" }}>
          <div className="hx-panel-row">
            <span className="hx-panel-label">平台</span>
            <Badge tone="neutral">{platform}</Badge>
          </div>
          <div className="hx-panel-row">
            <span className="hx-panel-label">会话类型</span>
            <Badge tone="neutral">私聊</Badge>
          </div>
          <div className="hx-panel-row">
            <span className="hx-panel-label">环境</span>
            <span>{accountEnvId}</span>
          </div>
          <div className="hx-panel-row">
            <span className="hx-panel-label">会话 ID</span>
            <span style={{ wordBreak: "break-all" }}>{effectiveConversationId}</span>
          </div>
          <div className="hx-panel-row">
            <span className="hx-panel-label">联系人</span>
            <span>{effectivePeerName || "—"}</span>
          </div>
          <div className="hx-panel-row">
            <span className="hx-panel-label">画像状态</span>
            <Badge tone={exists ? "success" : "neutral"}>{exists ? "已建档" : "未建档"}</Badge>
            <Badge tone="info">{statusLabel}</Badge>
          </div>
        </div>
      </Card>

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && <Alert tone="info">加载中…</Alert>}

      {form && (
        <>
          <Card title="客户基础信息">
            <div className="hx-stack">
              <Input label="姓名" value={form.name} onChange={(e) => patchField("name", e.target.value)} />
              <Select
                label="地区"
                searchable
                searchPlaceholder="搜索地区…"
                value={form.region}
                options={regionOptions}
                onChange={(e) => patchField("region", e.target.value)}
              />
              <Select
                label="语言"
                searchable
                searchPlaceholder="搜索语言…"
                value={form.language}
                options={languageOptions}
                onChange={(e) => patchField("language", e.target.value)}
              />
              <Input
                label="手机号（脱敏展示）"
                value={form.phone_masked}
                onChange={(e) => patchField("phone_masked", e.target.value)}
              />
              <Input
                label="邮箱（脱敏展示）"
                value={form.email_masked}
                onChange={(e) => patchField("email_masked", e.target.value)}
              />
            </div>
          </Card>

          <Card title="最近聊天摘要">
            <Textarea value={form.summary} onChange={(e) => patchField("summary", e.target.value)} rows={4} />
          </Card>

          <Card title="标签">
            <Input
              label="标签（逗号分隔）"
              value={tagsInput}
              onChange={(e) => {
                setTagsInput(e.target.value);
                setSaveOk(null);
              }}
            />
          </Card>

          <Card title="历史充值">
            <Input
              value={form.recharge_history_placeholder}
              onChange={(e) => patchField("recharge_history_placeholder", e.target.value)}
            />
          </Card>

          <Card title="来源渠道">
            <Input value={form.source} onChange={(e) => patchField("source", e.target.value)} />
          </Card>

          <Card title="风险提示">
            <Textarea value={form.risk} onChange={(e) => patchField("risk", e.target.value)} rows={3} />
          </Card>

          <Card title="AI 总结">
            <Textarea
              value={form.ai_summary}
              onChange={(e) => patchField("ai_summary", e.target.value)}
              rows={4}
              placeholder="AI 接入后可自动填充，当前可手动填写"
            />
          </Card>

          <Card title="跟进记录">
            <Textarea
              label="每行一条"
              value={followUpsInput}
              onChange={(e) => {
                setFollowUpsInput(e.target.value);
                setSaveOk(null);
              }}
              rows={4}
            />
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
            <Button variant="ghost" disabled={loading} onClick={() => void loadProfile()}>
              刷新
            </Button>
          </div>

          {saveOk && <Alert tone="success">{saveOk}</Alert>}

          <Alert tone="info">
            当前为手动维护版本。AI 接入后将支持：1）AI 初始化基础信息；2）人工校准后保存。
          </Alert>
        </>
      )}

      {filedModal}
    </div>
  );
}
