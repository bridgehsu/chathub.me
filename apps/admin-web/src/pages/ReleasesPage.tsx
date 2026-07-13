/*
 * #8 版本发布管理。接入 GET /releases、POST /releases、POST /releases/:id/rollback。
 * 仅 Admin（RELEASE_PUBLISH）可发布/回滚；Admin/Manager（RELEASE_READ）可查看。
 */
import { useState } from "react";
import { Table, Button, Badge, Alert, Input, Modal, Select, Switch } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { can } from "../auth/rbac";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import { listReleases, publishRelease, rollbackRelease, type PublishReleaseReq } from "../api/releasesApi";
import { ApiError } from "../api/errors";
import type { AppRelease } from "../api/types";

const PLATFORM_OPTS = [
  { value: "", label: "全部平台" },
  { value: "mac", label: "macOS" },
  { value: "win", label: "Windows" }
];

const PUBLISH_PLATFORM_OPTS = [
  { value: "mac", label: "macOS" },
  { value: "win", label: "Windows" }
];

const statusBadge = (s: AppRelease["status"]) => {
  if (s === "published") return <Badge tone="success">已发布</Badge>;
  if (s === "rolled_back") return <Badge tone="danger">已回滚</Badge>;
  return <Badge tone="neutral">草稿</Badge>;
};

const EMPTY_FORM: PublishReleaseReq = {
  platform: "mac",
  version: "",
  download_url: "",
  sha256: "",
  mandatory: false,
  min_supported_version: "",
  release_notes: ""
};

export function ReleasesPage() {
  const { user, matrix } = useAuth();
  const canPublish = can(matrix, user?.role ?? null, "RELEASE_PUBLISH");

  const [platformFilter, setPlatformFilter] = useState<"" | "mac" | "win">("");
  const { data: releases, loading, error, reload } = useAsync(
    () => listReleases(platformFilter ? { platform: platformFilter } : {}),
    [platformFilter]
  );

  const [actionError, setActionError] = useState<string | null>(null);

  async function handleRollback(id: string) {
    setActionError(null);
    try {
      await rollbackRelease(id);
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "操作失败");
    }
  }

  // 发布弹窗
  const [showPublish, setShowPublish] = useState(false);
  const [form, setForm] = useState<PublishReleaseReq>({ ...EMPTY_FORM });
  const [publishing, setPublishing] = useState(false);

  async function handlePublish() {
    if (!form.version || !form.download_url || !form.sha256) return;
    setPublishing(true);
    setActionError(null);
    try {
      await publishRelease({
        ...form,
        min_supported_version: form.min_supported_version || undefined,
        release_notes: form.release_notes || undefined
      });
      setShowPublish(false);
      setForm({ ...EMPTY_FORM });
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "发布失败");
    } finally {
      setPublishing(false);
    }
  }

  const cols: TableColumn<AppRelease>[] = [
    { key: "published_at", header: "发布时间", render: (r) => new Date(r.published_at).toLocaleString() },
    { key: "platform", header: "平台", render: (r) => <Badge tone="neutral">{r.platform === "mac" ? "macOS" : "Windows"}</Badge> },
    { key: "version", header: "版本号" },
    { key: "mandatory", header: "强制更新", render: (r) => r.mandatory ? <Badge tone="danger">强制</Badge> : "否" },
    { key: "min_supported_version", header: "最低支持版本", render: (r) => r.min_supported_version ?? "—" },
    { key: "status", header: "状态", render: (r) => statusBadge(r.status) },
    { key: "published_by", header: "发布人", render: (r) => r.published_by ?? "—" },
    {
      key: "ops",
      header: "操作",
      render: (r) =>
        canPublish && r.status === "published" ? (
          <Button variant="ghost" onClick={() => void handleRollback(r.id)}>回滚</Button>
        ) : null
    }
  ];

  return (
    <div>
      <div className="hx-page-title">版本发布</div>

      <div className="hx-page-actions">
        <Select
          options={PLATFORM_OPTS}
          value={platformFilter}
          onChange={(e) => setPlatformFilter(e.target.value as "" | "mac" | "win")}
        />
        {canPublish && (
          <Button onClick={() => setShowPublish(true)}>发布新版本</Button>
        )}
        <Button variant="ghost" onClick={reload}>刷新</Button>
      </div>

      {actionError && <div style={{ marginTop: "var(--hx-space-2)" }}><Alert tone="danger">{actionError}</Alert></div>}

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView loading={loading} error={error} data={releases} onRetry={reload} isEmpty={(d) => d.length === 0} emptyTitle="暂无版本记录">
          {(d) => <Table columns={cols} rows={d} rowKey={(r) => r.id} />}
        </AsyncView>
      </div>

      {/* 发布弹窗 */}
      <Modal
        open={showPublish}
        title="发布新版本"
        onClose={() => setShowPublish(false)}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button
              onClick={() => void handlePublish()}
              disabled={publishing || !form.version || !form.download_url || !form.sha256}
            >
              {publishing ? "发布中…" : "确认发布"}
            </Button>
            <Button variant="ghost" onClick={() => setShowPublish(false)}>取消</Button>
          </span>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--hx-space-3)" }}>
          <label>
            <div className="hx-page-sub">目标平台 *</div>
            <Select
              options={PUBLISH_PLATFORM_OPTS}
              value={form.platform}
              onChange={(e) => setForm((f) => ({ ...f, platform: e.target.value as "mac" | "win" }))}
            />
          </label>
          <label>
            <div className="hx-page-sub">版本号（semver）*</div>
            <Input
              value={form.version}
              onChange={(e) => setForm((f) => ({ ...f, version: e.target.value }))}
              placeholder="如 1.4.0"
            />
          </label>
          <label>
            <div className="hx-page-sub">下载地址 *</div>
            <Input
              value={form.download_url}
              onChange={(e) => setForm((f) => ({ ...f, download_url: e.target.value }))}
              placeholder="https://cdn.example.com/releases/HX-Translator-1.4.0-mac.dmg"
            />
            <div className="hx-page-sub" style={{ marginTop: "var(--hx-space-1)" }}>
              安装包的 HTTPS 直链。macOS 填 .dmg / .zip，Windows 填 .exe / .msi。客户端点击「下载」会在浏览器打开此地址。
            </div>
          </label>
          <label>
            <div className="hx-page-sub">SHA256 校验和 *</div>
            <Input
              value={form.sha256}
              onChange={(e) => setForm((f) => ({ ...f, sha256: e.target.value.toLowerCase() }))}
              placeholder="64 位小写十六进制，如 a1b2c3..."
            />
            <div className="hx-page-sub" style={{ marginTop: "var(--hx-space-1)" }}>
              对<b>完整安装包文件</b>计算 SHA256。终端示例：
              macOS/Linux <code>shasum -a 256 安装包.dmg</code>；
              Windows PowerShell <code>Get-FileHash 安装包.exe -Algorithm SHA256</code>。
              填输出的 64 位 hex（不含空格）。后续 electron-updater 自动安装时会用来校验完整性。
            </div>
          </label>
          <label>
            <div className="hx-page-sub">包大小（字节，可选）</div>
            <Input
              type="number"
              value={form.file_size ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, file_size: e.target.value ? Number(e.target.value) : undefined }))}
              placeholder="可选"
            />
          </label>
          <label>
            <div className="hx-page-sub">最低支持版本（低于此版强制拦截）</div>
            <Input
              value={form.min_supported_version ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, min_supported_version: e.target.value }))}
              placeholder="如 1.2.0（semver：主.次.修订）"
            />
            <div className="hx-page-sub" style={{ marginTop: "var(--hx-space-1)" }}>
              客户端当前版本 &lt; 此值时，无论是否勾选「强制更新」都会 must_update。例：填 1.2.0 则 1.1.9 会被拦截，1.2.0 可用。
            </div>
          </label>
          <label className="hx-row" style={{ gap: "var(--hx-space-2)", alignItems: "center" }}>
            <Switch
              checked={form.mandatory}
              onChange={(v) => setForm((f) => ({ ...f, mandatory: v }))}
            />
            <span className="hx-page-sub">新版本强制更新（低于最新版 latest 也拦截）</span>
          </label>
          <label>
            <div className="hx-page-sub">更新说明</div>
            <Input
              value={form.release_notes ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, release_notes: e.target.value }))}
              placeholder="更新说明（可选）"
            />
          </label>
        </div>
      </Modal>
    </div>
  );
}
