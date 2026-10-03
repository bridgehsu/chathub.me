/*
 * 客户画像列表。表格样式对齐设备管理：antd Table + MonitorThemeProvider（功能不变）。
 */
import { useMemo, useState, type ReactNode } from "react";
import { Alert, Badge, Button, Input, Modal, Select } from "@hx/ui";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { MonitorTablePanel } from "../../components/MonitorTablePanel";
import { Pagination } from "../../components/Pagination";
import { getCustomerProfile, listCustomerProfiles } from "../../api/customerProfileApi";
import type { CustomerProfileRow } from "../../api/customerProfileApi";
import { useAuth } from "../../auth/AuthContext";
import { canViewCustomerProfileDetail } from "../../auth/rbac";
import { ApiError } from "../../api/errors";
import type { CustomerProfileRecord } from "@hx/shared-types";
import { t, useLocale } from "../../i18n";
import {
  MonitorThemeProvider,
  Table,
  type TableColumn,
} from "../monitor/components/AntdUi";

const DEFAULT_PAGE_SIZE = 20;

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
  useLocale();
  const aiStatusLabel = (status: string) => {
    const map: Record<string, string> = {
      none: t("未初始化"),
      pending: t("AI 初始化中"),
      done: t("AI 已初始化"),
      manual: t("人工维护"),
    };
    return map[status] || status;
  };

  return (
    <div className="hx-stack" style={{ gap: "var(--hx-space-2)" }}>
      <DetailRow label={t("平台")}>
        <Badge tone="neutral">{profile.platform}</Badge>
      </DetailRow>
      <DetailRow label={t("环境")}>{profile.env_id}</DetailRow>
      <DetailRow label={t("联系人")}>{profile.peer_name || "—"}</DetailRow>
      <DetailRow label={t("会话 ID")}>
        {profile.conversation_id_masked || profile.conversation_id || "—"}
      </DetailRow>
      <DetailRow label={t("画像状态")}>
        <Badge tone="info">{aiStatusLabel(profile.ai_init_status)}</Badge>
      </DetailRow>
      <DetailRow label={t("姓名")}>{profile.name || "—"}</DetailRow>
      <DetailRow label={t("地区")}>{profile.region || "—"}</DetailRow>
      <DetailRow label={t("语言")}>{profile.language || "—"}</DetailRow>
      <DetailRow label={t("手机号")}>{profile.phone_masked || "—"}</DetailRow>
      <DetailRow label={t("邮箱")}>{profile.email_masked || "—"}</DetailRow>
      <DetailRow label={t("摘要")}>{profile.summary || "—"}</DetailRow>
      <DetailRow label={t("标签")}>{profile.tags?.length ? profile.tags.join(" · ") : "—"}</DetailRow>
      <DetailRow label={t("历史充值")}>{profile.recharge_history_placeholder || "—"}</DetailRow>
      <DetailRow label={t("来源渠道")}>{profile.source || "—"}</DetailRow>
      <DetailRow label={t("风险提示")}>{profile.risk || "—"}</DetailRow>
      <DetailRow label={t("AI 总结")}>{profile.ai_summary || "—"}</DetailRow>
      <DetailRow label={t("跟进记录")}>
        {profile.follow_ups?.length ? (
          <ul style={{ margin: 0, paddingLeft: "var(--hx-space-4)" }}>
            {profile.follow_ups.map((item, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <li key={i}>{item}</li>
            ))}
          </ul>
        ) : (
          "—"
        )}
      </DetailRow>
      <DetailRow label={t("客服备注")}>{profile.agent_note || "—"}</DetailRow>
      <DetailRow label={t("最后编辑")}>
        {profile.updated_by_username || profile.updated_by_user_id || "—"}
      </DetailRow>
      <DetailRow label={t("更新时间")}>
        {profile.updated_at ? new Date(profile.updated_at).toLocaleString() : "—"}
      </DetailRow>
    </div>
  );
}

export function CustomerProfilePage() {
  const locale = useLocale();
  const { user, matrix } = useAuth();
  const canViewDetail = canViewCustomerProfileDetail(matrix, user?.role ?? null);

  const PLATFORM_OPTS = useMemo(
    () => [
      { value: "", label: t("全部平台") },
      { value: "whatsapp", label: "WhatsApp" },
      { value: "telegram", label: "Telegram" },
    ],
    [locale]
  );

  const [platform, setPlatform] = useState("");
  const [envId, setEnvId] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailProfile, setDetailProfile] = useState<CustomerProfileRow | null>(null);

  const query = {
    platform: (platform === "whatsapp" || platform === "telegram" ? platform : undefined) as
      | "whatsapp"
      | "telegram"
      | undefined,
    env_id: envId.trim() || undefined,
    q: q.trim() || undefined,
    page,
    page_size: pageSize,
  };

  const { data, loading, error, reload } = useAsync(
    () => listCustomerProfiles(query),
    [JSON.stringify(query)]
  );
  const total = data?.pagination.total ?? 0;

  const openDetail = async (row: CustomerProfileRow) => {
    if (!canViewDetail) return;
    setDetailOpen(true);
    setDetailError(null);
    setDetailProfile(row);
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
      const detailMsg = e instanceof ApiError || e instanceof Error ? e.message : t("加载详情失败");
      setDetailError(detailMsg);
    } finally {
      setDetailLoading(false);
    }
  };

  const aiStatusLabel = (status: string) => {
    const map: Record<string, string> = {
      none: t("未初始化"),
      pending: t("AI 初始化中"),
      done: t("AI 已初始化"),
      manual: t("人工维护"),
    };
    return map[status] || status;
  };

  const cols: TableColumn<CustomerProfileRow>[] = useMemo(() => {
    const base: TableColumn<CustomerProfileRow>[] = [
      {
        key: "updated_at",
        header: t("更新时间"),
        render: (r) => new Date(r.updated_at || "").toLocaleString(),
      },
      {
        key: "platform",
        header: t("平台"),
        render: (r) => <Badge tone="neutral">{r.platform}</Badge>,
      },
      { key: "env_id", header: t("环境 ID") },
      {
        key: "peer_name",
        header: t("联系人"),
        render: (r) => r.peer_name || "—",
      },
      {
        key: "name",
        header: t("姓名"),
        render: (r) => r.name || "—",
      },
      {
        key: "region",
        header: t("地区"),
        render: (r) => r.region || "—",
      },
      {
        key: "tags",
        header: t("标签"),
        render: (r) => (r.tags?.length ? r.tags.join(" · ") : "—"),
      },
      {
        key: "ai_init_status",
        header: t("AI 状态"),
        render: (r) => (
          <Badge tone="info">{aiStatusLabel(r.ai_init_status)}</Badge>
        ),
      },
      {
        key: "conversation_id_masked",
        header: t("会话 ID"),
        render: (r) => r.conversation_id_masked || r.conversation_id,
      },
      {
        key: "updated_by_username",
        header: t("最后编辑"),
        render: (r) => r.updated_by_username || r.updated_by_user_id || "—",
      },
    ];
    if (canViewDetail) {
      base.push({
        key: "ops",
        header: t("操作"),
        fixed: "right",
        width: 140,
        render: (r) => (
          <span className="hx-row" style={{ justifyContent: "center", gap: 12 }}>
            <button type="button" className="hx-monitor-op" onClick={() => void openDetail(r)}>
              {t("查看详情")}
            </button>
          </span>
        ),
      });
    }
    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewDetail, locale]);

  return (
    <MonitorThemeProvider>
    <div className="hx-stack">
      <h1 className="hx-page-title">{t("客户画像")}</h1>
      <p className="hx-page-sub">
        {t(
          "查看租户内全部客户画像（按环境 + 平台 + 会话区分）。当前为手动维护；AI 初始化接口已预留。"
        )}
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
          <div className="hx-page-sub">{t("平台")}</div>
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
          label={t("环境 ID")}
          value={envId}
          onChange={(e) => {
            setEnvId(e.target.value);
            setPage(1);
          }}
          placeholder={t("可选")}
        />
        <Input
          label={t("搜索")}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          placeholder={t("姓名 / 摘要 / 备注")}
        />
        <Button variant="secondary" onClick={() => reload()}>
          {t("刷新")}
        </Button>
      </div>

      <MonitorTablePanel>
        <AsyncView
          loading={loading}
          error={error}
          data={data?.rows ?? null}
          onRetry={reload}
          emptyTitle={t("暂无客户画像")}
        >
          {(rows) => (
            <>
              <Table columns={cols} rows={rows} rowKey={(r) => r.id} scrollX />
              <Pagination
                current={page}
                total={total}
                pageSize={pageSize}
                onChange={(nextPage, nextSize) => {
                  setPage(nextPage);
                  setPageSize(nextSize);
                }}
              />
            </>
          )}
        </AsyncView>
      </MonitorTablePanel>

      {!canViewDetail && user?.role === "Agent" && (
        <Alert tone="info">
          {t("当前角色无「查看客户画像详情」权限；详情按钮仅 Admin / Manager 默认可用。")}
        </Alert>
      )}
      <Alert tone="info">
        {t("列表中的会话 ID 为脱敏展示。完整编辑请在桌面端「画像」面板进行。")}
      </Alert>

      <Modal
        open={detailOpen}
        title={t("画像详情")}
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
              {t("关闭")}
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
          {detailLoading && <Alert tone="info">{t("加载中…")}</Alert>}
          {detailError && <Alert tone="danger">{detailError}</Alert>}
          {detailProfile && <ProfileDetailView profile={detailProfile} />}
        </div>
      </Modal>
    </div>
    </MonitorThemeProvider>
  );
}
