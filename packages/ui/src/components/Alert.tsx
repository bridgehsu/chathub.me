import type { ReactNode } from "react";
import { IconInfo, IconCheck, IconWarning, IconDanger, IconShield } from "./icons";

export type AlertTone = "info" | "success" | "warning" | "danger";

const ICONS: Record<AlertTone, () => ReactNode> = {
  info: () => <IconInfo />,
  success: () => <IconCheck />,
  warning: () => <IconWarning />,
  danger: () => <IconDanger />
};

export interface AlertProps {
  tone?: AlertTone;
  children: ReactNode;
}

export function Alert({ tone = "info", children }: AlertProps) {
  return (
    <div className={`hx-alert hx-alert--${tone}`} role="status">
      <span className="hx-alert__icon">{ICONS[tone]()}</span>
      <div>{children}</div>
    </div>
  );
}

/** 发送保护安全提示条：用于「AI 不会自动发送 / 确认前不会发送」等场景。 */
export interface SafetyNoticeProps {
  children: ReactNode;
}

export function SafetyNotice({ children }: SafetyNoticeProps) {
  return (
    <div className="hx-alert hx-safety" role="note">
      <span className="hx-alert__icon"><IconShield /></span>
      <div>{children}</div>
    </div>
  );
}
