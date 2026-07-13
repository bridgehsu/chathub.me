export const RELEASE_PLATFORMS = ["mac_arm64", "mac_x64", "win_x64"] as const;

export type ReleasePlatform = (typeof RELEASE_PLATFORMS)[number];

export const RELEASE_PLATFORM_LABELS: Record<ReleasePlatform, string> = {
  mac_arm64: "macOS（M 系列 / Apple Silicon）",
  mac_x64: "macOS（Intel）",
  win_x64: "Windows（64 位）"
};

export const PLATFORM_FILTER_OPTS = [
  { value: "", label: "全部平台" },
  ...RELEASE_PLATFORMS.map((p) => ({ value: p, label: RELEASE_PLATFORM_LABELS[p] }))
];

export const PUBLISH_PLATFORM_OPTS = RELEASE_PLATFORMS.map((p) => ({
  value: p,
  label: RELEASE_PLATFORM_LABELS[p]
}));

export function platformLabel(platform: string): string {
  if (platform in RELEASE_PLATFORM_LABELS) {
    return RELEASE_PLATFORM_LABELS[platform as ReleasePlatform];
  }
  if (platform === "mac") return RELEASE_PLATFORM_LABELS.mac_arm64;
  if (platform === "win") return RELEASE_PLATFORM_LABELS.win_x64;
  return platform;
}

export function uploadAccept(platform: ReleasePlatform): string {
  return platform.startsWith("mac") ? ".dmg,.zip" : ".exe,.msi,.zip";
}
