/** 版本发布 / 安装包平台（全局唯一枚举）。 */
export const RELEASE_PLATFORMS = ["mac_arm64", "mac_x64", "win_x64"] as const;

export type ReleasePlatform = (typeof RELEASE_PLATFORMS)[number];

export const RELEASE_PLATFORM_LABELS: Record<ReleasePlatform, string> = {
  mac_arm64: "macOS（M 系列 / Apple Silicon）",
  mac_x64: "macOS（Intel）",
  win_x64: "Windows（64 位）"
};

export const RELEASE_PLATFORM_EXTENSIONS: Record<ReleasePlatform, string[]> = {
  mac_arm64: [".dmg", ".zip"],
  mac_x64: [".dmg", ".zip"],
  win_x64: [".exe", ".msi", ".zip"]
};

export function isValidReleasePlatform(platform: string): platform is ReleasePlatform {
  return (RELEASE_PLATFORMS as readonly string[]).includes(platform);
}

export function releasePlatformLabel(platform: string): string {
  if (isValidReleasePlatform(platform)) return RELEASE_PLATFORM_LABELS[platform];
  return platform;
}

/** 旧版 mac|win 迁移映射（兼容历史数据读写）。 */
export const LEGACY_PLATFORM_MAP: Record<string, ReleasePlatform> = {
  mac: "mac_arm64",
  win: "win_x64"
};

export function normalizeReleasePlatform(platform: string): ReleasePlatform | null {
  if (isValidReleasePlatform(platform)) return platform;
  return LEGACY_PLATFORM_MAP[platform] ?? null;
}
