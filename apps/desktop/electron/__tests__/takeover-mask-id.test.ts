import { describe, expect, it } from "vitest";
import { normalizeWaConversationId, waConversationIdsEqual } from "../wa-takeover-mask";
import { normalizeTgPeerId, tgPeersEqual } from "../tg-takeover-mask";

describe("waConversationIdsEqual", () => {
  it("equates c.us / s.whatsapp.net / bare phone", () => {
    expect(waConversationIdsEqual("8613812345678@c.us", "8613812345678@s.whatsapp.net")).toBe(true);
    expect(waConversationIdsEqual("8613812345678", "8613812345678@c.us")).toBe(true);
    expect(normalizeWaConversationId("8613812345678@s.whatsapp.net")).toBe("8613812345678@c.us");
  });

  it("does not equate lid with c.us", () => {
    expect(waConversationIdsEqual("12345@lid", "12345@c.us")).toBe(false);
  });
});

describe("tgPeersEqual", () => {
  it("equates tg: / tg_peer: / bare / signed ids", () => {
    expect(tgPeersEqual("tg:5652878405", "5652878405")).toBe(true);
    expect(tgPeersEqual("tg_peer:5652878405", "5652878405")).toBe(true);
    expect(tgPeersEqual("-5652878405", "5652878405")).toBe(true);
    expect(normalizeTgPeerId("tg:123")).toBe("123");
  });

  it("equates channel -100 prefix forms", () => {
    expect(tgPeersEqual("-1001234567890", "1234567890")).toBe(true);
    expect(tgPeersEqual("tg:-1001234567890", "1234567890")).toBe(true);
  });
});
