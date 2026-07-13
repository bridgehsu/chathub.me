import type { ReleasePlatform } from "../api/updatesApi.js";

export interface AppMeta {
  version: string;
  releasePlatform: ReleasePlatform | null;
}

export async function getAppMeta(): Promise<AppMeta> {
  const bridge = typeof window !== "undefined" ? window.hx?.updates : undefined;
  if (bridge?.getAppMeta) {
    const meta = await bridge.getAppMeta();
    return {
      version: meta.version || "0.0.0",
      releasePlatform: meta.release_platform ?? null
    };
  }
  return {
    version: "0.0.0",
    releasePlatform: mapPlatform(window.hx?.platform)
  };
}

function mapPlatform(raw?: string): ReleasePlatform | null {
  if (raw === "darwin") return "mac";
  if (raw === "win32") return "win";
  return null;
}
