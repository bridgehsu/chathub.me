export const RELEASE_PLATFORMS = ["mac_arm64", "mac_x64", "win_x64"] as const;

export type ReleasePlatform = (typeof RELEASE_PLATFORMS)[number];

export function detectReleasePlatform(
  os: NodeJS.Platform | string,
  arch: string
): ReleasePlatform | null {
  if (os === "win32") return "win_x64";
  if (os === "darwin") return arch === "arm64" ? "mac_arm64" : "mac_x64";
  return null;
}
