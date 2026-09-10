/*
 * #8 版本发布管理。安装包先上传到 MinIO，发布时从下拉选择 artifact（禁止手填 URL/SHA256）。
 */
import { useMemo, useRef, useState } from "react";
import { Table, Button, Badge, Alert, Input, Modal, Select, Switch } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import {
  listReleases,
  listReleaseArtifacts,
  uploadReleaseArtifact,
  publishRelease,
  rollbackRelease,
  deleteRelease,
  deleteReleaseArtifact,
  type PublishReleaseReq,
} from "../../api/releasesApi";
import { ApiError } from "../../api/errors";
import type { AppRelease, ReleaseArtifact } from "../../api/types";
import {
  PLATFORM_FILTER_OPTS,
  PUBLISH_PLATFORM_OPTS,
  RELEASE_PLATFORM_LABELS,
  normalizeReleasePlatform,
  platformLabel,
  uploadAccept,
  type ReleasePlatform,
} from "../../api/releasePlatforms";
import { t, useLocale } from "../../i18n";

const statusBadge = (s: AppRelease["status"]) => {
  if (s === "published") return <Badge tone="success">{t("已发布")}</Badge>;
  if (s === "rolled_back") return <Badge tone="danger">{t("已回滚")}</Badge>;
  return <Badge tone="neutral">{t("草稿")}</Badge>;
};

const formatBytes = (n: number) => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

const EMPTY_FORM: PublishReleaseReq = {
  platform: "mac_arm64",
  version: "",
  artifact_id: "",
  mandatory: false,
  min_supported_version: "",
  release_notes: "",
};

export function ReleasesPage() {
  const locale = useLocale();
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const { user, matrix } = useAuth();
  const canPublish = can(matrix, user?.role ?? null, "RELEASE_PUBLISH");

  const platformFilterOpts = useMemo(
    () =>
      PLATFORM_FILTER_OPTS.map((o) => ({
        value: o.value,
        label: o.value === "" ? t("全部平台") : t(RELEASE_PLATFORM_LABELS[o.value as ReleasePlatform]),
      })),
    [locale]
  );

  const publishPlatformOpts = useMemo(
    () =>
      PUBLISH_PLATFORM_OPTS.map((o) => ({
        value: o.value,
        label: t(RELEASE_PLATFORM_LABELS[o.value]),
      })),
    [locale]
  );

  const [platformFilter, setPlatformFilter] = useState<"" | ReleasePlatform>("");
  const {
    data: releases,
    loading,
    error,
    reload,
  } = useAsync(
    () => listReleases(platformFilter ? { platform: platformFilter } : {}),
    [platformFilter]
  );

  const {
    data: artifacts,
    loading: artifactsLoading,
    error: artifactsError,
    reload: reloadArtifacts,
  } = useAsync(() => listReleaseArtifacts({}), []);

  const [actionError, setActionError] = useState<string | null>(null);

  // 安装包上传
  const [uploadPlatform, setUploadPlatform] = useState<ReleasePlatform>("mac_arm64");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);

  async function handleUploadArtifact() {
    if (!uploadFile) return;
    setUploading(true);
    setUploadProgress(0);
    setActionError(null);
    setUploadSuccess(null);
    try {
      const created = await uploadReleaseArtifact({
        file: uploadFile,
        platform: uploadPlatform,
        onProgress: setUploadProgress,
      });
      setUploadFile(null);
      setUploadSuccess(
        t("已上传 {filename}，SHA256 已保存", { filename: created.filename })
      );
      reloadArtifacts();
    } catch (e) {
      const uploadErrMsg =
        e instanceof ApiError || e instanceof Error ? e.message : t("上传失败");
      setActionError(uploadErrMsg);
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }

  async function handleRollback(id: string) {
    setActionError(null);
    try {
      await rollbackRelease(id);
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : t("操作失败"));
    }
  }

  async function handleDeleteRelease(id: string, version: string) {
    // eslint-disable-next-line no-alert
    if (
      !window.confirm(
        t("确认删除已回滚版本 {version}？删除后不可恢复。", { version })
      )
    )
      return;
    setActionError(null);
    try {
      await deleteRelease(id);
      reload();
      reloadArtifacts();
    } catch (e) {
      const deleteReleaseErrMsg =
        e instanceof ApiError || e instanceof Error ? e.message : t("删除失败");
      setActionError(deleteReleaseErrMsg);
    }
  }

  async function handleDeleteArtifact(id: string, filename: string) {
    // eslint-disable-next-line no-alert
    if (
      !window.confirm(
        t("确认删除安装包「{filename}」？将同时从对象存储移除。", { filename })
      )
    )
      return;
    setActionError(null);
    try {
      await deleteReleaseArtifact(id);
      reloadArtifacts();
    } catch (e) {
      const deleteArtifactErrMsg =
        e instanceof ApiError || e instanceof Error ? e.message : t("删除失败");
      setActionError(deleteArtifactErrMsg);
    }
  }

  // 发布弹窗
  const [showPublish, setShowPublish] = useState(false);
  const [form, setForm] = useState<PublishReleaseReq>({ ...EMPTY_FORM });
  const [publishing, setPublishing] = useState(false);

  const platformArtifacts = useMemo(
    () => (artifacts ?? []).filter((a) => normalizeReleasePlatform(a.platform) === form.platform),
    [artifacts, form.platform]
  );

  const selectedArtifact = useMemo(
    () => platformArtifacts.find((a) => a.id === form.artifact_id) ?? null,
    [platformArtifacts, form.artifact_id]
  );

  const artifactOptions = useMemo(
    () => [
      {
        value: "",
        label: platformArtifacts.length ? t("选择安装包…") : t("暂无安装包，请先上传"),
      },
      ...platformArtifacts.map((a) => ({
        value: a.id,
        label: `${a.filename} · ${formatBytes(a.file_size)} · ${new Date(a.created_at).toLocaleString()}`,
      })),
    ],
    [platformArtifacts, locale]
  );

  async function handlePublish() {
    if (!form.version || !form.artifact_id) return;
    setPublishing(true);
    setActionError(null);
    try {
      await publishRelease({
        ...form,
        min_supported_version: form.min_supported_version || undefined,
        release_notes: form.release_notes || undefined,
      });
      setShowPublish(false);
      setForm({ ...EMPTY_FORM });
      reload();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : t("发布失败"));
    } finally {
      setPublishing(false);
    }
  }

  const releaseCols: TableColumn<AppRelease>[] = useMemo(
    () => [
      {
        key: "published_at",
        header: t("发布时间"),
        render: (r) => new Date(r.published_at).toLocaleString(),
      },
      {
        key: "platform",
        header: t("平台"),
        render: (r) => <Badge tone="neutral">{t(platformLabel(r.platform))}</Badge>,
      },
      { key: "version", header: t("版本号") },
      {
        key: "mandatory",
        header: t("强制更新"),
        render: (r) =>
          r.mandatory ? <Badge tone="danger">{t("强制")}</Badge> : t("否"),
      },
      {
        key: "min_supported_version",
        header: t("最低支持版本"),
        render: (r) => r.min_supported_version ?? "—",
      },
      {
        key: "status",
        header: t("状态"),
        render: (r) => statusBadge(r.status),
      },
      {
        key: "published_by",
        header: t("发布人"),
        render: (r) => r.published_by ?? "—",
      },
      {
        key: "ops",
        header: t("操作"),
        render: (r) => {
          if (!canPublish) return null;
          if (r.status === "published") {
            return (
              <Button variant="ghost" onClick={() => void handleRollback(r.id)}>
                {t("回滚")}
              </Button>
            );
          }
          if (r.status === "rolled_back") {
            return (
              <Button variant="ghost" onClick={() => void handleDeleteRelease(r.id, r.version)}>
                {t("删除")}
              </Button>
            );
          }
          return null;
        },
      },
    ],
    [locale, canPublish]
  );

  const artifactCols: TableColumn<ReleaseArtifact>[] = useMemo(
    () => [
      {
        key: "created_at",
        header: t("上传时间"),
        render: (r) => new Date(r.created_at).toLocaleString(),
      },
      {
        key: "platform",
        header: t("平台"),
        render: (r) => <Badge tone="neutral">{t(platformLabel(r.platform))}</Badge>,
      },
      { key: "filename", header: t("文件名") },
      {
        key: "file_size",
        header: t("大小"),
        render: (r) => formatBytes(r.file_size),
      },
      {
        key: "in_use",
        header: t("关联状态"),
        render: (r) =>
          r.in_use ? (
            <Badge tone="neutral">{t("已被版本引用")}</Badge>
          ) : (
            <Badge tone="success">{t("可删除")}</Badge>
          ),
      },
      {
        key: "sha256",
        header: "SHA256",
        render: (r) => (
          <code style={{ fontSize: "0.75rem", wordBreak: "break-all" }}>
            {r.sha256.slice(0, 16)}…
          </code>
        ),
      },
      {
        key: "download_url",
        header: t("下载地址"),
        render: (r) => (
          <a href={r.download_url} target="_blank" rel="noreferrer" style={{ fontSize: "0.85rem" }}>
            {t("打开")}
          </a>
        ),
      },
      {
        key: "ops",
        header: t("操作"),
        render: (r) =>
          canPublish && !r.in_use ? (
            <Button variant="ghost" onClick={() => void handleDeleteArtifact(r.id, r.filename)}>
              {t("删除")}
            </Button>
          ) : null,
      },
    ],
    [locale, canPublish]
  );

  return (
    <div>
      <div className="hx-page-title">{t("版本发布")}</div>

      {canPublish && (
        <div
          style={{
            marginTop: "var(--hx-space-3)",
            padding: "var(--hx-space-3)",
            border: "1px solid var(--hx-border)",
            borderRadius: "var(--hx-radius-md)",
          }}
        >
          <div
            className="hx-page-sub"
            style={{ marginBottom: "var(--hx-space-2)", fontWeight: 600 }}
          >
            {t("上传安装包")}
          </div>
          <div className="hx-page-sub" style={{ marginBottom: "var(--hx-space-2)" }}>
            {t(
              "安装包会上传到 MinIO，自动生成下载地址与 SHA256 并写入数据库。发布新版本时只能从下方列表中选择，不能手动填写。"
            )}
          </div>
          <div
            className="hx-row"
            style={{
              gap: "var(--hx-space-2)",
              flexWrap: "wrap",
              alignItems: "flex-end",
            }}
          >
            <label>
              <div className="hx-page-sub">{t("目标平台")}</div>
              <Select
                options={publishPlatformOpts}
                value={uploadPlatform}
                onChange={(e) => setUploadPlatform(e.target.value as ReleasePlatform)}
              />
            </label>
            <div>
              <div className="hx-page-sub">{t("安装包文件")}</div>
              <div className="hx-row" style={{ gap: "var(--hx-space-2)", alignItems: "center" }}>
                <Button variant="secondary" onClick={() => uploadInputRef.current?.click()}>
                  {t("选择文件")}
                </Button>
                <span className="hx-page-sub">
                  {uploadFile ? uploadFile.name : t("未选择任何文件")}
                </span>
                <input
                  ref={uploadInputRef}
                  type="file"
                  accept={uploadAccept(uploadPlatform)}
                  style={{ display: "none" }}
                  onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                />
              </div>
            </div>
            <Button onClick={() => void handleUploadArtifact()} disabled={uploading || !uploadFile}>
              {uploading ? t("上传中…") : t("上传到 MinIO")}
            </Button>
          </div>
          {uploading && (
            <div style={{ marginTop: "var(--hx-space-3)" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "var(--hx-space-2)",
                  marginBottom: "var(--hx-space-1)",
                }}
              >
                <span className="hx-page-sub">{t("上传进度")}</span>
                <span className="hx-page-sub">{uploadProgress}%</span>
              </div>
              <div
                style={{
                  height: 8,
                  borderRadius: 999,
                  background: "var(--hx-surface-2)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${uploadProgress}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: "linear-gradient(90deg, var(--hx-accent), var(--hx-accent-2))",
                    transition: "width 120ms linear",
                  }}
                />
              </div>
            </div>
          )}
          {uploadSuccess && (
            <div style={{ marginTop: "var(--hx-space-2)" }}>
              <Alert tone="success">{uploadSuccess}</Alert>
            </div>
          )}
        </div>
      )}

      <div className="hx-page-sub" style={{ marginTop: "var(--hx-space-4)", fontWeight: 600 }}>
        {t("已上传安装包")}
      </div>
      <div style={{ marginTop: "var(--hx-space-2)" }}>
        <AsyncView
          loading={artifactsLoading}
          error={artifactsError}
          data={artifacts}
          onRetry={reloadArtifacts}
          isEmpty={(d) => d.length === 0}
          emptyTitle={t("暂无安装包")}
        >
          {(d) => <Table columns={artifactCols} rows={d} rowKey={(r) => r.id} />}
        </AsyncView>
      </div>

      <div className="hx-page-sub" style={{ marginTop: "var(--hx-space-4)", fontWeight: 600 }}>
        {t("版本发布记录")}
      </div>
      <div className="hx-page-actions" style={{ marginTop: "var(--hx-space-2)" }}>
        <Select
          options={platformFilterOpts}
          value={platformFilter}
          onChange={(e) => setPlatformFilter(e.target.value as "" | ReleasePlatform)}
        />
        {canPublish && (
          <Button onClick={() => setShowPublish(true)}>{t("发布新版本")}</Button>
        )}
        <Button
          variant="ghost"
          onClick={() => {
            reload();
            reloadArtifacts();
          }}
        >
          {t("刷新")}
        </Button>
      </div>

      {actionError && (
        <div style={{ marginTop: "var(--hx-space-2)" }}>
          <Alert tone="danger">{actionError}</Alert>
        </div>
      )}

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView
          loading={loading}
          error={error}
          data={releases}
          onRetry={reload}
          isEmpty={(d) => d.length === 0}
          emptyTitle={t("暂无版本记录")}
        >
          {(d) => <Table columns={releaseCols} rows={d} rowKey={(r) => r.id} />}
        </AsyncView>
      </div>

      <Modal
        open={showPublish}
        title={t("发布新版本")}
        onClose={() => setShowPublish(false)}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button
              onClick={() => void handlePublish()}
              disabled={publishing || !form.version || !form.artifact_id}
            >
              {publishing ? t("发布中…") : t("确认发布")}
            </Button>
            <Button variant="ghost" onClick={() => setShowPublish(false)}>
              {t("取消")}
            </Button>
          </span>
        }
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--hx-space-3)",
          }}
        >
          <label>
            <div className="hx-page-sub">{t("目标平台 *")}</div>
            <Select
              options={publishPlatformOpts}
              value={form.platform}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  platform: e.target.value as ReleasePlatform,
                  artifact_id: "",
                }))
              }
            />
          </label>
          <label>
            <div className="hx-page-sub">{t("版本号（semver）*")}</div>
            <Input
              value={form.version}
              onChange={(e) => setForm((f) => ({ ...f, version: e.target.value }))}
              placeholder={t("如 1.4.0")}
            />
          </label>
          <label>
            <div className="hx-page-sub">{t("安装包 *")}</div>
            <Select
              options={artifactOptions}
              value={form.artifact_id}
              onChange={(e) => setForm((f) => ({ ...f, artifact_id: e.target.value }))}
              disabled={platformArtifacts.length === 0}
            />
            <div className="hx-page-sub" style={{ marginTop: "var(--hx-space-1)" }}>
              {t(
                "从已上传的安装包中选择（按目标平台筛选）。macOS（M/Intel）支持 .dmg / .zip；Windows（64 位）支持 .exe / .msi / .zip。"
              )}
              {platformArtifacts.length === 0 && (artifacts?.length ?? 0) > 0
                ? t(" 当前选中平台暂无匹配包（已上传 {count} 个，请确认上传时的目标平台一致）。", {
                    count: artifacts?.length ?? 0,
                  })
                : ""}
            </div>
          </label>
          {selectedArtifact && (
            <>
              <label>
                <div className="hx-page-sub">{t("下载地址（只读）")}</div>
                <Input value={selectedArtifact.download_url} readOnly />
              </label>
              <label>
                <div className="hx-page-sub">{t("SHA256（只读）")}</div>
                <Input value={selectedArtifact.sha256} readOnly />
              </label>
              <div className="hx-page-sub">
                {t("文件大小：{size}", { size: formatBytes(selectedArtifact.file_size) })}
              </div>
            </>
          )}
          <label>
            <div className="hx-page-sub">{t("最低支持版本（低于此版强制拦截）")}</div>
            <Input
              value={form.min_supported_version ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, min_supported_version: e.target.value }))}
              placeholder={t("如 1.2.0（semver：主.次.修订）")}
            />
          </label>
          <label className="hx-row" style={{ gap: "var(--hx-space-2)", alignItems: "center" }}>
            <Switch
              checked={form.mandatory}
              onChange={(v) => setForm((f) => ({ ...f, mandatory: v }))}
            />
            <span className="hx-page-sub">
              {t("新版本强制更新（低于最新版 latest 也拦截）")}
            </span>
          </label>
          <label>
            <div className="hx-page-sub">{t("更新说明")}</div>
            <Input
              value={form.release_notes ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, release_notes: e.target.value }))}
              placeholder={t("更新说明（可选）")}
            />
          </label>
        </div>
      </Modal>
    </div>
  );
}
