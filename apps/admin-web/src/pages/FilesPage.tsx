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
  patchMediaFile,
  fetchMediaFileText,
  deleteMediaFile,
  getMediaFileUrl,
  getSizeConfig
} from "../api/mediaApi";
import type { MediaFile, MediaFileType, MediaAccessMode, MediaSizeConfig } from "../api/types";
import { readFileAsDecodedText } from "../textEncoding";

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

async function copyToClipboard(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const el = document.createElement("textarea");
  el.value = text;
  el.style.position = "fixed";
  el.style.opacity = "0";
  el.style.left = "-9999px";
  document.body.appendChild(el);
  el.focus();
  el.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(el);
  if (!ok) {
    throw new Error("当前浏览器不支持复制");
  }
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

const PAGE_SIZE_OPTS = [
  { value: "10", label: "10 条/页" },
  { value: "20", label: "20 条/页" },
  { value: "50", label: "50 条/页" },
  { value: "100", label: "100 条/页" }
];

const UPLOAD_TAB_ITEMS = [
  { key: "file", label: "文件上传" },
  { key: "text", label: "文字素材" }
] as const;

const TEXT_UPLOAD_TAB_ITEMS = [
  { key: "type", label: "输入文字" },
  { key: "txt", label: "上传 txt" }
] as const;

type UploadTabKey = (typeof UPLOAD_TAB_ITEMS)[number]["key"];
type TextUploadTabKey = (typeof TEXT_UPLOAD_TAB_ITEMS)[number]["key"];

/** 与后端 parseTextSegments 一致：按换行拆分，忽略空行。 */
function parseTextSegments(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

// ── 主组件 ────────────────────────────────────────────────────────────────────

export function FilesPage() {
  const { user, matrix } = useAuth();
  const canWrite = can(matrix, user?.role ?? null, "MEDIA_WRITE");

  // 筛选
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [keyword, setKeyword] = useState<string>("");
  const [searchKw, setSearchKw] = useState<string>("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const { data: result, loading, error, reload } = useAsync(
    () => listMediaFiles({ type: typeFilter || undefined, keyword: searchKw || undefined, page, page_size: pageSize }),
    [typeFilter, searchKw, page, pageSize]
  );

  const files = result?.data ?? [];
  const pagination = result?.pagination;

  const [actionError, setActionError] = useState<string | null>(null);
  const [copySuccess, setCopySuccess] = useState<string | null>(null);
  const copyTipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── 上传弹窗 ──────────────────────────────────────────────────────────────
  const [showUpload, setShowUpload] = useState(false);
  const [uploadTab, setUploadTab] = useState<UploadTabKey>("file");
  const [textUploadTab, setTextUploadTab] = useState<TextUploadTabKey>("type");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadText, setUploadText] = useState("");
  const [txtPreview, setTxtPreview] = useState<string[]>([]);
  const [uploadAccessMode, setUploadAccessMode] = useState<MediaAccessMode>("presigned");
  const [uploadRemark, setUploadRemark] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [sizeConfig, setSizeConfig] = useState<MediaSizeConfig | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const txtInputRef = useRef<HTMLInputElement>(null);

  const resetUploadForm = useCallback(() => {
    setUploadFile(null);
    setUploadText("");
    setTxtPreview([]);
    setUploadRemark("");
    setUploadAccessMode("presigned");
    setUploadTab("file");
    setTextUploadTab("type");
    setUploadSuccess(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (txtInputRef.current) txtInputRef.current.value = "";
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

  function handleTxtFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setUploadFile(f);
    setTxtPreview([]);
    setActionError(null);
    if (!f) return;

    if (!f.name.toLowerCase().endsWith(".txt") && f.type !== "text/plain") {
      setActionError("请上传 .txt 文件");
      setUploadFile(null);
      e.target.value = "";
      return;
    }

    if (sizeConfig && f.size > sizeConfig.text * 1024 * 1024) {
      setActionError(`文件超出文字素材上限 ${sizeConfig.text}MB`);
      setUploadFile(null);
      e.target.value = "";
      return;
    }

    void readFileAsDecodedText(f).then((raw) => {
      const segments = parseTextSegments(raw);
      setTxtPreview(segments);
      if (segments.length === 0) {
        setActionError("txt 文件中没有有效文字段落（空行会被忽略）");
      }
    }).catch(() => {
      setActionError("无法读取 txt 文件");
      setUploadFile(null);
      e.target.value = "";
    });
  }

  const canSubmitUpload = uploadTab === "text"
    ? textUploadTab === "type"
      ? uploadText.trim().length > 0
      : Boolean(uploadFile) && txtPreview.length > 0
    : Boolean(uploadFile);

  async function handleUpload() {
    setUploading(true);
    setActionError(null);
    setUploadSuccess(null);
    try {
      let successMsg = "上传成功";
      if (uploadTab === "text") {
        if (textUploadTab === "type") {
          const content = uploadText.trim();
          if (!content) return;
          const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
          const file = new File([blob], `typed-text-${Date.now()}.txt`, { type: "text/plain" });
          await uploadMediaFile({
            file,
            accessMode: uploadAccessMode,
            remark: uploadRemark || undefined
          });
          successMsg = "已上传 1 条文字素材";
        } else {
          if (!uploadFile || txtPreview.length === 0) return;
          const res = await uploadMediaFile({
            file: uploadFile,
            accessMode: uploadAccessMode,
            remark: uploadRemark || undefined,
            splitTextLines: true,
            sourceLabel: uploadFile.name
          });
          const total = res.total ?? res.files?.length ?? txtPreview.length;
          successMsg = `已批量上传 ${total} 条文字素材`;
        }
      } else {
        if (!uploadFile) return;
        await uploadMediaFile({ file: uploadFile, accessMode: uploadAccessMode, remark: uploadRemark || undefined });
      }
      setShowUpload(false);
      resetUploadForm();
      setUploadSuccess(successMsg);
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
  const [editContent, setEditContent] = useState("");
  const [editContentLoading, setEditContentLoading] = useState(false);
  const [editRemark, setEditRemark] = useState("");
  const [editAccess, setEditAccess] = useState<MediaAccessMode>("presigned");
  const [saving, setSaving] = useState(false);

  function resetEditForm() {
    setEditTarget(null);
    setEditName("");
    setEditContent("");
    setEditContentLoading(false);
    setEditRemark("");
    setEditAccess("presigned");
  }

  async function openEdit(f: MediaFile) {
    setEditTarget(f);
    setEditName(f.name);
    setEditRemark(f.remark ?? "");
    setEditAccess(f.access_mode);
    setEditContent("");
    setEditContentLoading(f.type === "text");
    setActionError(null);

    if (f.type !== "text") return;

    try {
      const text = await fetchMediaFileText(f.id);
      setEditContent(text);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "加载文字内容失败");
      setEditTarget(null);
    } finally {
      setEditContentLoading(false);
    }
  }

  const canSaveEdit = editTarget?.type === "text"
    ? Boolean(editName.trim()) && editContent.trim().length > 0 && !editContentLoading
    : Boolean(editName.trim());

  async function handleSaveEdit() {
    if (!editTarget || !canSaveEdit) return;
    setSaving(true);
    setActionError(null);
    try {
      const payload = {
        name: editName.trim(),
        remark: editRemark || null,
        access_mode: editAccess,
        ...(editTarget.type === "text" ? { content: editContent.trim() } : {})
      };
      await patchMediaFile(editTarget.id, payload);
      resetEditForm();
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
    setCopySuccess(null);
    try {
      const { url } = await getMediaFileUrl(f.id);
      await copyToClipboard(url);
      setCopySuccess("链接已复制到剪贴板");
      if (copyTipTimer.current) clearTimeout(copyTipTimer.current);
      copyTipTimer.current = setTimeout(() => setCopySuccess(null), 2500);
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
          {canWrite && <Button variant="ghost" onClick={() => void openEdit(r)}>编辑</Button>}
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

      {copySuccess && (
        <div style={{ marginTop: "var(--hx-space-2)" }}>
          <Alert tone="success">{copySuccess}</Alert>
        </div>
      )}

      {uploadSuccess && (
        <div style={{ marginTop: "var(--hx-space-2)" }}>
          <Alert tone="success">{uploadSuccess}</Alert>
        </div>
      )}

      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView loading={loading} error={error} data={files} onRetry={reload} isEmpty={(d) => d.length === 0} emptyTitle="暂无素材">
          {(d) => <Table columns={cols} rows={d} rowKey={(r) => r.id} />}
        </AsyncView>
      </div>

      {/* 分页 */}
      {pagination && pagination.total > 0 && (
        <div className="hx-row" style={{ gap: "var(--hx-space-2)", marginTop: "var(--hx-space-3)", justifyContent: "center", alignItems: "center", flexWrap: "wrap" }}>
          <Select
            options={PAGE_SIZE_OPTS}
            value={String(pageSize)}
            onChange={(e) => {
              setPageSize(Number(e.target.value) || 10);
              setPage(1);
            }}
          />
          <Button variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</Button>
          <span className="hx-page-sub">
            第 {page} 页 / 共 {Math.max(1, Math.ceil(pagination.total / pagination.page_size))} 页
            （共 {pagination.total} 条）
          </span>
          <Button
            variant="ghost"
            disabled={page >= Math.ceil(pagination.total / pagination.page_size)}
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </Button>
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
              setUploadFile(null);
              setTxtPreview([]);
              if (fileInputRef.current) fileInputRef.current.value = "";
              if (txtInputRef.current) txtInputRef.current.value = "";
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
            <>
              <Tabs
                items={[...TEXT_UPLOAD_TAB_ITEMS]}
                value={textUploadTab}
                onChange={(key) => {
                  setTextUploadTab(key as TextUploadTabKey);
                  setActionError(null);
                  setUploadFile(null);
                  setTxtPreview([]);
                  if (txtInputRef.current) txtInputRef.current.value = "";
                }}
              />

              {textUploadTab === "type" ? (
                <Textarea
                  label="文字内容 *"
                  value={uploadText}
                  onChange={(e) => setUploadText(e.target.value)}
                  placeholder="输入文字内容，上传后将转为 .txt 存入素材库（整段为一条素材）…"
                  rows={6}
                />
              ) : (
                <>
                  <label>
                    <div className="hx-page-sub">选择 .txt 文件 *</div>
                    <input
                      ref={txtInputRef}
                      type="file"
                      accept=".txt,text/plain"
                      style={{ marginTop: "var(--hx-space-1)" }}
                      onChange={handleTxtFileSelect}
                    />
                    {sizeConfig && (
                      <div className="hx-page-sub" style={{ marginTop: "var(--hx-space-1)" }}>
                        文字素材≤{sizeConfig.text}MB · 按换行拆分，每行一条素材
                      </div>
                    )}
                  </label>

                  {txtPreview.length > 0 && (
                    <div>
                      <div className="hx-page-sub">预览（共 {txtPreview.length} 条，上传后自动标注序号）</div>
                      <div
                        style={{
                          marginTop: "var(--hx-space-1)",
                          maxHeight: 160,
                          overflow: "auto",
                          padding: "var(--hx-space-2)",
                          borderRadius: "var(--hx-radius-md)",
                          border: "1px solid var(--hx-border-subtle)",
                          fontSize: "var(--hx-font-size-sm)"
                        }}
                      >
                        {txtPreview.map((seg, i) => (
                          <div key={i} style={{ marginBottom: "var(--hx-space-1)" }}>
                            <Badge tone="neutral">#{i + 1}</Badge>{" "}
                            {truncateText(seg, 100)}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          <label>
            <div className="hx-page-sub">
              {uploadTab === "text" && textUploadTab === "txt" ? "批次备注（可选，会附加到每条素材）" : "备注（可选）"}
            </div>
            <Input
              value={uploadRemark}
              onChange={(e) => setUploadRemark(e.target.value)}
              placeholder={uploadTab === "text" && textUploadTab === "txt" ? "例如：活动话术批次 A" : "说明用途或来源…"}
            />
          </label>

          <label>
            <div className="hx-page-sub">访问模式</div>
            <Select
              options={ACCESS_OPTS}
              value={uploadAccessMode}
              onChange={(e) => setUploadAccessMode(e.target.value as MediaAccessMode)}
            />
          </label>
        </div>
      </Modal>

      {/* 编辑弹窗 */}
      <Modal
        open={!!editTarget}
        title={editTarget?.type === "text" ? "编辑文字素材" : "编辑文件信息"}
        onClose={() => { resetEditForm(); setActionError(null); }}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button onClick={() => void handleSaveEdit()} disabled={saving || !canSaveEdit}>
              {saving ? "保存中…" : "保存"}
            </Button>
            <Button variant="ghost" onClick={() => { resetEditForm(); setActionError(null); }}>取消</Button>
          </span>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--hx-space-3)" }}>
          {actionError && <Alert tone="danger">{actionError}</Alert>}

          {editTarget?.type === "text" && (
            editContentLoading ? (
              <div className="hx-page-sub">加载文字内容…</div>
            ) : (
              <Textarea
                label="文字内容 *"
                value={editContent}
                onChange={(e) => setEditContent(e.target.value)}
                placeholder="修改后将更新 MinIO 中的 txt 文件，桌面端发送时使用最新内容"
                rows={8}
              />
            )
          )}

          <label>
            <div className="hx-page-sub">
              {editTarget?.type === "text" ? "素材名称（列表展示用，可与正文不同）" : "文件名 *"}
            </div>
            <Input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="名称" />
            {editTarget?.type === "text" && !editContentLoading && (
              <Button
                variant="ghost"
                style={{ marginTop: "var(--hx-space-1)" }}
                onClick={() => {
                  const normalized = editContent.trim().replace(/\s+/g, " ");
                  setEditName(normalized.length <= 255 ? normalized : `${normalized.slice(0, 252)}...`);
                }}
              >
                用内容更新名称
              </Button>
            )}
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
