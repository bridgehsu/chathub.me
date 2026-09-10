import { useMemo, useState } from "react";
import { Badge, Button, Input, Modal, Select, Table } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { AsyncView } from "../../components/AsyncView";
import { useAsync } from "../../hooks/useAsync";
import { listCrashReports } from "../../api/crashReportsApi";
import type { ClientCrashReport } from "../../api/types";
import { t, useLocale } from "../../i18n";

const PAGE_SIZE = 20;

export function CrashReportsPage() {
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [type, setType] = useState("");
  const [platform, setPlatform] = useState("");
  const [appVersion, setAppVersion] = useState("");
  const [userId, setUserId] = useState("");
  const [detail, setDetail] = useState<ClientCrashReport | null>(null);

  const TYPE_OPTIONS = useMemo(
    () => [
      { value: "", label: t("全部类型") },
      { value: "main_exception", label: t("主进程未捕获异常") },
      { value: "main_rejection", label: t("主进程未处理 Promise") },
      { value: "renderer_exception", label: t("页面未捕获异常") },
      { value: "renderer_rejection", label: t("页面未处理 Promise") },
      { value: "renderer_crashed", label: t("渲染进程崩溃") },
      { value: "child_process_gone", label: t("辅助进程退出") },
      { value: "previous_run_crashed", label: t("上次异常终止") },
    ],
    [locale]
  );

  function typeLabel(crashType: string): string {
    return TYPE_OPTIONS.find((item) => item.value === crashType)?.label ?? crashType;
  }

  const reports = useAsync(
    () =>
      listCrashReports({
        page,
        page_size: PAGE_SIZE,
        type: type || undefined,
        platform: platform || undefined,
        app_version: appVersion.trim() || undefined,
        user_id: userId.trim() || undefined,
      }),
    [page, type, platform, appVersion, userId]
  );
  const total = reports.data?.total ?? 0;
  const hasNext = page * PAGE_SIZE < total;

  const columns: TableColumn<ClientCrashReport>[] = useMemo(
    () => [
      {
        key: "sequence",
        header: t("序号"),
        render: (_row, index) => (page - 1) * PAGE_SIZE + index + 1,
      },
      {
        key: "occurred_at",
        header: t("崩溃时间"),
        render: (row) => new Date(row.occurred_at).toLocaleString(),
      },
      {
        key: "type",
        header: t("类型"),
        render: (row) => <Badge tone="danger">{typeLabel(row.type)}</Badge>,
      },
      { key: "process", header: t("进程") },
      {
        key: "reason",
        header: t("原因"),
        render: (row) => row.reason || row.error_name || "—",
      },
      {
        key: "detail",
        header: t("报错信息"),
        render: (row) => (
          <Button type="button" variant="ghost" onClick={() => setDetail(row)}>
            {t("查看详情")}
          </Button>
        ),
      },
      {
        key: "app_version",
        header: t("应用版本"),
        render: (row) => (
          <div>
            {row.app_version}
            <div className="hx-page-sub">Electron {row.electron_version}</div>
          </div>
        ),
      },
      { key: "platform", header: t("平台") },
      {
        key: "user_id",
        header: t("用户 ID"),
        render: (row) => <span className="hx-page-sub">{row.user_id}</span>,
      },
    ],
    [page, locale]
  );

  const reset = () => {
    setPage(1);
    setType("");
    setPlatform("");
    setAppVersion("");
    setUserId("");
  };

  return (
    <div>
      <div className="hx-page-title">{t("崩溃日志")}</div>
      <div className="hx-page-actions" style={{ flexWrap: "wrap", gap: "var(--hx-space-2)" }}>
        <Select
          options={TYPE_OPTIONS}
          value={type}
          onChange={(event) => {
            setPage(1);
            setType(event.target.value);
          }}
        />
        <Select
          options={[
            { value: "", label: t("全部平台") },
            { value: "darwin", label: "macOS" },
            { value: "win32", label: "Windows" },
            { value: "linux", label: "Linux" },
          ]}
          value={platform}
          onChange={(event) => {
            setPage(1);
            setPlatform(event.target.value);
          }}
        />
        <Input
          placeholder={t("应用版本")}
          value={appVersion}
          onChange={(event) => {
            setPage(1);
            setAppVersion(event.target.value);
          }}
        />
        <Input
          placeholder={t("用户 ID")}
          value={userId}
          onChange={(event) => {
            setPage(1);
            setUserId(event.target.value);
          }}
        />
        <Button
          variant="secondary"
          disabled={!type && !platform && !appVersion && !userId}
          onClick={reset}
        >
          {t("重置")}
        </Button>
      </div>
      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <AsyncView
          loading={reports.loading}
          error={reports.error}
          data={reports.data}
          onRetry={reports.reload}
          isEmpty={(data) => data.data.length === 0}
          emptyTitle={t("暂无崩溃日志")}
          emptyDescription={t("桌面端发生异常并在下次登录后上报时，会显示在这里。")}
        >
          {(data) => (
            <>
              <Table columns={columns} rows={data.data} rowKey={(row) => row.id} />
              <div
                className="hx-row"
                style={{
                  gap: "var(--hx-space-2)",
                  marginTop: "var(--hx-space-3)",
                  alignItems: "center",
                }}
              >
                <Button
                  variant="ghost"
                  disabled={page <= 1}
                  onClick={() => setPage((value) => value - 1)}
                >
                  {t("上一页")}
                </Button>
                <span className="hx-page-sub">
                  {t("第 {page} 页 · 共 {total} 条", { page, total })}
                </span>
                <Button
                  variant="ghost"
                  disabled={!hasNext}
                  onClick={() => setPage((value) => value + 1)}
                >
                  {t("下一页")}
                </Button>
              </div>
            </>
          )}
        </AsyncView>
      </div>

      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={t("崩溃详情")}
        style={{ height: "50vh", width: "min(800px, calc(100vw - 32px))" }}
        footer={
          <Button type="button" variant="ghost" onClick={() => setDetail(null)}>
            {t("关闭")}
          </Button>
        }
      >
        {detail ? (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--hx-space-3)",
              minHeight: 0,
              flex: "1 1 auto",
            }}
          >
            <div className="hx-page-sub">
              {typeLabel(detail.type)} · {detail.process} ·{" "}
              {new Date(detail.occurred_at).toLocaleString()}
            </div>
            <div>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{t("错误类型")}</div>
              <div>{detail.error_name || "—"}</div>
            </div>
            <div>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{t("原因 / 位置")}</div>
              <div style={{ wordBreak: "break-word" }}>{detail.reason || "—"}</div>
            </div>
            {typeof detail.exit_code === "number" ? (
              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{t("退出码")}</div>
                <div>{detail.exit_code}</div>
              </div>
            ) : null}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
                flex: "1 1 auto",
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                {t("调用栈（已脱敏，不含异常原文）")}
              </div>
              <pre
                style={{
                  margin: 0,
                  flex: "1 1 auto",
                  minHeight: 120,
                  overflow: "auto",
                  padding: "var(--hx-space-3)",
                  background: "var(--hx-bg-space-900)",
                  border: "1px solid var(--hx-border-subtle)",
                  borderRadius: "var(--hx-radius-md)",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  fontSize: "var(--hx-fs-12)",
                  lineHeight: 1.5,
                }}
              >
                {detail.stack?.trim() ||
                  t(
                    "（无堆栈：可能是进程被强杀 / 原生崩溃，仅留下次启动的 unclean_exit 痕迹）"
                  )}
              </pre>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
