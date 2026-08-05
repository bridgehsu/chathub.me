import { describe, expect, it } from "vitest";
import {
  ARCHIVE_PLATFORM_IM,
  ARCHIVE_PLATFORM_TELEGRAM,
  ARCHIVE_PLATFORM_WHATSAPP,
  externalBrowsePlatformWhere,
  externalGroupPlatformWhere,
  isTelegramGroupPeerId,
  normalizeArchivePlatform,
  normalizeExternalGroupId,
  normalizeTelegramChatType,
  parseExternalArchivePlatform,
  platformFromFingerprint,
  scopeWhatsAppFingerprint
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

  it("scopes bare wa fingerprints by env_id for multi-agent groups", () => {
    expect(scopeWhatsAppFingerprint("wa:3EB0ABC", "env-local-1")).toBe("wa:env-local-1:3EB0ABC");
    expect(scopeWhatsAppFingerprint("wa:env-local-1:3EB0ABC", "env-local-1")).toBe("wa:env-local-1:3EB0ABC");
    expect(scopeWhatsAppFingerprint("wa:env-other:3EB0ABC", "env-local-1")).toBe("wa:env-other:3EB0ABC");
    expect(scopeWhatsAppFingerprint("wa:soft:deadbeef", "env-local-1")).toBe("wa:soft:deadbeef");
    expect(scopeWhatsAppFingerprint("tg:1", "env-local-1")).toBe("tg:1");
    expect(scopeWhatsAppFingerprint("wa:3EB0ABC", "")).toBe("wa:3EB0ABC");
  });

  it("browse telegram matches tg: fingerprints or platform=telegram rows", () => {
    expect(externalBrowsePlatformWhere("telegram")).toEqual({
      OR: [
        { fingerprint: { startsWith: "tg:" } },
        {
          AND: [
            { platform: ARCHIVE_PLATFORM_TELEGRAM },
            { NOT: { fingerprint: { startsWith: "wa:" } } },
            { NOT: { fingerprint: { startsWith: "im:" } } }
          ]
        }
      ]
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

  it("group browse filters by exact platform", () => {
    expect(externalGroupPlatformWhere("telegram")).toEqual({ platform: ARCHIVE_PLATFORM_TELEGRAM });
    expect(externalGroupPlatformWhere("whatsapp")).toEqual({ platform: ARCHIVE_PLATFORM_WHATSAPP });
  });

  it("normalizes telegram group ids with tg: prefix", () => {
    expect(normalizeExternalGroupId("telegram", "-100123")).toBe("tg:-100123");
    expect(normalizeExternalGroupId("telegram", "tg:-100123")).toBe("tg:-100123");
    expect(normalizeExternalGroupId("whatsapp", "120363@g.us")).toBe("120363@g.us");
  });

  it("distinguishes telegram user peers from group peers", () => {
    expect(isTelegramGroupPeerId("tg:7595615665")).toBe(false);
    expect(isTelegramGroupPeerId("7595615665")).toBe(false);
    expect(isTelegramGroupPeerId("tg:-100123")).toBe(true);
    expect(isTelegramGroupPeerId("-412345")).toBe(true);
    expect(isTelegramGroupPeerId("tg:active")).toBeNull();
    expect(normalizeTelegramChatType("tg:7595615665", "group")).toBe("direct");
    expect(normalizeTelegramChatType("tg:-100123", "direct")).toBe("group");
  });
});
