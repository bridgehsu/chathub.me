import {
  ADMIN_THEMES,
  DEFAULT_ADMIN_THEME_ID,
  getAdminThemeById,
  type AdminThemeId,
  type AdminThemeScheme
} from "./adminThemes.js";

const STORAGE_KEY = "hx_admin_theme";
const listeners = new Set<(scheme: AdminThemeScheme) => void>();

function isAdminThemeId(value: unknown): value is AdminThemeId {
  return typeof value === "string" && ADMIN_THEMES.some((t) => t.id === value);
}

/** 应用后台外壳配色（顶栏 / 侧栏 / 品牌强调色），页面内容走浅色中性色阶。 */
export function applyAdminTheme(scheme: AdminThemeScheme): void {
  const root = document.documentElement;
  root.dataset.adminTheme = scheme.id;

  root.style.setProperty("--hx-admin-primary", scheme.primary);
  root.style.setProperty("--hx-admin-primary-dark", scheme.dark);
  root.style.setProperty("--hx-admin-primary-light", scheme.light);
  root.style.setProperty("--hx-admin-primary-xlight", scheme.xlight);
  root.style.setProperty("--hx-admin-secondary", scheme.secondary);
  root.style.setProperty("--hx-admin-accent", scheme.accent);

  // 映射到现有组件 token，使 Button / Switch / Sidebar 选中态跟随主题
  root.style.setProperty("--hx-accent-green-500", scheme.primary);
  root.style.setProperty("--hx-accent-green-600", scheme.dark);
  root.style.setProperty("--hx-accent-green-400", scheme.light);
  root.style.setProperty("--hx-success-soft", `color-mix(in srgb, ${scheme.primary} 14%, transparent)`);

  // 浅色中性色阶（色卡共用）
  root.style.setProperty("--hx-text-primary", "#0F172A");
  root.style.setProperty("--hx-text-secondary", "#334155");
  root.style.setProperty("--hx-text-muted", "#64748B");
  root.style.setProperty("--hx-border-subtle", "#CBD5E1");
  root.style.setProperty("--hx-border-strong", "#94A3B8");
  root.style.setProperty("--hx-bg-space-600", "#E2E8F0");
  root.style.setProperty("--hx-bg-space-700", "#F1F5F9");
  root.style.setProperty("--hx-bg-space-800", "#FFFFFF");
  root.style.setProperty("--hx-bg-space-900", "#F8FAFC");
  root.style.setProperty("--hx-text-on-accent", "#FFFFFF");

  // 功能色固定
  root.style.setProperty("--hx-success", "#22C55E");
  root.style.setProperty("--hx-warning", "#FBBF24");
  root.style.setProperty("--hx-danger", "#EF4444");
  root.style.setProperty("--hx-info", "#3B82F6");
  root.style.setProperty("--hx-info-soft", "rgba(59, 130, 246, 0.12)");
}

export function getAdminTheme(): AdminThemeScheme {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isAdminThemeId(raw)) return getAdminThemeById(raw);
  } catch {
    /* ignore */
  }
  return getAdminThemeById(DEFAULT_ADMIN_THEME_ID);
}

export function setAdminTheme(id: AdminThemeId): AdminThemeScheme {
  const scheme = getAdminThemeById(id);
  applyAdminTheme(scheme);
  try {
    localStorage.setItem(STORAGE_KEY, scheme.id);
  } catch {
    /* ignore */
  }
  listeners.forEach((cb) => {
    try {
      cb(scheme);
    } catch {
      /* ignore */
    }
  });
  return scheme;
}

export function subscribeAdminTheme(cb: (scheme: AdminThemeScheme) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
