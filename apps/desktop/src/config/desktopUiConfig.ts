/**
 * 桌面端 UI 功能开关（静态配置）。
 * 修改 desktopUiConfig.json 后需重启 / 重新构建 renderer 生效。
 *
 * - devOpen=true：导出环境包、从环境包恢复、顶部 QA 崩溃测试
 * - fptOpen=true（默认）：左侧会话「指纹 on/off」、顶部「指纹 开/关」、指纹检测按钮
 * - 对应字段为 false 时隐藏上述入口；其它能力不变
 */
import raw from "./desktopUiConfig.json";

export type DesktopUiConfig = {
  /** 开发/运维向入口：导出环境包、从环境包恢复、QA 崩溃测试 */
  devOpen: boolean;
  /** 指纹相关展示与检测入口 */
  fptOpen: boolean;
};

const parsed = raw && typeof raw === "object" ? (raw as Partial<DesktopUiConfig>) : {};

/** 缺省或非法值视为 true，避免误关导致现有能力消失。 */
export const desktopUiConfig: DesktopUiConfig = {
  devOpen: parsed.devOpen !== false,
  fptOpen: parsed.fptOpen !== false
};

export function isDevOpen(): boolean {
  return desktopUiConfig.devOpen === true;
}

export function isFptOpen(): boolean {
  return desktopUiConfig.fptOpen === true;
}
