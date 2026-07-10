/*
 * #3 管理员接管。接入 GET /devices、POST /devices/:id/revoke、
 * GET /takeover/sessions、POST /takeover/start、POST /takeover/stop。
 * Admin/Manager 可操作；客服设备由扫码绑定（桌面端），此页仅展示与管理。
 */
import { useState } from "react";
import { Table, Button, Badge, Alert, Input, Modal, StatusDot } from "@hx/ui";
import type { TableColumn, DotStatus } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { can } from "../auth/rbac";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { listDevices, revokeDevice, listActiveTakeovers, startTakeover, stopTakeover } from "../api/takeoverApi";
import { ApiError } from "../api/errors";
import type { DeviceRow, TakeoverSessionRow } from "../api/types";

const deviceStatusDot = (s: DeviceRow["status"]): DotStatus => s === "bound" ? "online" : "error";

const deviceCols = (canRevoke: boolean, onRevoke: (id: string) => void): TableColumn<DeviceRow>[] => [
  { key: "name", header: "设备名", render: (r) => r.name ?? "—" },
  { key: "platform", header: "平台", render: (r) => r.platform ? <Badge tone="neutral">{r.platform}</Badge> : "—" },
  { key: "user_id", header: "归属客服" },
  {
    key: "status",
    header: "状态",
    render: (r) => (
      <span className="hx-row" style={{ gap: "var(--hx-space-1)" }}>
        <StatusDot status={deviceStatusDot(r.status)} />
        {r.status === "bound" ? "已绑定" : "已吊销"}
      </span>
    )
  },
  { key: "bound_at", header: "绑定时间", render: (r) => r.bound_at ? new Date(r.bound_at).toLocaleString() : "—" },
  { key: "last_seen_at", header: "最近在线", render: (r) => r.last_seen_at ? new Date(r.last_seen_at).toLocaleString() : "—" },
  {
    key: "ops",
    header: "操作",
    render: (r) =>
      canRevoke && r.status === "bound" ? (
        <Button variant="ghost" onClick={() => onRevoke(r.id)}>吊销</Button>
      ) : null
  }
];

const takeoverCols = (canStop: boolean, onStop: (userId: string) => void): TableColumn<TakeoverSessionRow>[] => [
  { key: "target_user_id", header: "被接管客服" },
  { key: "by_user_id", header: "接管管理员" },
  { key: "env_id", header: "会话环境", render: (r) => r.env_id ?? "全部" },
  { key: "reason_code", header: "接管理由", render: (r) => r.reason_code ?? "—" },
  { key: "started_at", header: "开始时间", render: (r) => new Date(r.started_at).toLocaleString() },
  {
    key: "status",
    header: "状态",
    render: (r) => <Badge tone={r.status === "active" ? "danger" : "neutral"}>{r.status === "active" ? "接管中" : "已解除"}</Badge>
  },
  {
    key: "ops",
    header: "操作",
    render: (r) =>
      canStop && r.status === "active" ? (
        <Button variant="ghost" onClick={() => onStop(r.target_user_id)}>解除接管</Button>
      ) : null
  }
];

export function TakeoverPage() {
  const { user, matrix } = useAuth();
  const canBind = can(matrix, user?.role ?? null, "DEVICE_BIND");
  const canTakeover = can(matrix, user?.role ?? null, "TAKEOVER_CONTROL");

  // 设备
  const { data: devices, loading: devLoading, error: devError, reload: reloadDevices } = useAsync(() => listDevices(), []);
  const [devActionError, setDevActionError] = useState<string | null>(null);

  async function handleRevoke(id: string) {
    setDevActionError(null);
    try {
      await revokeDevice(id);
      reloadDevices();
    } catch (e) {
      setDevActionError(e instanceof ApiError ? e.message : "操作失败");
    }
  }

  // 接管
  const { data: sessions, loading: sessLoading, error: sessError, reload: reloadSessions } = useAsync(() => listActiveTakeovers(), []);
  const [sessActionError, setSessActionError] = useState<string | null>(null);
  const [showStart, setShowStart] = useState(false);
  const [startForm, setStartForm] = useState({ target_user_id: "", reason_code: "" });
  const [startSaving, setStartSaving] = useState(false);

  async function handleStartTakeover() {
    if (!startForm.target_user_id || !startForm.reason_code) return;
    setStartSaving(true);
    setSessActionError(null);
    try {
      await startTakeover(startForm);
      setShowStart(false);
      setStartForm({ target_user_id: "", reason_code: "" });
      reloadSessions();
    } catch (e) {
      setSessActionError(e instanceof ApiError ? e.message : "操作失败");
    } finally {
      setStartSaving(false);
    }
  }

  async function handleStopTakeover(userId: string) {
    setSessActionError(null);
    try {
      await stopTakeover(userId);
      reloadSessions();
    } catch (e) {
      setSessActionError(e instanceof ApiError ? e.message : "操作失败");
    }
  }

  return (
    <div>
      <div className="hx-page-title">管理员接管</div>

      {/* 设备管理 */}
      <div style={{ marginBottom: "var(--hx-space-5)" }}>
        <div className="hx-page-actions">
          <span className="hx-page-sub" style={{ fontWeight: 600 }}>设备列表</span>
          <Button variant="ghost" onClick={reloadDevices}>刷新</Button>
        </div>
        {devActionError && <div style={{ marginTop: "var(--hx-space-2)" }}><Alert tone="danger">{devActionError}</Alert></div>}
        <div style={{ marginTop: "var(--hx-space-2)" }}>
          <AsyncView loading={devLoading} error={devError} data={devices} onRetry={reloadDevices} isEmpty={(d) => d.length === 0} emptyTitle="暂无绑定设备">
            {(d) => <Table columns={deviceCols(canBind, (id) => void handleRevoke(id))} rows={d} rowKey={(r) => r.id} />}
          </AsyncView>
        </div>
      </div>

      {/* 接管会话 */}
      <div>
        <div className="hx-page-actions">
          <span className="hx-page-sub" style={{ fontWeight: 600 }}>接管记录</span>
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            {canTakeover && (
              <Button onClick={() => setShowStart(true)}>发起接管</Button>
            )}
            <Button variant="ghost" onClick={reloadSessions}>刷新</Button>
          </span>
        </div>
        {sessActionError && <div style={{ marginTop: "var(--hx-space-2)" }}><Alert tone="danger">{sessActionError}</Alert></div>}
        <div style={{ marginTop: "var(--hx-space-2)" }}>
          <AsyncView loading={sessLoading} error={sessError} data={sessions} onRetry={reloadSessions} isEmpty={(d) => d.length === 0} emptyTitle="暂无接管记录">
            {(d) => <Table columns={takeoverCols(canTakeover, (uid) => void handleStopTakeover(uid))} rows={d} rowKey={(r) => r.id} />}
          </AsyncView>
        </div>
      </div>

      {/* 发起接管弹窗 */}
      <Modal
        open={showStart}
        title="发起接管"
        onClose={() => setShowStart(false)}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button onClick={() => void handleStartTakeover()} disabled={startSaving || !startForm.target_user_id || !startForm.reason_code}>
              {startSaving ? "提交中…" : "确认接管"}
            </Button>
            <Button variant="ghost" onClick={() => setShowStart(false)}>取消</Button>
          </span>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--hx-space-3)" }}>
          <Alert tone="danger">接管将向客服端推送遮罩锁定，所有操作记录写入审计日志。</Alert>
          <label>
            <div className="hx-page-sub">被接管客服 user_id *</div>
            <Input
              value={startForm.target_user_id}
              onChange={(e) => setStartForm((f) => ({ ...f, target_user_id: e.target.value }))}
              placeholder="输入客服 user_id"
            />
          </label>
          <label>
            <div className="hx-page-sub">接管理由（reason_code）*</div>
            <Input
              value={startForm.reason_code}
              onChange={(e) => setStartForm((f) => ({ ...f, reason_code: e.target.value }))}
              placeholder="如 COMPLIANCE_REVIEW"
            />
          </label>
        </div>
      </Modal>
    </div>
  );
}
