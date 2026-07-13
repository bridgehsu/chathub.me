import type { PrismaClient } from "@prisma/client";

const PLATFORMS = ["mac", "win"] as const;
const SEMVER = /^\d+\.\d+\.\d+$/;

export type ReleasePlatform = (typeof PLATFORMS)[number];

export interface UpdateCheckData {
  update_available: boolean;
  must_update: boolean;
  latest_version?: string;
  download_url?: string;
  sha256?: string;
  file_size?: number | null;
  release_notes?: string | null;
}

function parseVer(v: string): [number, number, number] {
  const p = v.split(".").map((n) => parseInt(n, 10));
  return [p[0] || 0, p[1] || 0, p[2] || 0];
}

export function cmpVer(a: string, b: string): number {
  const A = parseVer(a);
  const B = parseVer(b);
  for (let i = 0; i < 3; i++) if (A[i] !== B[i]) return A[i] < B[i] ? -1 : 1;
  return 0;
}

export function isValidReleasePlatform(platform: string): platform is ReleasePlatform {
  return PLATFORMS.includes(platform as ReleasePlatform);
}

export function isValidSemver(version: string): boolean {
  return SEMVER.test(version);
}

export async function computeUpdateCheck(
  prisma: PrismaClient,
  platform: ReleasePlatform,
  current: string,
  channel = "stable"
): Promise<UpdateCheckData> {
  const published = await prisma.appRelease.findMany({
    where: { tenantId: null, platform, channel, status: "published" }
  });
  if (published.length === 0) {
    return { update_available: false, must_update: false };
  }
  const latest = published.reduce((a, b) => (cmpVer(a.version, b.version) >= 0 ? a : b));
  const updateAvailable = cmpVer(current, latest.version) < 0;
  const belowMin = latest.minSupportedVer ? cmpVer(current, latest.minSupportedVer) < 0 : false;
  const mustUpdate = belowMin || (latest.mandatory && updateAvailable);
  return {
    update_available: updateAvailable,
    must_update: mustUpdate,
    latest_version: latest.version,
    download_url: latest.downloadUrl,
    sha256: latest.sha256,
    file_size: latest.fileSize,
    release_notes: latest.releaseNotes
  };
}
