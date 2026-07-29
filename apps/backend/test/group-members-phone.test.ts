import { describe, expect, it } from "vitest";
import { phoneFromAccount } from "../src/archive/group-members.js";

describe("phoneFromAccount", () => {
  it("extracts digits from @c.us / @s.whatsapp.net", () => {
    expect(phoneFromAccount("8613800138000@c.us")).toBe("8613800138000");
    expect(phoneFromAccount("8613800138000@s.whatsapp.net")).toBe("8613800138000");
  });

  it("rejects @lid (not a phone)", () => {
    expect(phoneFromAccount("123456789012345@lid")).toBeNull();
  });

  it("rejects short or empty", () => {
    expect(phoneFromAccount("")).toBeNull();
    expect(phoneFromAccount(null)).toBeNull();
    expect(phoneFromAccount("12345@c.us")).toBeNull();
  });
});
