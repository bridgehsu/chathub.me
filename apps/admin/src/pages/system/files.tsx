/*
 * 素材管理：四分类 Tab（图片 / 视频 / 文字 / 文件）分开展示与分页。
 * 图片：缩略图网格 + 弹窗预览；视频：图标卡片 + 弹窗播放；文件：图标卡片 + 下载；文字：表格。
 */
import { useState, useRef, useCallback, useEffect, useMemo, type ReactNode } from "react";
import { Table, Button, Badge, Alert, Input, Modal, Select, Tabs, Textarea } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import {
  listMediaFiles,
  uploadMediaFile,
  patchMediaFile,
  fetchMediaFileText,
  deleteMediaFile,
  getMediaFileUrl,
  getSizeConfig,
} from "../../api/mediaApi";
import type { MediaFile, MediaFileType, MediaAccessMode, MediaSizeConfig } from "../../api/types";
import { readFileAsDecodedText } from "../../textEncoding";
import { t, useLocale } from "../../i18n";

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
    throw new Error(t("当前浏览器不支持复制"));
  }
}

const TYPE_LABEL_KEYS: Record<MediaFileType, string> = {
  image: "图片",
  video: "视频",
  text: "文字",
  file: "文件",
};

const TYPE_TONES: Record<MediaFileType, "success" | "info" | "warning" | "neutral"> = {
  image: "success",
  video: "info",
  text: "warning",
  file: "neutral",
};

const ACCESS_LABEL_KEYS: Record<MediaAccessMode, string> = {
  public: "公开",
  presigned: "临时链接",
};

const CATEGORY_TAB_SPECS: { key: MediaFileType; labelKey: string }[] = [
  { key: "image", labelKey: "图片" },
  { key: "video", labelKey: "视频" },
  { key: "text", labelKey: "文字" },
  { key: "file", labelKey: "文件" },
];

const ACCESS_OPT_SPECS = [
  { value: "presigned", labelKey: "临时链接（1小时）" },
  { value: "public", labelKey: "公开访问" },
];

const PAGE_SIZE_VALUES = ["10", "20", "50", "100"] as const;
const PAGE_SIZE_LABEL_KEYS = ["10 条/页", "20 条/页", "50 条/页", "100 条/页"] as const;

const UPLOAD_TAB_SPECS = [
  { key: "file", labelKey: "文件上传" },
  { key: "text", labelKey: "文字素材" },
] as const;

const TEXT_UPLOAD_TAB_SPECS = [
  { key: "type", labelKey: "输入文字" },
  { key: "txt", labelKey: "上传 txt" },
] as const;

type UploadTabKey = (typeof UPLOAD_TAB_SPECS)[number]["key"];
type TextUploadTabKey = (typeof TEXT_UPLOAD_TAB_SPECS)[number]["key"];
type PageMap = Record<MediaFileType, number>;

const INITIAL_PAGES: PageMap = {
  image: 1,
  video: 1,
  text: 1,
  file: 1,
};
const INITIAL_PAGE_SIZES: PageMap = {
  image: 10,
  video: 10,
  text: 10,
  file: 10,
};

/** 与后端 parseTextSegments 一致：按换行拆分，忽略空行。 */
function parseTextSegments(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function detectFrontendType(mime: string): MediaFileType {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime === "text/plain") return "text";
  return "file";
}

/** 按需拉取媒体 URL（缩略图 / 预览）。 */
function useMediaUrl(fileId: string | null): {
  url: string | null;
  loading: boolean;
  error: boolean;
} {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(fileId));
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!fileId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUrl(null);

      setLoading(false);

      setError(false);
      return;
    }
    let cancelled = false;

    setLoading(true);

    setError(false);

    setUrl(null);
    void getMediaFileUrl(fileId)
      .then((r) => {
        if (!cancelled) {
          setUrl(r.url);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [fileId]);

  return {
    url,
    loading,
    error,
  };
}

function MediaMeta({ file }: { file: MediaFile }) {
  useLocale();
  return (
    <div className="hx-media-card__meta">
      <div className="hx-media-card__name" title={file.name}>
        {truncateText(file.name, 48)}
      </div>
      <div className="hx-media-card__sub">
        {formatSize(file.size)} · {t(ACCESS_LABEL_KEYS[file.access_mode])}
      </div>
      <div className="hx-media-card__sub">{new Date(file.created_at).toLocaleString()}</div>
      {file.remark ? (
        <div className="hx-media-card__sub" title={file.remark}>
          {t("备注：")}
          {truncateText(file.remark, 36)}
        </div>
      ) : null}
      <div className="hx-media-card__sub">
        {t("上传人：")}
        {file.uploaded_by}
      </div>
    </div>
  );
}

function ImageThumb({ fileId, alt }: { fileId: string; alt: string }) {
  useLocale();
  const { url, loading, error } = useMediaUrl(fileId);
  if (loading)
    return (
      <div className="hx-media-card__thumb hx-media-card__thumb--placeholder">{t("加载中…")}</div>
    );
  if (error || !url)
    return (
      <div className="hx-media-card__thumb hx-media-card__thumb--placeholder">{t("无法加载")}</div>
    );
  return <img className="hx-media-card__thumb" src={url} alt={alt} loading="lazy" />;
}

function MediaCardActions({ children }: { children: ReactNode }) {
  return <div className="hx-media-card__actions">{children}</div>;
}

type PreviewState =
  { kind: "image"; file: MediaFile; url: string } | { kind: "video"; file: MediaFile; url: string };

// ── 主组件 ────────────────────────────────────────────────────────────────────

export function FilesPage() {
  const locale = useLocale();
  const { user, matrix } = useAuth();

  const categoryTabs = useMemo(
    () => CATEGORY_TAB_SPECS.map(({ key, labelKey }) => ({ key, label: t(labelKey) })),
    [locale]
  );
  const accessOpts = useMemo(
    () => ACCESS_OPT_SPECS.map(({ value, labelKey }) => ({ value, label: t(labelKey) })),
    [locale]
  );
  const pageSizeOpts = useMemo(
    () =>
      PAGE_SIZE_VALUES.map((value, index) => ({
        value,
        label: t(PAGE_SIZE_LABEL_KEYS[index]),
      })),
    [locale]
  );
  const uploadTabItems = useMemo(
    () => UPLOAD_TAB_SPECS.map(({ key, labelKey }) => ({ key, label: t(labelKey) })),
    [locale]
  );
  const textUploadTabItems = useMemo(
    () => TEXT_UPLOAD_TAB_SPECS.map(({ key, labelKey }) => ({ key, label: t(labelKey) })),
    [locale]
  );
  const canWrite = can(matrix, user?.role ?? null, "MEDIA_WRITE");

  const [activeType, setActiveType] = useState<MediaFileType>("image");
  const [pages, setPages] = useState<PageMap>(INITIAL_PAGES);
  const [pageSizes, setPageSizes] = useState<PageMap>(INITIAL_PAGE_SIZES);
  const [keyword, setKeyword] = useState("");
  const [searchKw, setSearchKw] = useState("");

  const page = pages[activeType];
  const pageSize = pageSizes[activeType];

  const {
    data: result,
    loading,
    error,
    reload,
  } = useAsync(
    () =>
      listMediaFiles({
        type: activeType,
        keyword: searchKw || undefined,
        page,
        page_size: pageSize,
      }),
    [activeType, searchKw, page, pageSize]
  );

  const files = result?.data ?? [];
  const pagination = result?.pagination;

  const [actionError, setActionError] = useState<string | null>(null);
  const [copySuccess, setCopySuccess] = useState<string | null>(null);
  const copyTipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);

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
    try {
      setSizeConfig(await getSizeConfig());
    } catch {
      /* 忽略，后端会校验 */
    }
    setShowUpload(true);
  }, [resetUploadForm]);

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setUploadFile(f);
    if (f && sizeConfig) {
      const type = detectFrontendType(f.type);
      const limitMb = sizeConfig[type];
      if (f.size > limitMb * 1024 * 1024) {
        setActionError(
          t("文件超出 {type} 上限 {limitMb}MB", {
            type: t(TYPE_LABEL_KEYS[type]),
            limitMb,
          })
        );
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
      setActionError(t("请上传 .txt 文件"));
      setUploadFile(null);
      e.target.value = "";
      return;
    }

    if (sizeConfig && f.size > sizeConfig.text * 1024 * 1024) {
      setActionError(t("文件超出文字素材上限 {limit}MB", { limit: sizeConfig.text }));
      setUploadFile(null);
      e.target.value = "";
      return;
    }

    void readFileAsDecodedText(f)
      .then((raw) => {
        const segments = parseTextSegments(raw);
        setTxtPreview(segments);
        if (segments.length === 0) {
          setActionError(t("txt 文件中没有有效文字段落（空行会被忽略）"));
        }
      })
      .catch(() => {
        setActionError(t("无法读取 txt 文件"));
        setUploadFile(null);
        e.target.value = "";
      });
  }

  const canSubmitUploadText =
    textUploadTab === "type"
      ? uploadText.trim().length > 0
      : Boolean(uploadFile) && txtPreview.length > 0;
  const canSubmitUpload = uploadTab === "text" ? canSubmitUploadText : Boolean(uploadFile);

  async function handleUpload() {
    setUploading(true);
    setActionError(null);
    setUploadSuccess(null);
    try {
      let successMsg = t("上传成功");
      let jumpType: MediaFileType = activeType;
      if (uploadTab === "text") {
        if (textUploadTab === "type") {
          const content = uploadText.trim();
          if (!content) return;
          const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
          const file = new File([blob], `typed-text-${Date.now()}.txt`, { type: "text/plain" });
          await uploadMediaFile({
            file,
            accessMode: uploadAccessMode,
            remark: uploadRemark || undefined,
          });
          successMsg = t("已上传 1 条文字素材");
          jumpType = "text";
        } else {
          if (!uploadFile || txtPreview.length === 0) return;
          const res = await uploadMediaFile({
            file: uploadFile,
            accessMode: uploadAccessMode,
            remark: uploadRemark || undefined,
            splitTextLines: true,
            sourceLabel: uploadFile.name,
          });
          const total = res.total ?? res.files?.length ?? txtPreview.length;
          successMsg = t("已批量上传 {total} 条文字素材", { total });
          jumpType = "text";
        }
      } else {
        if (!uploadFile) return;
        jumpType = detectFrontendType(uploadFile.type);
        await uploadMediaFile({
          file: uploadFile,
          accessMode: uploadAccessMode,
          remark: uploadRemark || undefined,
        });
      }
      setShowUpload(false);
      resetUploadForm();
      setUploadSuccess(successMsg);
      setActiveType(jumpType);
      setPages((prev) => ({ ...prev, [jumpType]: 1 }));
      reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : t("上传失败"));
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
      setActionError(e instanceof Error ? e.message : t("加载文字内容失败"));
      setEditTarget(null);
    } finally {
      setEditContentLoading(false);
    }
  }

  const canSaveEdit =
    editTarget?.type === "text"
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
        ...(editTarget.type === "text" ? { content: editContent.trim() } : {}),
      };
      await patchMediaFile(editTarget.id, payload);
      resetEditForm();
      reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : t("保存失败"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(f: MediaFile) {
    // eslint-disable-next-line no-alert
    if (
      !confirm(
        t("确认删除「{name}」？此操作不可恢复。", { name: truncateText(f.name, 40) })
      )
    )
      return;
    setActionError(null);
    try {
      await deleteMediaFile(f.id);
      reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : t("删除失败"));
    }
  }

  async function handleCopyUrl(f: MediaFile) {
    setActionError(null);
    setCopySuccess(null);
    try {
      const { url } = await getMediaFileUrl(f.id);
      await copyToClipboard(url);
      setCopySuccess(t("链接已复制到剪贴板"));
      if (copyTipTimer.current) clearTimeout(copyTipTimer.current);
      copyTipTimer.current = setTimeout(() => setCopySuccess(null), 2500);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : t("获取链接失败"));
    }
  }

  async function openInPagePreview(f: MediaFile, kind: "image" | "video") {
    setActionError(null);
    setPreviewLoadingId(f.id);
    try {
      const { url } = await getMediaFileUrl(f.id);
      setPreview({
        kind,
        file: f,
        url,
      });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : t("获取预览链接失败"));
    } finally {
      setPreviewLoadingId(null);
    }
  }

  async function handleDownload(f: MediaFile) {
    setActionError(null);
    try {
      const { url } = await getMediaFileUrl(f.id);
      const a = document.createElement("a");
      a.href = url;
      a.download = f.name;
      a.target = "_blank";
      a.rel = "noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : t("下载失败"));
    }
  }

  function setPageForActive(next: number) {
    setPages((prev) => ({ ...prev, [activeType]: next }));
  }

  function setPageSizeForActive(next: number) {
    setPageSizes((prev) => ({ ...prev, [activeType]: next }));
    setPages((prev) => ({ ...prev, [activeType]: 1 }));
  }

  function switchType(key: string) {
    setActiveType(key as MediaFileType);
    setActionError(null);
  }

  // ── 文字表格列 ────────────────────────────────────────────────────────────
  const textCols: TableColumn<MediaFile>[] = useMemo(
    () => [
    {
      key: "name",
      header: t("名称 / 内容"),
      render: (r) => (
        <span
          style={{
            wordBreak: "break-word",
            maxWidth: 420,
            display: "inline-block",
          }}
        >
          {truncateText(r.name, 120)}
        </span>
      ),
    },
    {
      key: "type",
      header: t("类型"),
      render: () => <Badge tone={TYPE_TONES.text}>{t(TYPE_LABEL_KEYS.text)}</Badge>,
    },
    {
      key: "size",
      header: t("大小"),
      render: (r) => formatSize(r.size),
    },
    {
      key: "access_mode",
      header: t("访问模式"),
      render: (r) => (
        <Badge tone={r.access_mode === "public" ? "success" : "neutral"}>
          {t(ACCESS_LABEL_KEYS[r.access_mode])}
        </Badge>
      ),
    },
    {
      key: "uploaded_by",
      header: t("上传人"),
      render: (r) => r.uploaded_by,
    },
    {
      key: "created_at",
      header: t("上传时间"),
      render: (r) => new Date(r.created_at).toLocaleString(),
    },
    {
      key: "remark",
      header: t("备注"),
      render: (r) => r.remark ?? "—",
    },
    {
      key: "ops",
      header: t("操作"),
      render: (r) => (
        <span className="hx-row" style={{ gap: "var(--hx-space-1)" }}>
          {canWrite && (
            <Button variant="ghost" onClick={() => void openEdit(r)}>
              {t("编辑")}
            </Button>
          )}
          {canWrite && (
            <Button variant="ghost" onClick={() => void handleDelete(r)}>
              {t("删除")}
            </Button>
          )}
        </span>
      ),
    },
  ],
    [locale, canWrite]
  );

  const totalPages = pagination
    ? Math.max(1, Math.ceil(pagination.total / pagination.page_size))
    : 1;

  function renderMediaGrid(kind: "image" | "video" | "file") {
    return (
      <AsyncView
        loading={loading}
        error={error}
        data={files}
        onRetry={reload}
        isEmpty={(d) => d.length === 0}
        emptyTitle={t("暂无{type}素材", { type: t(TYPE_LABEL_KEYS[kind]) })}
      >
        {(d) => (
          <div className="hx-media-grid">
            {d.map((f) => (
              <article key={f.id} className="hx-media-card">
                {kind === "image" ? (
                  <ImageThumb fileId={f.id} alt={f.name} />
                ) : (
                  <div className={`hx-media-card__icon hx-media-card__icon--${kind}`} aria-hidden>
                    {kind === "video" ? (
                      <svg viewBox="0 0 64 64" width="48" height="48">
                        <rect
                          x="8"
                          y="12"
                          width="48"
                          height="40"
                          rx="6"
                          fill="currentColor"
                          opacity="0.18"
                        />
                        <path d="M26 22v20l18-10z" fill="currentColor" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 64 64" width="48" height="48">
                        <path
                          d="M18 10h20l12 12v32a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V14a4 4 0 0 1 4-4z"
                          fill="currentColor"
                          opacity="0.18"
                        />
                        <path d="M38 10v12h12" fill="none" stroke="currentColor" strokeWidth="3" />
                        <path
                          d="M22 34h20M22 42h14"
                          stroke="currentColor"
                          strokeWidth="3"
                          strokeLinecap="round"
                        />
                      </svg>
                    )}
                  </div>
                )}
                <MediaMeta file={f} />
                <MediaCardActions>
                  {kind === "image" && (
                    <Button
                      variant="ghost"
                      disabled={previewLoadingId === f.id}
                      onClick={() => void openInPagePreview(f, "image")}
                    >
                      {previewLoadingId === f.id ? "…" : t("预览")}
                    </Button>
                  )}
                  {kind === "video" && (
                    <Button
                      variant="ghost"
                      disabled={previewLoadingId === f.id}
                      onClick={() => void openInPagePreview(f, "video")}
                    >
                      {previewLoadingId === f.id ? "…" : t("预览")}
                    </Button>
                  )}
                  {kind === "file" && (
                    <Button variant="ghost" onClick={() => void handleDownload(f)}>
                      {t("下载")}
                    </Button>
                  )}
                  <Button variant="ghost" onClick={() => void handleCopyUrl(f)}>
                    {t("复制链接")}
                  </Button>
                  {canWrite && (
                    <Button variant="ghost" onClick={() => void openEdit(f)}>
                      {t("编辑")}
                    </Button>
                  )}
                  {canWrite && (
                    <Button variant="ghost" onClick={() => void handleDelete(f)}>
                      {t("删除")}
                    </Button>
                  )}
                </MediaCardActions>
              </article>
            ))}
          </div>
        )}
      </AsyncView>
    );
  }

  return (
    <div>
      <div className="hx-page-title">{t("素材管理")}</div>

      <Tabs items={categoryTabs} value={activeType} onChange={switchType} />

      <div className="hx-page-actions" style={{ marginTop: "var(--hx-space-3)" }}>
        <Input
          placeholder={
            activeType === "text" ? t("搜索名称或文字内容…") : t("搜索文件名…")
          }
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              setSearchKw(keyword);
              setPageForActive(1);
            }
          }}
        />
        <Button
          variant="ghost"
          onClick={() => {
            setSearchKw(keyword);
            setPageForActive(1);
          }}
        >
          {t("搜索")}
        </Button>
        {canWrite && <Button onClick={() => void openUpload()}>{t("上传素材")}</Button>}
        <Button variant="ghost" onClick={reload}>
          {t("刷新")}
        </Button>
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
        {activeType === "image" && renderMediaGrid("image")}
        {activeType === "video" && renderMediaGrid("video")}
        {activeType === "file" && renderMediaGrid("file")}
        {activeType === "text" && (
          <AsyncView
            loading={loading}
            error={error}
            data={files}
            onRetry={reload}
            isEmpty={(d) => d.length === 0}
            emptyTitle={t("暂无文字素材")}
          >
            {(d) => <Table columns={textCols} rows={d} rowKey={(r) => r.id} />}
          </AsyncView>
        )}
      </div>

      {pagination && pagination.total > 0 && (
        <div
          className="hx-row"
          style={{
            gap: "var(--hx-space-2)",
            marginTop: "var(--hx-space-3)",
            justifyContent: "center",
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <Select
            options={pageSizeOpts}
            value={String(pageSize)}
            onChange={(e) => setPageSizeForActive(Number(e.target.value) || 10)}
          />
          <Button variant="ghost" disabled={page <= 1} onClick={() => setPageForActive(page - 1)}>
            {t("上一页")}
          </Button>
          <span className="hx-page-sub">
            {t("{typeLabel} · 第 {page} 页 / 共 {totalPages} 页（共 {total} 条）", {
              typeLabel: t(TYPE_LABEL_KEYS[activeType]),
              page,
              totalPages,
              total: pagination.total,
            })}
          </span>
          <Button
            variant="ghost"
            disabled={page >= totalPages}
            onClick={() => setPageForActive(page + 1)}
          >
            {t("下一页")}
          </Button>
        </div>
      )}

      {/* 图片 / 视频预览弹窗 */}
      <Modal
        open={!!preview}
        title={
          preview
            ? t("预览 · {name}", { name: truncateText(preview.file.name, 40) })
            : t("预览")
        }
        onClose={() => setPreview(null)}
        footer={
          preview?.kind === "video" ? (
            <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
              <Button
                variant="secondary"
                onClick={() => {
                  if (preview) window.open(preview.url, "_blank");
                }}
              >
                {t("新窗口打开")}
              </Button>
              <Button variant="ghost" onClick={() => setPreview(null)}>
                {t("关闭")}
              </Button>
            </span>
          ) : (
            <Button variant="ghost" onClick={() => setPreview(null)}>
              {t("关闭")}
            </Button>
          )
        }
      >
        {preview?.kind === "image" && (
          <img
            src={preview.url}
            alt={preview.file.name}
            style={{
              display: "block",
              maxWidth: "100%",
              maxHeight: "70vh",
              margin: "0 auto",
              borderRadius: "var(--hx-radius-md)",
            }}
          />
        )}
        {preview?.kind === "video" && (
          <video
            src={preview.url}
            controls
            playsInline
            autoPlay
            preload="metadata"
            style={{
              display: "block",
              width: "100%",
              maxHeight: "70vh",
              margin: "0 auto",
              borderRadius: "var(--hx-radius-md)",
              background: "#000",
            }}
          />
        )}
      </Modal>

      {/* 上传弹窗 */}
      <Modal
        open={showUpload}
        title={t("上传素材")}
        onClose={() => {
          setShowUpload(false);
          resetUploadForm();
          setActionError(null);
        }}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button onClick={() => void handleUpload()} disabled={uploading || !canSubmitUpload}>
              {uploading ? t("上传中…") : t("确认上传")}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setShowUpload(false);
                resetUploadForm();
                setActionError(null);
              }}
            >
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
          {actionError && <Alert tone="danger">{actionError}</Alert>}

          <Tabs
            items={uploadTabItems}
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
              <div className="hx-page-sub">{t("选择文件 *")}</div>
              <input
                ref={fileInputRef}
                type="file"
                style={{ marginTop: "var(--hx-space-1)" }}
                onChange={handleFileSelect}
                accept="image/*,video/*,application/*"
              />
              {sizeConfig && (
                <div className="hx-page-sub" style={{ marginTop: "var(--hx-space-1)" }}>
                  {t("图片≤{image}MB · 视频≤{video}MB · 文件≤{file}MB", {
                    image: sizeConfig.image,
                    video: sizeConfig.video,
                    file: sizeConfig.file,
                  })}
                </div>
              )}
            </label>
          ) : (
            <>
              <Tabs
                items={textUploadTabItems}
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
                  label={t("文字内容 *")}
                  value={uploadText}
                  onChange={(e) => setUploadText(e.target.value)}
                  placeholder={t(
                    "输入文字内容，上传后将转为 .txt 存入素材库（整段为一条素材）…"
                  )}
                  rows={6}
                />
              ) : (
                <>
                  <label>
                    <div className="hx-page-sub">{t("选择 .txt 文件 *")}</div>
                    <input
                      ref={txtInputRef}
                      type="file"
                      accept=".txt,text/plain"
                      style={{ marginTop: "var(--hx-space-1)" }}
                      onChange={handleTxtFileSelect}
                    />
                    {sizeConfig && (
                      <div className="hx-page-sub" style={{ marginTop: "var(--hx-space-1)" }}>
                        {t("文字素材≤{text}MB · 按换行拆分，每行一条素材", {
                          text: sizeConfig.text,
                        })}
                      </div>
                    )}
                  </label>

                  {txtPreview.length > 0 && (
                    <div>
                      <div className="hx-page-sub">
                        {t("预览（共 {count} 条，上传后自动标注序号）", {
                          count: txtPreview.length,
                        })}
                      </div>
                      <div
                        style={{
                          marginTop: "var(--hx-space-1)",
                          maxHeight: 160,
                          overflow: "auto",
                          padding: "var(--hx-space-2)",
                          borderRadius: "var(--hx-radius-md)",
                          border: "1px solid var(--hx-border-subtle)",
                          fontSize: "var(--hx-font-size-sm)",
                        }}
                      >
                        {txtPreview.map((seg, i) => (
                          // txtPreview 是文本分段数组，无稳定唯一 ID，用 index 是唯一可行选择。
                          // eslint-disable-next-line react/no-array-index-key
                          <div key={i} style={{ marginBottom: "var(--hx-space-1)" }}>
                            <Badge tone="neutral">#{i + 1}</Badge> {truncateText(seg, 100)}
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
              {uploadTab === "text" && textUploadTab === "txt"
                ? t("批次备注（可选，会附加到每条素材）")
                : t("备注（可选）")}
            </div>
            <Input
              value={uploadRemark}
              onChange={(e) => setUploadRemark(e.target.value)}
              placeholder={
                uploadTab === "text" && textUploadTab === "txt"
                  ? t("例如：活动话术批次 A")
                  : t("说明用途或来源…")
              }
            />
          </label>

          <label>
            <div className="hx-page-sub">{t("访问模式")}</div>
            <Select
              options={accessOpts}
              value={uploadAccessMode}
              onChange={(e) => setUploadAccessMode(e.target.value as MediaAccessMode)}
            />
          </label>
        </div>
      </Modal>

      {/* 编辑弹窗 */}
      <Modal
        open={!!editTarget}
        title={
          editTarget?.type === "text" ? t("编辑文字素材") : t("编辑文件信息")
        }
        onClose={() => {
          resetEditForm();
          setActionError(null);
        }}
        footer={
          <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
            <Button onClick={() => void handleSaveEdit()} disabled={saving || !canSaveEdit}>
              {saving ? t("保存中…") : t("保存")}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                resetEditForm();
                setActionError(null);
              }}
            >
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
          {actionError && <Alert tone="danger">{actionError}</Alert>}

          {editTarget?.type === "text" &&
            (editContentLoading ? (
              <div className="hx-page-sub">{t("加载文字内容…")}</div>
            ) : (
              <Textarea
                label={t("文字内容 *")}
                value={editContent}
                onChange={(e) => setEditContent(e.target.value)}
                placeholder={t(
                  "修改后将更新 MinIO 中的 txt 文件，桌面端发送时使用最新内容"
                )}
                rows={8}
              />
            ))}

          <label>
            <div className="hx-page-sub">
              {editTarget?.type === "text"
                ? t("素材名称（列表展示用，可与正文不同）")
                : t("文件名 *")}
            </div>
            <Input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder={t("名称")}
            />
            {editTarget?.type === "text" && !editContentLoading && (
              <Button
                variant="ghost"
                style={{ marginTop: "var(--hx-space-1)" }}
                onClick={() => {
                  const normalized = editContent.trim().replace(/\s+/g, " ");
                  setEditName(
                    normalized.length <= 255 ? normalized : `${normalized.slice(0, 252)}...`
                  );
                }}
              >
                {t("用内容更新名称")}
              </Button>
            )}
          </label>

          <label>
            <div className="hx-page-sub">{t("访问模式")}</div>
            <Select
              options={accessOpts}
              value={editAccess}
              onChange={(e) => setEditAccess(e.target.value as MediaAccessMode)}
            />
          </label>

          <label>
            <div className="hx-page-sub">{t("备注")}</div>
            <Input
              value={editRemark}
              onChange={(e) => setEditRemark(e.target.value)}
              placeholder={t("备注（可选）")}
            />
          </label>
        </div>
      </Modal>
    </div>
  );
}
