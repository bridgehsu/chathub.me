import { describe, expect, it } from "vitest";
import {
  ARCHIVE_PLATFORM_IM,
  ARCHIVE_PLATFORM_TELEGRAM,
  ARCHIVE_PLATFORM_WHATSAPP,
  externalBrowsePlatformWhere,
  normalizeArchivePlatform,
  parseExternalArchivePlatform,
  platformFromFingerprint
} from "../src/archive/platform.js";

describe("archive platform helpers", () => {
  it("derives platform from fingerprint prefix", () => {
    expect(platformFromFingerprint("tg:123")).toBe(ARCHIVE_PLATFORM_TELEGRAM);
    expect(platformFromFingerprint("wa:abc")).toBe(ARCHIVE_PLATFORM_WHATSAPP);
    expect(platformFromFingerprint("im:9")).toBe(ARCHIVE_PLATFORM_IM);
    expect(platformFromFingerprint("legacy-id")).toBeNull();
  });

  it("normalizes ingest platform with fingerprint winning over claimed", () => {
    expect(normalizeArchivePlatform("wa:1", "telegram")).toBe(ARCHIVE_PLATFORM_WHATSAPP);
    expect(normalizeArchivePlatform("tg:1", "whatsapp")).toBe(ARCHIVE_PLATFORM_TELEGRAM);
    expect(normalizeArchivePlatform("legacy", "telegram")).toBe(ARCHIVE_PLATFORM_TELEGRAM);
    expect(normalizeArchivePlatform("legacy")).toBe(ARCHIVE_PLATFORM_WHATSAPP);
  });

  it("browse telegram only matches tg: fingerprints", () => {
    expect(externalBrowsePlatformWhere("telegram")).toEqual({
      fingerprint: { startsWith: "tg:" }
    });
  });

  it("browse whatsapp excludes tg/im fingerprints", () => {
    const where = externalBrowsePlatformWhere("whatsapp") as {
      AND: Array<Record<string, unknown>>;
    };
    expect(where.AND).toEqual(
      expect.arrayContaining([
        { platform: { not: ARCHIVE_PLATFORM_IM } },
        { NOT: { fingerprint: { startsWith: "tg:" } } },
        { NOT: { fingerprint: { startsWith: "im:" } } }
      ])
    );
  });

  it("parses external platform query", () => {
    expect(parseExternalArchivePlatform("telegram")).toBe("telegram");
    expect(parseExternalArchivePlatform("whatsapp")).toBe("whatsapp");
    expect(parseExternalArchivePlatform("im")).toBeNull();
    expect(parseExternalArchivePlatform(undefined)).toBeNull();
  });
});
