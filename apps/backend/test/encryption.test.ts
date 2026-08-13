import { describe, it, expect } from "vitest";
process.env.HX_MASTER_KEY = Buffer.alloc(32, 3).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 5).toString("base64");
const { encryptJson, decryptJson, hashForLookup, assertKeys } = await import("../src/common/utils/encryption.js");

describe("encryption AES-256-GCM", () => {
  it("encrypt/decrypt round-trip", () => {
    const obj = { a: 1, b: "x", n: [1, 2] };
    const enc = encryptJson(obj);
    expect(decryptJson(enc)).toEqual(obj);
  });
  it("same plaintext -> different ciphertext (random IV)", () => {
    const a = encryptJson({ x: 1 });
    const b = encryptJson({ x: 1 });
    expect(a).not.toBe(b);
  });
  it("tamper ciphertext -> decrypt throws (GCM auth)", () => {
    const enc = JSON.parse(encryptJson({ x: 1 }));
    enc.ct = Buffer.from("tampered").toString("base64");
    expect(() => decryptJson(JSON.stringify(enc))).toThrow();
  });
  it("missing master key -> assertKeys throws", () => {
    const saved = process.env.HX_MASTER_KEY;
    process.env.HX_MASTER_KEY = "";
    expect(() => assertKeys()).toThrow();
    process.env.HX_MASTER_KEY = saved;
  });
  it("hashForLookup deterministic + irreversible (no plaintext)", () => {
    const h1 = hashForLookup("test@example.com");
    const h2 = hashForLookup("test@example.com");
    expect(h1).toBe(h2);
    expect(h1).not.toContain("test@example.com");
  });
  it("payload contains no plaintext", () => {
    const enc = encryptJson({ secret: "+60 123456789" });
    expect(enc).not.toContain("123456789");
  });
});
