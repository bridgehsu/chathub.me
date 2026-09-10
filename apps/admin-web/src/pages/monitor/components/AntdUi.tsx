import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import {
  Alert as AntdAlert,
  Badge as AntdBadge,
  Button as AntdButton,
  Input as AntdInput,
  Modal as AntdModal,
  Select as AntdSelect,
  Space,
  Table as AntdTable,
  Tabs as AntdTabs,
  Tag,
  ConfigProvider,
} from "antd";
import type { ThemeConfig } from "antd";
import zhCN from "antd/locale/zh_CN";
import enUS from "antd/locale/en_US";
import type { AdminThemeScheme } from "../../../theme/adminThemes.js";
import { getAdminTheme, subscribeAdminTheme } from "../../../theme/adminThemePreference.js";
import { getLocale, subscribeLocale } from "../../../i18n/localePreference.js";
import { LocaleDateInput } from "../../../components/LocaleDateInput.js";

/** 与 applyAdminTheme 的浅色中性色阶对齐，主色跟随后台主题。 */
export function monitorAntdTheme(scheme: AdminThemeScheme): ThemeConfig {
  return {
    cssVar: { key: "monitor" },
    token: {
      colorPrimary: scheme.primary,
      colorPrimaryHover: scheme.light,
      colorPrimaryActive: scheme.dark,
      colorInfo: scheme.light,
      colorBgBase: "#F8FAFC",
      colorBgLayout: "#F8FAFC",
      colorBgContainer: "#FFFFFF",
      colorBgElevated: "#FFFFFF",
      colorBorder: "#CBD5E1",
      colorBorderSecondary: "#E2E8F0",
      colorText: "#0F172A",
      colorTextSecondary: "#334155",
      colorTextTertiary: "#64748B",
      colorTextQuaternary: "#94A3B8",
    },
    components: {
      Table: {
        headerBg: "#FFFFFF",
        rowHoverBg: scheme.secondary,
      },
      Button: {
        defaultBg: "#FFFFFF",
        defaultHoverBg: scheme.xlight,
      },
    },
  };
}

function subscribeTheme(onChange: () => void) {
  return subscribeAdminTheme(() => onChange());
}

function subscribeLocaleOnly(onChange: () => void) {
  return subscribeLocale(() => onChange());
}

export function MonitorThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useSyncExternalStore(subscribeTheme, getAdminTheme, getAdminTheme);
  const uiLocale = useSyncExternalStore(subscribeLocaleOnly, getLocale, getLocale);
  const theme = useMemo(() => monitorAntdTheme(scheme), [scheme]);
  return (
    <ConfigProvider locale={uiLocale === "en" ? enUS : zhCN} theme={theme}>
      {children}
    </ConfigProvider>
  );
}

export interface TableColumn<T> {
  key: string;
  header: ReactNode;
  render?: (row: T, index: number) => ReactNode;
  fixed?: "left" | "right";
  width?: number | string;
}

export function Button({
  variant,
  children,
  ...props
}: Omit<React.ComponentProps<typeof AntdButton>, "variant"> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
}) {
  return (
    <AntdButton
      type={variant === "primary" || !variant ? "primary" : "default"}
      danger={variant === "danger"}
      {...props}
    >
      {children}
    </AntdButton>
  );
}

export function Input({
  label,
  ...props
}: React.ComponentProps<typeof AntdInput> & { label?: string }) {
  return (
    <div>
      {label && <label className="hx-field-label">{label}</label>}
      <AntdInput {...props} />
    </div>
  );
}

export function TextArea({
  label,
  ...props
}: React.ComponentProps<typeof AntdInput.TextArea> & { label?: string }) {
  return (
    <div>
      {label && <label className="hx-field-label">{label}</label>}
      <AntdInput.TextArea autoSize={{ minRows: 3, maxRows: 6 }} {...props} />
    </div>
  );
}

export function Select({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <AntdSelect
      value={value}
      options={options}
      onChange={(next) => onChange({ target: { value: next } })}
    />
  );
}

export function Alert({
  tone,
  children,
}: {
  tone: "danger" | "warning" | "success" | "info";
  children: ReactNode;
}) {
  return <AntdAlert type={tone === "danger" ? "error" : tone} showIcon message={children} />;
}

export function Badge({
  tone,
  children,
}: {
  tone: "success" | "danger" | "neutral" | "info";
  children: ReactNode;
}) {
  const colors = {
    success: "success",
    danger: "error",
    info: "processing",
    neutral: "default",
  } as const;
  const color = colors[tone];
  return <Tag color={color}>{children}</Tag>;
}

export function StatusDot({ status }: { status: "online" | "offline" }) {
  return <AntdBadge status={status === "online" ? "success" : "default"} />;
}

export function Modal({
  open,
  title,
  onClose,
  onOk,
  okText,
  cancelText,
  okButtonProps,
  children,
  style,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  onOk?: () => void | Promise<void>;
  okText?: string;
  cancelText?: string;
  okButtonProps?: React.ComponentProps<typeof AntdModal>["okButtonProps"];
  children: ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <AntdModal
      open={open}
      title={title}
      onCancel={onClose}
      onOk={onOk}
      closable={false}
      footer={onOk ? undefined : null}
      okText={okText}
      cancelText={cancelText}
      okButtonProps={okButtonProps}
      style={style}
    >
      {children}
    </AntdModal>
  );
}

export function Table<T extends object>({
  columns,
  rows,
  rowKey,
  scrollX,
}: {
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  scrollX?: number | true;
}) {
  return (
    <AntdTable<T>
      pagination={false}
      scroll={scrollX ? { x: scrollX === true ? "max-content" : scrollX } : undefined}
      columns={columns.map((column) => ({
        key: column.key,
        title: column.header,
        align: "center" as const,
        fixed: column.fixed,
        width: column.width,
        render: (_value: unknown, row: T, index: number) =>
          column.render
            ? column.render(row, index)
            : (row as Record<string, ReactNode>)[column.key],
      }))}
      dataSource={rows}
      rowKey={rowKey}
    />
  );
}

export function Tabs({
  items,
  value,
  onChange,
}: {
  items: Array<{ key: string; label: ReactNode }>;
  value: string;
  onChange: (key: string) => void;
}) {
  return (
    <AntdTabs
      className="hx-tabs"
      items={items.map((item) => ({ key: item.key, label: item.label }))}
      activeKey={value}
      onChange={onChange}
    />
  );
}

export function DateRangePicker({
  start,
  end,
  onStartChange,
  onEndChange,
}: {
  start: string;
  end: string;
  onStartChange: (event: { target: { value: string } }) => void;
  onEndChange: (event: { target: { value: string } }) => void;
}) {
  return (
    <Space.Compact>
      <LocaleDateInput
        value={start || undefined}
        onChange={(next) => onStartChange({ target: { value: next ?? "" } })}
      />
      <LocaleDateInput
        value={end || undefined}
        onChange={(next) => onEndChange({ target: { value: next ?? "" } })}
      />
    </Space.Compact>
  );
}

export function IconDesktop({ size }: { size: number }) {
  return (
    <span style={{ fontSize: size }} aria-hidden="true">
      ▣
    </span>
  );
}
