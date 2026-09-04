import { describe, expect, it } from "vitest";
import {
  BIP39_ENGLISH_WORDS,
  MNEMONIC_BIP39_HIT_THRESHOLD,
  findBip39MnemonicRuns,
  textLooksLikeBip39Mnemonic
} from "./bip39English.js";

describe("BIP39 mnemonic detector", () => {
  it("loads official 2048 English words", () => {
    expect(BIP39_ENGLISH_WORDS).toHaveLength(2048);
    expect(BIP39_ENGLISH_WORDS[0]).toBe("abandon");
    expect(BIP39_ENGLISH_WORDS[2047]).toBe("zoo");
    expect(MNEMONIC_BIP39_HIT_THRESHOLD).toBe(10);
  });

  it("triggers only when consecutive BIP39 hits > 10", () => {
    const ten = BIP39_ENGLISH_WORDS.slice(0, 10).join(" ");
    const eleven = BIP39_ENGLISH_WORDS.slice(0, 11).join(" ");
    expect(textLooksLikeBip39Mnemonic(ten)).toBe(false);
    expect(textLooksLikeBip39Mnemonic(eleven)).toBe(true);
    expect(findBip39MnemonicRuns(eleven)[0]?.wordCount).toBe(11);
  });

  it("does not treat normal English prose as mnemonic", () => {
    const prose =
      "That's really kind of you to say  I just believe that staying curious and always growing can take you pretty far.";
    expect(textLooksLikeBip39Mnemonic(prose)).toBe(false);
  });
});
