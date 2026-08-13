import { useMemo, useState, type ReactNode } from "react";
import { Alert, Badge, Button, Input, Modal, Select, Table } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { getCustomerProfile, listCustomerProfiles } from "../../api/customerProfileApi";
import type { CustomerProfileRow } from "../../api/customerProfileApi";
import { useAuth } from "../../auth/AuthContext";
import { canViewCustomerProfileDetail } from "../../auth/rbac";
import { ApiError } from "../../api/errors";
import type { CustomerProfileRecord } from "@hx/shared-types";

const PLATFORM_OPTS = [
  { value: "", label: "全部平台" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "telegram", label: "Telegram" },
];

const AI_STATUS_LABEL: Record<string, string> = {
  none: "未初始化",
  pending: "AI 初始化中",
  done: "AI 已初始化",
  manual: "人工维护",
};

const PAGE_SIZE = 20;

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="hx-panel-row" style={{ alignItems: "flex-start", gap: "var(--hx-space-2)" }}>
      <span className="hx-panel-label" style={{ minWidth: 88 }}>
        {label}
      </span>
      <span
        style={{
          flex: 1,
          wordBreak: "break-word",
          color: "var(--hx-text-secondary)",
        }}
      >
        {children}
      </span>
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
      <DetailRow label="会话 ID">
        {profile.conversation_id_masked || profile.conversation_id || "—"}
      </DetailRow>
      <DetailRow label="画像状态">
        <Badge tone="info">
          {AI_STATUS_LABEL[profile.ai_init_status] || profile.ai_init_status}
        </Badge>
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
              // follow_ups 是纯字符串数组，无稳定唯一 ID，用 index 是唯一可行选择。
              // eslint-disable-next-line react/no-array-index-key
              <li key={i}>{item}</li>
            ))}
          </ul>
        ) : (
          "—"
        )}
      </DetailRow>
      <DetailRow label="客服备注">{profile.agent_note || "—"}</DetailRow>
      <DetailRow label="最后编辑">
        {profile.updated_by_username || profile.updated_by_user_id || "—"}
      </DetailRow>
      <DetailRow label="更新时间">
        {profile.updated_at ? new Date(profile.updated_at).toLocaleString() : "—"}
      </DetailRow>
    </div>
  );
}

export function CustomerProfilePage() {
  const { user, matrix } = useAuth();
  const canViewDetail = canViewCustomerProfileDetail(matrix, user?.role ?? null);

  const [platform, setPlatform] = useState("");
  const [envId, setEnvId] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailProfile, setDetailProfile] = useState<CustomerProfileRow | null>(null);

  const query = {
    platform: (platform === "whatsapp" || platform === "telegram" ? platform : undefined) as
      "whatsapp" | "telegram" | undefined,
    env_id: envId.trim() || undefined,
    q: q.trim() || undefined,
    page,
    page_size: PAGE_SIZE,
  };

  const { data, loading, error, reload } = useAsync(
    () => listCustomerProfiles(query),
    [JSON.stringify(query)]
  );
  const total = data?.pagination.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasNext = page * PAGE_SIZE < total;

  const openDetail = async (row: CustomerProfileRow) => {
    if (!canViewDetail) return;
    setDetailOpen(true);
    setDetailError(null);
    setDetailProfile(row);
    // 旧后端可能尚未部署详情接口：优先用列表数据展示，接口成功则刷新。
    const matrixHasDetailCap = Boolean(
      matrix && Object.prototype.hasOwnProperty.call(matrix, "CUSTOMER_PROFILE_DETAIL_READ")
    );
    if (!matrixHasDetailCap) {
      setDetailLoading(false);
      return;
    }
    setDetailLoading(true);
    try {
      const fresh = await getCustomerProfile(row.id);
      setDetailProfile(fresh);
    } catch (e) {
      const detailMsg = e instanceof ApiError || e instanceof Error ? e.message : "加载详情失败";
      setDetailError(detailMsg);
    } finally {
      setDetailLoading(false);
    }
  };

  const cols: TableColumn<CustomerProfileRow>[] = useMemo(() => {
    const base: TableColumn<CustomerProfileRow>[] = [
      {
        key: "updated_at",
        header: "更新时间",
        render: (r) => new Date(r.updated_at || "").toLocaleString(),
      },
      {
        key: "platform",
        header: "平台",
        render: (r) => <Badge tone="neutral">{r.platform}</Badge>,
      },
      { key: "env_id", header: "环境 ID" },
      {
        key: "peer_name",
        header: "联系人",
        render: (r) => r.peer_name || "—",
      },
      {
        key: "name",
        header: "姓名",
        render: (r) => r.name || "—",
      },
      {
        key: "region",
        header: "地区",
        render: (r) => r.region || "—",
      },
      {
        key: "tags",
        header: "标签",
        render: (r) => (r.tags?.length ? r.tags.join(" · ") : "—"),
      },
      {
        key: "ai_init_status",
        header: "AI 状态",
        render: (r) => (
          <Badge tone="info">{AI_STATUS_LABEL[r.ai_init_status] || r.ai_init_status}</Badge>
        ),
      },
      {
        key: "conversation_id_masked",
        header: "会话 ID",
        render: (r) => r.conversation_id_masked || r.conversation_id,
      },
      {
        key: "updated_by_username",
        header: "最后编辑",
        render: (r) => r.updated_by_username || r.updated_by_user_id || "—",
      },
    ];
    if (canViewDetail) {
      base.push({
        key: "actions",
        header: "操作",
        render: (r) => (
          <Button variant="ghost" onClick={() => void openDetail(r)}>
            查看详情
          </Button>
        ),
      });
    }
    return base;
    // openDetail 是内联函数，每次渲染均新建，加入 deps 会导致每次重算，故意排除。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewDetail]);

  return (
    <div className="hx-stack">
      <h1 className="hx-page-title">客户画像</h1>
      <p className="hx-page-sub">
        查看租户内全部客户画像（按环境 + 平台 + 会话区分）。当前为手动维护；AI 初始化接口已预留。
      </p>

      <div
        className="hx-row"
        style={{
          gap: "var(--hx-space-2)",
          flexWrap: "wrap",
          alignItems: "flex-end",
        }}
      >
        <label>
          <div className="hx-page-sub">平台</div>
          <Select
            options={PLATFORM_OPTS}
            value={platform}
            onChange={(e) => {
              setPlatform(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <Input
          label="环境 ID"
          value={envId}
          onChange={(e) => {
            setEnvId(e.target.value);
            setPage(1);
          }}
          placeholder="可选"
        />
        <Input
          label="搜索"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          placeholder="姓名 / 摘要 / 备注"
        />
        <Button variant="secondary" onClick={() => reload()}>
          刷新
        </Button>
      </div>

      <AsyncView
        loading={loading}
        error={error}
        data={data?.rows ?? null}
        onRetry={reload}
        emptyTitle="暂无客户画像"
      >
        {(rows) => <Table columns={cols} rows={rows} rowKey={(r) => r.id} />}
      </AsyncView>

      <div className="hx-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <span className="hx-page-sub">
          共 {total} 条 · 第 {page}/{totalPages} 页
        </span>
        <div className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
          <Button
            variant="ghost"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            上一页
          </Button>
          <Button variant="ghost" disabled={!hasNext} onClick={() => setPage((p) => p + 1)}>
            下一页
          </Button>
        </div>
      </div>

      {!canViewDetail && user?.role === "Agent" && (
        <Alert tone="info">
          当前角色无「查看客户画像详情」权限；详情按钮仅 Admin / Manager 默认可用。
        </Alert>
      )}
      <Alert tone="info">列表中的会话 ID 为脱敏展示。完整编辑请在桌面端「画像」面板进行。</Alert>

      <Modal
        open={detailOpen}
        title="画像详情"
        onClose={() => {
          setDetailOpen(false);
          setDetailProfile(null);
          setDetailError(null);
        }}
        style={{ width: "min(560px, 92vw)", maxHeight: "80vh" }}
        footer={
          <div className="hx-row" style={{ justifyContent: "flex-end" }}>
            <Button
              variant="secondary"
              onClick={() => {
                setDetailOpen(false);
                setDetailProfile(null);
                setDetailError(null);
              }}
            >
              关闭
            </Button>
          </div>
        }
      >
        <div
          style={{
            maxHeight: "58vh",
            overflow: "auto",
            paddingRight: 4,
          }}
        >
          {detailLoading && <Alert tone="info">加载中…</Alert>}
          {detailError && <Alert tone="danger">{detailError}</Alert>}
          {detailProfile && <ProfileDetailView profile={detailProfile} />}
        </div>
      </Modal>
    </div>
  );
}
