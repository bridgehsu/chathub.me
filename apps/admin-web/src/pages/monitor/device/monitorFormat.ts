import { t } from "../../../i18n";

export function formatMonitorDateTime(value: string): string {
  return new Date(value).toLocaleString();
}

export function formatMonitorRelativeTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 45) return t("刚刚");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t("{count} 分钟前", { count: diffMin });
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return t("{count} 小时前", { count: diffHour });
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return t("{count} 天前", { count: diffDay });
  return formatMonitorDateTime(value);
}

export function truncateEnd(value: string, max = 30): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

export function truncateMiddle(value: string, max = 18): string {
  if (value.length <= max) return value;
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}
