/*
 * 素材管理页：Table 展示 + 上传 / 编辑 / 删除 / 预览
 */
import { useState, useRef, useCallback } from "react";
import { Table, Button, Badge, Alert, Input, Modal, Select, Tabs, Textarea } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { can } from "../auth/rbac";
import { useAsync } from "../hooks/useAsync";
import { AsyncView } from "../components/AsyncView";
import {
  listMediaFiles,
  uploadMediaFile,
  uploadMediaText,
  patchMediaFile,
  deleteMediaFile,
  getMediaFileUrl,
  getSizeConfig
} from "../api/mediaApi";
import type { MediaFile, MediaFileType, MediaAccessMode, MediaSizeConfig } from "../api/types";

// ── 工具函数 ──────────────────────────────────────────────────────────────────

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function truncateText(text: string, max = 80): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max)}…`;
}

const TYPE_LABELS: Record<MediaFileType, string> = {
  image: "图片", video: "视频", text: "文字", file: "文件"
};

const TYPE_TONES: Record<MediaFileType, "success" | "info" | "warning" | "neutral"> = {
  image: "success", video: "info", text: "warning", file: "neutral"
};

const TYPE_ICONS: Record<MediaFileType, string> = {
  image: "🖼", video: "🎬", text: "📄", file: "📎"
};

const ACCESS_LABELS: Record<MediaAccessMode, string> = {
  public: "公开", presigned: "临时链接"
};

const TYPE_FILTER_OPTS = [
  { value: "", label: "全部类型" },
  { value: "image", label: "图片" },
  { value: "video", label: "视频" },
  { value: "text", label: "文字" },
  { value: "file", label: "文件" }
];

const ACCESS_OPTS = [
  { value: "presigned", label: "临时链接（1小时）" },
  { value: "public", label: "公开访问" }
];

const UPLOAD_TAB_ITEMS = [
  { key: "file", label: "文件上传" },
  { key: "text", label: "文字素材" }
] as const;

type UploadTabKey = (typeof UPLOAD_TAB_ITEMS)[number]["key"];

// ── 主组件 ────────────────────────────────────────────────────────────────────

export function FilesPage() {
  const { user, matrix } = useAuth();
  const canWrite = can(matrix, user?.role ?? null, "MEDIA_WRITE");

  // 筛选
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [keyword, setKeyword] = useState<string>("");
  const [searchKw, setSearchKw] = useState<string>("");
  const [page, setPage] = useState(1);

  const { data: result, loading, error, reload } = useAsync(
    () => listMediaFiles({ type: typeFilter || undefined, keyword: searchKw || undefined, page, page_size: 20 }),
    [typeFilter, searchKw, page]
  );

  const files = result?.data ?? [];
  const pagination = result?.pagination;

  const [actionError, setActionError] = useState<string | null>(null);

  // ── 上传弹窗 ──────────────────────────────────────────────────────────────
  const [showUpload, setShowUpload] = useState(false);
  const [uploadTab, setUploadTab] = useState<UploadTabKey>("file");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadText, setUploadText] = useState("");
  const [uploadAccessMode, setUploadAccessMode] = useState<MediaAccessMode>("presigned");
  const [uploadRemark, setUploadRemark] = useState("");
  const [uploading, setUploading] = useState(false);
  const [sizeConfig, setSizeConfig] = useState<MediaSizeConfig | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const resetUploadForm = useCallback(() => {
    setUploadFile(null);
    setUploadText("");
    setUploadRemark("");
    setUploadAccessMode("presigned");
    setUploadTab("file");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const openUpload = useCallback(async () => {
    setActionError(null);
    resetUploadForm();
    try { setSizeConfig(await getSizeConfig()); } catch { /* 忽略，后端会校验 */ }
    setShowUpload(true);
  }, [resetUploadForm]);

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setUploadFile(f);
    if (f && sizeConfig) {
      const type = detectFrontendType(f.type);
      const limitMb = sizeConfig[type];
      if (f.size > limitMb * 1024 * 1024) {
        setActionError(`文件超出 ${TYPE_LABELS[type]} 上限 ${limitMb}MB`);
        setUploadFile(null);
        e.target.value = "";
      } else {
        setActionError(null);
      }
    }
  }

  const canSubmitUpload = uploadTab === "text" ? uploadText.trim().length > 0 : Boolean(uploadFile);

  async function handleUpload() {
    setUploading(true);
    setActionError(null);
    try {
      if (uploadTab === "text") {
        const content = uploadText.trim();
        if (!content) return;
        await uploadMediaText({ content, accessMode: uploadAccessMode, remark: uploadRemark || undefined });
      } else {
        if (!uploadFile) return;
        await uploadMediaFile({ file: uploadFile, accessMode: uploadAccessMode, remark: uploadRemark || undefined });
      }
      setShowUpload(false);
      resetUploadForm();
      reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "上传失败");
    } finally {
      setUploading(false);
    }
  }

  // ── 编辑弹窗 ──────────────────────────────────────────────────────────────
  const [editTarget, setEditTarget] = useState<MediaFile | null>(null);
  const [editName, setEditName] = useState("");
  const [editRemark, setEditRemark] = useState("");
  const [editAccess, setEditAccess] = useState<MediaAccessMode>("presigned");
  const [saving, setSaving] = useState(false);

  function openEdit(f: MediaFile) {
    setEditTarget(f);
    setEditName(f.name);
    setEditRemark(f.remark ?? "");
    setEditAccess(f.access_mode);
    setActionError(null);
  }

  async function handleSaveEdit() {
    if (!editTarget) return;
    setSaving(true);
    setActionError(null);
    try {
      await patchMediaFile(editTarget.id, { name: editName || undefined, remark: editRemark || null, access_mode: editAccess });
      setEditTarget(null);
      reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  // ── 删除 ──────────────────────────────────────────────────────────────────
  async function handleDelete(f: MediaFile) {
    if (!confirm(`确认删除「${truncateText(f.name, 40)}」？此操作不可恢复。`)) return;
    setActionError(null);
    try {
      await deleteMediaFile(f.id);
      reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "删除失败");
    }
  }

  // ── 复制/预览 URL ─────────────────────────────────────────────────────────
  async function handleCopyUrl(f: MediaFile) {
    setActionError(null);
    try {
      const { url } = await getMediaFileUrl(f.id);
      await navigator.clipboard.writeText(url);
      alert("链接已复制");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "获取链接失败");
    }
  }

  async function handlePreview(f: MediaFile) {
    setActionError(null);
    try {
      const { url } = await getMediaFileUrl(f.id);
      window.open(url, "_blank");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "获取预览链接失败");
    }
  }

  // ── Table 列 ──────────────────────────────────────────────────────────────
  const cols: TableColumn<MediaFile>[] = [
    {
      key: "name",
      header: "名称 / 内容",
      render: (r) => (
        <span style={{ display: "flex", alignItems: "flex-start", gap: "var(--hx-space-1)", maxWidth: 360 }}>
          <span>{TYPE_ICONS[r.type]}</span>
          <span style={{ wordBreak: "break-word" }}>
            {r.type === "text" ? truncateText(r.name, 120) : r.name}
          </span>
        </span>
      )
    },
    {
      key: "type",
      header: "类型",
      render: (r) => <Badge tone={TYPE_TONES[r.type]}>{TYPE_LABELS[r.type]}</Badge>
    },
    {
      key: "size",
      header: "大小",
      render: (r) => formatSize(r.size)
    },
    {
      key: "access_mode",
      header: "访问模式",
      render: (r) => (
        <Badge tone={r.access_mode === "public" ? "success" : "neutral"}>{ACCESS_LABELS[r.access_mode]}</Badge>
      )
    },
    {
      key: "uploaded_by",
      header: "上传人",
      render: (r) => r.uploaded_by
    },
    {
      key: "created_at",
      header: "上传时间",
      render: (r) => new Date(r.created_at).toLocaleString()
    },
    {
      key: "remark",
      header: "备注",
      render: (r) => r.remark ?? "—"
    },
    {
      key: "ops",
      header: "操作",
      render: (r) => (
        <span className="hx-row" style={{ gap: "var(--hx-space-1)" }}>
          {r.type !== "text" && <Button variant="ghost" onClick={() => void handlePreview(r)}>预览</Button>}
          {r.type !== "text" && <Button variant="ghost" onClick={() => void handleCopyUrl(r)}>复制链接</Button>}
          {canWrite && <Button variant="ghost" onClick={() => openEdit(r)}>编辑</Button>}
          {canWrite && <Button variant="ghost" onClick={() => void handleDelete(r)}>删除</Button>}
        </span>
      )
    }
  ];

  return (
    <div>
      <div className="hx-page-title">素材管理</div>

      <div className="hx-page-actions">
        <Select
          options={TYPE_FILTER_OPTS}
          value={typeFilter}
          onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
        />
        <Input
          placeholder="搜索名称或文字内容…"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { setSearchKw(keyword); setPage(1); } }}
        />
        <Button variant="ghost" onClick={() => { setSearchKw(keyword); setPage(1); }}>搜索</Button>
        {canWrite && <Button onClick={() => void openUpload()}>上传素材</Button>}
        <Button variant="ghost" onClick={reload}>刷新</Button>
      </div>

      {actionError && (
        <div style={{ marginTop: "var(--hx-space-2)" }}>
          <Alert tone="danger">{actionError}</Alert>
        </div>
      )}

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView loading={loading} error={error} data={files} onRetry={reload} isEmpty={(d) => d.length === 0} emptyTitle="暂无素材">
          {(d) => <Table columns={cols} rows={d} rowKey={(r) => r.id} />}
        </AsyncView>
      </div>

      {/* 分页 */}
      {pagination && pagination.total > pagination.page_size && (
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", marginTop: "var(--hx-space-3)", justifyContent: "center" }}>
          <Button variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</Button>
          <span className="hx-page-sub">第 {page} 页 / 共 {Math.ceil(pagination.total / pagination.page_size)} 页</span>
          <Button variant="ghost" disabled={page >= Math.ceil(pagination.total / pagination.page_size)} onClick={() => setPage((p) => p + 1)}>下一页</Button>
        </div>
      )}

      {/* 上传弹窗 */}
      <Modal
        open={showUpload}
        title="上传素材"
        onClose={() => { setShowUpload(false); resetUploadForm(); setActionError(null); }}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button
              onClick={() => void handleUpload()}
              disabled={uploading || !canSubmitUpload}
            >
              {uploading ? "上传中…" : "确认上传"}
            </Button>
            <Button variant="ghost" onClick={() => { setShowUpload(false); resetUploadForm(); setActionError(null); }}>取消</Button>
          </span>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--hx-space-3)" }}>
          {actionError && <Alert tone="danger">{actionError}</Alert>}

          <Tabs
            items={[...UPLOAD_TAB_ITEMS]}
            value={uploadTab}
            onChange={(key) => {
              setUploadTab(key as UploadTabKey);
              setActionError(null);
            }}
          />

          {uploadTab === "file" ? (
            <label>
              <div className="hx-page-sub">选择文件 *</div>
              <input
                ref={fileInputRef}
                type="file"
                style={{ marginTop: "var(--hx-space-1)" }}
                onChange={handleFileSelect}
                accept="image/*,video/*,application/*"
              />
              {sizeConfig && (
                <div className="hx-page-sub" style={{ marginTop: "var(--hx-space-1)" }}>
                  图片≤{sizeConfig.image}MB · 视频≤{sizeConfig.video}MB · 文件≤{sizeConfig.file}MB
                </div>
              )}
            </label>
          ) : (
            <Textarea
              label="文字内容 *"
              value={uploadText}
              onChange={(e) => setUploadText(e.target.value)}
              placeholder="输入要保存为素材的文字内容，上传后名称默认等于这段文字…"
              rows={6}
            />
          )}

          <label>
            <div className="hx-page-sub">访问模式</div>
            <Select
              options={ACCESS_OPTS}
              value={uploadAccessMode}
              onChange={(e) => setUploadAccessMode(e.target.value as MediaAccessMode)}
            />
          </label>

          <label>
            <div className="hx-page-sub">备注（可选）</div>
            <Input
              value={uploadRemark}
              onChange={(e) => setUploadRemark(e.target.value)}
              placeholder="说明用途或来源…"
            />
          </label>
        </div>
      </Modal>

      {/* 编辑弹窗 */}
      <Modal
        open={!!editTarget}
        title={editTarget?.type === "text" ? "编辑文字素材" : "编辑文件信息"}
        onClose={() => { setEditTarget(null); setActionError(null); }}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button onClick={() => void handleSaveEdit()} disabled={saving || !editName}>
              {saving ? "保存中…" : "保存"}
            </Button>
            <Button variant="ghost" onClick={() => { setEditTarget(null); setActionError(null); }}>取消</Button>
          </span>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--hx-space-3)" }}>
          {actionError && <Alert tone="danger">{actionError}</Alert>}

          <label>
            <div className="hx-page-sub">{editTarget?.type === "text" ? "素材名称（上传后仍可修改）" : "文件名 *"}</div>
            <Input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="名称" />
          </label>

          <label>
            <div className="hx-page-sub">访问模式</div>
            <Select
              options={ACCESS_OPTS}
              value={editAccess}
              onChange={(e) => setEditAccess(e.target.value as MediaAccessMode)}
            />
          </label>

          <label>
            <div className="hx-page-sub">备注</div>
            <Input value={editRemark} onChange={(e) => setEditRemark(e.target.value)} placeholder="备注（可选）" />
          </label>
        </div>
      </Modal>
    </div>
  );
}

/** 前端根据 MIME 推断类型（与后端保持一致） */
function detectFrontendType(mime: string): MediaFileType {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime === "text/plain") return "text";
  return "file";
}
