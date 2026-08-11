/**
 * 桌面端 UI 功能开关（静态配置）。
 * 修改 desktopUiConfig.json 后需重启 / 重新构建 renderer 生效。
 *
 * - devOpen=true：导出环境包、从环境包恢复
 * - fptOpen=true：左侧会话「指纹 on/off」、顶部指纹状态 Badge
 * - diagOpen=true：WhatsApp 顶栏「运行诊断」
 * - devToolsOpen=true：WhatsApp / Telegram 顶栏「DevTools」
 * - fptProbeOpen=true：WhatsApp 顶栏「指纹检测」
 * - qaOpen=true：顶部 authbar「QA 崩溃测试」面板
 */
import raw from "./desktopUiConfig.json";

export type DesktopUiConfig = {
  /** 开发/运维向入口：导出环境包、从环境包恢复 */
  devOpen: boolean;
  /** 指纹相关展示（Badge / 侧栏状态） */
  fptOpen: boolean;
  /** WhatsApp 运行诊断 */
  diagOpen: boolean;
  /** WebContents DevTools */
  devToolsOpen: boolean;
  /** 指纹检测弹窗入口 */
  fptProbeOpen: boolean;
  /** QA 崩溃测试面板 */
  qaOpen: boolean;
};

const parsed = raw && typeof raw === "object" ? (raw as Partial<DesktopUiConfig>) : {};

/** devOpen / fptOpen 缺省视为 true；其余调试入口缺省视为 false（需显式开启）。 */
export const desktopUiConfig: DesktopUiConfig = {
  devOpen: parsed.devOpen !== false,
  fptOpen: parsed.fptOpen !== false,
  diagOpen: parsed.diagOpen === true,
  devToolsOpen: parsed.devToolsOpen === true,
  fptProbeOpen: parsed.fptProbeOpen === true,
  qaOpen: parsed.qaOpen === true
};

export function isDevOpen(): boolean {
  return desktopUiConfig.devOpen === true;
}

export function isFptOpen(): boolean {
  return desktopUiConfig.fptOpen === true;
}

export function isDiagOpen(): boolean {
  return desktopUiConfig.diagOpen === true;
}

export function isDevToolsOpen(): boolean {
  return desktopUiConfig.devToolsOpen === true;
}

export function isFptProbeOpen(): boolean {
  return desktopUiConfig.fptProbeOpen === true;
}

export function isQaOpen(): boolean {
  return desktopUiConfig.qaOpen === true;
}
