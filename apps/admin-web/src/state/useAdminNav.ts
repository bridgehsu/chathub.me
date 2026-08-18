import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/** 管理端导航 key 与 URL 的映射。页面状态以 React Router 的 location 为准。 */
const PATH_BY_NAV_KEY: Record<string, string> = {
  home: "/",
  "sub-accounts": "/sub-accounts",
  "audit-logs": "/audit-logs",
  permissions: "/permissions",
  "translation-settings": "/translation-settings",
  "ai-settings": "/ai-settings",
  dlp: "/dlp",
  "translation-glossary": "/translation-glossary",
  "translation-protected-terms": "/translation-protected-terms",
  "translation-blocked-terms": "/translation-blocked-terms",
  "translation-quality-stats": "/translation-quality-stats",
  "tts-settings": "/tts-settings",
  "chat-archive": "/chat-archive",
  "group-archive": "/group-archive",
  "im-chat-archive": "/im-chat-archive",
  "im-group-archive": "/im-group-archive",
  assignment: "/assignment",
  "customer-profiles": "/customer-profiles",
  takeover: "/takeover",
  releases: "/releases",
  "ws-protocol": "/protocol-accounts",
  materials: "/materials",
  "device-management": "/devices",
  "device-activity": "/device-activity",
  "app-control-policies": "/app-control-policies",
  "crash-reports": "/crash-reports",
  "command-management": "/commands",
};

const NAV_KEY_BY_PATH = new Map(Object.entries(PATH_BY_NAV_KEY).map(([key, path]) => [path, key]));

function navKeyFromPathname(pathname: string): string {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return NAV_KEY_BY_PATH.get(normalized) ?? "home";
}

export function useAdminNav() {
  const location = useLocation();
  const navigate = useNavigate();
  const active = navKeyFromPathname(location.pathname);

  const setActive = useCallback(
    (key: string) => {
      navigate(PATH_BY_NAV_KEY[key] ?? PATH_BY_NAV_KEY.home);
    },
    [navigate]
  );

  return { active, setActive };
}
