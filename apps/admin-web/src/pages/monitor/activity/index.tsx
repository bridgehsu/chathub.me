import { useEffect, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  DateRangePicker,
  IconDesktop,
  Input,
  MonitorThemeProvider,
  Select,
  Table,
  Tabs,
  type TableColumn,
} from "../components/AntdUi";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  getMonitorAppUsage,
  listMonitorActivity,
  listMonitorDevices,
} from "../../../api/monitorApi";
import type {
  MonitorActivityEvent,
  MonitorActivityEventType,
  MonitorAppUsage,
} from "../../../api/types";
import { AsyncView } from "../../../components/AsyncView";
import { Pagination } from "../../../components/Pagination";
import { useAsync } from "../../../hooks/useAsync";
import { t, useLocale } from "../../../i18n";

const PAGE_SIZE = 50;

function asIso(value: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString();
}
export function MonitorActivityPage() {
  useLocale();
  const navigate = useNavigate();
  const eventLabels: Record<MonitorActivityEventType, string> = {
    app_focus: t("应用切换"),
    process_start: t("进程启动"),
    process_stop: t("进程退出"),
    user_idle: t("用户空闲"),
    user_active: t("用户恢复活动"),
  };
  function formatDuration(seconds: number): string {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const rest = seconds % 60;
    if (hours) return t("{hours}小时{minutes}分", { hours, minutes });
    if (minutes) return t("{minutes}分{rest}秒", { minutes, rest });
    return t("{rest}秒", { rest });
  }
  const [searchParams] = useSearchParams();
  const lockedDeviceId = searchParams.get("device") ?? "";
  const lockedDeviceName = searchParams.get("name") ?? "";
  const isDeviceLocked = Boolean(lockedDeviceId);
  const [deviceId, setDeviceId] = useState(lockedDeviceId);
  const [eventType, setEventType] = useState<"" | MonitorActivityEventType>("");
  const [appName, setAppName] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [query, setQuery] = useState({
    deviceId: lockedDeviceId,
    eventType: "" as "" | MonitorActivityEventType,
    appName: "",
    dateFrom: "",
    dateTo: "",
  });
  const [page, setPage] = useState(1);
  const [usagePage, setUsagePage] = useState(1);
  const [activeTab, setActiveTab] = useState<"timeline" | "usage">("timeline");
  const devices = useAsync(
    () => (isDeviceLocked ? Promise.resolve({ data: [], total: 0 }) : listMonitorDevices({ page: 1, page_size: 100 })),
    [isDeviceLocked]
  );
  const activity = useAsync(
    () =>
      query.deviceId
        ? listMonitorActivity(query.deviceId, {
            event_type: query.eventType || undefined,
            app_name: query.appName || undefined,
            date_from: asIso(query.dateFrom),
            date_to: asIso(query.dateTo),
            page,
            page_size: PAGE_SIZE,
          })
        : Promise.resolve({ data: [], total: 0 }),
    [query, page]
  );
  const usage = useAsync(
    () =>
      query.deviceId
        ? getMonitorAppUsage({
            device_id: query.deviceId,
            date_from: asIso(query.dateFrom),
            date_to: asIso(query.dateTo),
            page: usagePage,
            page_size: 20,
          })
        : Promise.resolve({
            data: [],
            total: 0,
            total_seconds: 0,
            scanned: 0,
            truncated: false,
          }),
    [query, usagePage]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDeviceId(lockedDeviceId);

    setQuery((value) => ({ ...value, deviceId: lockedDeviceId }));

    setPage(1);

    setUsagePage(1);
  }, [lockedDeviceId]);

  function runQuery(next: typeof query) {
    setPage(1);
    setUsagePage(1);
    setQuery(next);
    if (JSON.stringify(next) === JSON.stringify(query)) {
      activity.reload();
      usage.reload();
    }
  }
  function applyQuery() {
    const next = {
      deviceId,
      eventType,
      appName: appName.trim(),
      dateFrom,
      dateTo,
    };
    runQuery(next);
  }
  function changeDevice(nextDeviceId: string) {
    setDeviceId(nextDeviceId);
    runQuery({
      deviceId: nextDeviceId,
      eventType,
      appName: appName.trim(),
      dateFrom,
      dateTo,
    });
  }
  function changeEventType(nextEventType: "" | MonitorActivityEventType) {
    setEventType(nextEventType);
    runQuery({
      deviceId,
      eventType: nextEventType,
      appName: appName.trim(),
      dateFrom,
      dateTo,
    });
  }
  function resetQuery() {
    const nextDeviceId = isDeviceLocked ? lockedDeviceId : "";
    setDeviceId(nextDeviceId);
    setEventType("");
    setAppName("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
    setUsagePage(1);
    setQuery({
      deviceId: nextDeviceId,
      eventType: "",
      appName: "",
      dateFrom: "",
      dateTo: "",
    });
  }

  const eventColumns: TableColumn<MonitorActivityEvent>[] = [
    {
      key: "event_ts",
      header: t("发生时间"),
      render: (row) => formatDate(row.event_ts),
    },
    {
      key: "event_type",
      header: t("事件类型"),
      render: (row) => <Badge tone="info">{eventLabels[row.event_type]}</Badge>,
    },
    {
      key: "app_name",
      header: t("应用"),
      render: (row) => row.app_name ?? "—",
    },
    {
      key: "window_title",
      header: t("窗口标题"),
      render: (row) => (
        <span className="hx-activity-title" title={row.window_title ?? ""}>
          {row.window_title ?? "—"}
        </span>
      ),
    },
    {
      key: "process_id",
      header: t("进程号"),
      render: (row) => row.process_id ?? "—",
    },
    {
      key: "received_at",
      header: t("接收时间"),
      render: (row) => formatDate(row.received_at),
    },
  ];
  const usageColumns: TableColumn<MonitorAppUsage>[] = [
    { key: "app_name", header: t("应用名称") },
    {
      key: "total_seconds",
      header: t("使用时长"),
      render: (row) => formatDuration(row.total_seconds),
    },
    { key: "focus_count", header: t("切换次数") },
  ];
  const total = activity.data?.total ?? 0;
  const deviceOptions = [
    { value: "", label: t("请选择终端") },
    ...(devices.data?.data ?? []).map((device) => ({ value: device.id, label: device.name })),
  ];
  const displayDeviceName =
    lockedDeviceName ||
    devices.data?.data.find((device) => device.id === lockedDeviceId)?.name ||
    lockedDeviceId;
  const totalUsageSeconds = usage.data?.total_seconds ?? 0;
  const latestEvent = activity.data?.data[0]?.event_ts;
  const usageDurationLoaded = usage.loading ? "—" : formatDuration(totalUsageSeconds);
  const usageDurationDisplay = query.deviceId ? usageDurationLoaded : "—";

  return (
    <MonitorThemeProvider>
      <div>
        <div className="hx-monitor-software-header">
          <div className="hx-page-title">
            {t("终端行为")}
            {isDeviceLocked && displayDeviceName ? ` · ${displayDeviceName}` : ""}
          </div>
          <Button variant="secondary" onClick={() => navigate("/devices")}>
            {t("返回设备管理")}
          </Button>
        </div>
        <div className="hx-activity-filter-panel">
          <div className="hx-activity-filters">
            {!isDeviceLocked && (
              <Select
                value={deviceId}
                onChange={(event) => changeDevice(event.target.value)}
                options={deviceOptions}
              />
            )}
            <DateRangePicker
              start={dateFrom}
              end={dateTo}
              onStartChange={(event) => setDateFrom(event.target.value)}
              onEndChange={(event) => setDateTo(event.target.value)}
            />
            <Select
              value={eventType}
              onChange={(event) =>
                changeEventType(event.target.value as "" | MonitorActivityEventType)
              }
              options={[
                { value: "", label: t("全部事件类型") },
                ...Object.entries(eventLabels).map(([value, label]) => ({ value, label })),
              ]}
            />
            <Input
              value={appName}
              onChange={(event) => setAppName(event.target.value)}
              placeholder={t("应用名称")}
            />
            <Button variant="secondary" onClick={applyQuery}>
              {t("查询")}
            </Button>
            <Button
              variant="secondary"
              disabled={
                !isDeviceLocked &&
                !deviceId &&
                !eventType &&
                !appName &&
                !dateFrom &&
                !dateTo
              }
              onClick={resetQuery}
            >
              {t("重置")}
            </Button>
          </div>
        </div>

        <div className="hx-activity-summary" aria-label={t("行为概览")}>
          <div className="hx-activity-summary__item">
            <span>{t("活跃应用")}</span>
            <strong>{query.deviceId ? (usage.data?.total ?? "—") : "—"}</strong>
          </div>
          <div className="hx-activity-summary__item">
            <span>{t("累计使用时长")}</span>
            <strong>{usageDurationDisplay}</strong>
          </div>
          <div className="hx-activity-summary__item">
            <span>{t("行为记录")}</span>
            <strong>{query.deviceId ? total.toLocaleString() : t("请选择终端")}</strong>
          </div>
          <div className="hx-activity-summary__item">
            <span>{t("最近活动")}</span>
            <strong className="hx-activity-summary__date">
              {latestEvent ? formatDate(latestEvent) : "—"}
            </strong>
          </div>
        </div>

        {usage.data?.truncated && (
          <Alert tone="warning">
            {t("应用使用时长仅聚合了最近 {count} 条事件，请缩小时间范围以获取完整结果。", {
              count: usage.data.scanned.toLocaleString(),
            })}
          </Alert>
        )}
        <div className="hx-monitor-table-panel hx-activity-tabs-panel">
          <Tabs
            items={[
              { key: "timeline", label: t("行为时间线") },
              // { key: "usage", label: t("应用使用排行") },
            ]}
            value={activeTab}
            onChange={(tab) => setActiveTab(tab as "timeline" | "usage")}
          />
          {activeTab === "timeline" && (
            <>
              {query.deviceId && (
                <div className="hx-activity-tab-meta">
                  <Badge tone="neutral">
                    {t("{count} 条", { count: total.toLocaleString() })}
                  </Badge>
                </div>
              )}
              {!query.deviceId ? (
                <div className="hx-activity-empty">
                  <IconDesktop size={28} />
                  <span>{t("请选择一台终端后查看其行为时间线。")}</span>
                </div>
              ) : (
                <div className="hx-monitor-table-panel__body">
                  <AsyncView
                    loading={activity.loading}
                    error={activity.error}
                    data={activity.data}
                    onRetry={activity.reload}
                    isEmpty={(data) => data.data.length === 0}
                    emptyTitle={t("暂无行为记录")}
                    emptyDescription={t("等待该终端上报行为事件，或调整筛选条件。")}
                  >
                    {(data) => (
                      <>
                        <Table columns={eventColumns} rows={data.data} rowKey={(row) => row.id} />
                        <Pagination
                          current={page}
                          total={total}
                          pageSize={PAGE_SIZE}
                          showSizeChanger={false}
                          onChange={(nextPage) => setPage(nextPage)}
                        />
                      </>
                    )}
                  </AsyncView>
                </div>
              )}
            </>
          )}
          {activeTab === "usage" && (
            <>
              {!query.deviceId ? (
                <div className="hx-activity-empty">
                  <IconDesktop size={28} />
                  <span>{t("请选择一台终端后查看其应用使用排行。")}</span>
                </div>
              ) : (
                <div className="hx-monitor-table-panel__body">
                  <AsyncView
                    loading={usage.loading}
                    error={usage.error}
                    data={usage.data}
                    onRetry={usage.reload}
                    isEmpty={(data) => data.data.length === 0}
                    emptyTitle={t("暂无应用使用记录")}
                    emptyDescription={t("终端上报应用切换事件后会显示汇总。")}
                  >
                    {(data) => (
                      <>
                        <Table
                          columns={usageColumns}
                          rows={data.data}
                          rowKey={(row) => row.app_name}
                        />
                        <Pagination
                          current={usagePage}
                          total={data.total}
                          pageSize={20}
                          showSizeChanger={false}
                          onChange={(nextPage) => setUsagePage(nextPage)}
                        />
                      </>
                    )}
                  </AsyncView>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </MonitorThemeProvider>
  );
}
