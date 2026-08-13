export type ChromeThemeId =
  | "classic-green"
  | "professional-blue"
  | "modern-purple"
  | "calm-teal"
  | "business-slate"
  | "deep-navy"
  | "graphite"
  | "forest"
  | "burgundy"
  | "metallic";

export type ChromeThemeScheme = {
  id: ChromeThemeId;
  label: string;
  /** 顶栏（深色） */
  topBar: string;
  /** 平台栏 / 会话环境栏 / 工具栏 / 抽屉（浅色） */
  sidebar: string;
};

/** Figma 配色卡：5 套 UI + 5 套商务 */
export const CHROME_THEMES: ChromeThemeScheme[] = [
  { id: "classic-green", label: "经典绿", topBar: "#087D46", sidebar: "#F0F9F4" },
  { id: "professional-blue", label: "专业蓝", topBar: "#1E3A8A", sidebar: "#EFF6FF" },
  { id: "modern-purple", label: "现代紫", topBar: "#5B21B6", sidebar: "#F5F3FF" },
  { id: "calm-teal", label: "宁静青", topBar: "#0F766E", sidebar: "#F0FDFA" },
  { id: "business-slate", label: "商务灰", topBar: "#334155", sidebar: "#F8FAFC" },
  { id: "deep-navy", label: "深邃蓝", topBar: "#1A202C", sidebar: "#F7FAFC" },
  { id: "graphite", label: "石墨黑", topBar: "#2D3748", sidebar: "#EDF2F7" },
  { id: "forest", label: "深林绿", topBar: "#22543D", sidebar: "#F0FFF4" },
  { id: "burgundy", label: "暗紫红", topBar: "#702459", sidebar: "#FFF5F7" },
  { id: "metallic", label: "金属灰", topBar: "#4A5568", sidebar: "#F7FAFC" }
];

export const DEFAULT_CHROME_THEME_ID: ChromeThemeId = "classic-green";

export function getChromeThemeById(id: string | null | undefined): ChromeThemeScheme {
  return CHROME_THEMES.find((t) => t.id === id) ?? CHROME_THEMES[0]!;
}
