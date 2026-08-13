export type AdminThemeId =
  | "classic-green"
  | "professional-blue"
  | "modern-purple"
  | "calm-teal"
  | "business-slate";

export type AdminThemeScheme = {
  id: AdminThemeId;
  label: string;
  /** 主色：顶栏 / 选中态 / 关键按钮 */
  primary: string;
  dark: string;
  light: string;
  /** 极浅色：侧栏选中底 / 卡片头 / hover */
  xlight: string;
  /** 辅助色：侧栏背景 */
  secondary: string;
  accent: string;
};

/** 后台 UI 配色方案（色卡 5 套） */
export const ADMIN_THEMES: AdminThemeScheme[] = [
  {
    id: "classic-green",
    label: "经典绿",
    primary: "#087D46",
    dark: "#056C3B",
    light: "#35B779",
    xlight: "#E6F7EF",
    secondary: "#F0F9F4",
    accent: "#FA8C16"
  },
  {
    id: "professional-blue",
    label: "专业蓝",
    primary: "#1E3A8A",
    dark: "#172E6E",
    light: "#3B82F6",
    xlight: "#EAF1FF",
    secondary: "#EFF6FF",
    accent: "#F59E0B"
  },
  {
    id: "modern-purple",
    label: "现代紫",
    primary: "#5B21B6",
    dark: "#4C1D95",
    light: "#7C3AED",
    xlight: "#F5F3FF",
    secondary: "#FAF5FF",
    accent: "#F59E0B"
  },
  {
    id: "calm-teal",
    label: "宁静青",
    primary: "#0F766E",
    dark: "#0D5F5A",
    light: "#14B8A6",
    xlight: "#E6FAF8",
    secondary: "#F0FDFA",
    accent: "#F59E0B"
  },
  {
    id: "business-slate",
    label: "商务灰",
    primary: "#334155",
    dark: "#1E293B",
    light: "#475569",
    xlight: "#F8FAFC",
    secondary: "#F1F5F9",
    accent: "#F59E0B"
  }
];

export const DEFAULT_ADMIN_THEME_ID: AdminThemeId = "classic-green";

export function getAdminThemeById(id: string | null | undefined): AdminThemeScheme {
  return ADMIN_THEMES.find((t) => t.id === id) ?? ADMIN_THEMES[0]!;
}
