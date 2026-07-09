import { describe, expect, it } from "vitest";
import { ttsSpeakerBoostForTemplate, ttsSynthesisProfile } from "../src/tts/utils/constants.js";

describe("ttsSynthesisProfile", () => {
  it("uses higher similarity for zh voice clone templates", () => {
    const profile = ttsSynthesisProfile("voice_clone", "zh");
    expect(profile.similarity_boost).toBeGreaterThan(ttsSynthesisProfile("premade", "zh").similarity_boost);
    expect(profile.stability).toBeGreaterThan(0.7);
    expect(profile.use_speaker_boost).toBe(false);
  });

  it("keeps premade en defaults moderate", () => {
    const profile = ttsSynthesisProfile("premade", "en");
    expect(profile.stability).toBe(0.5);
    expect(profile.similarity_boost).toBe(0.75);
    expect(profile.speed).toBe(1);
  });

  it("resolves speaker boost from template kind", () => {
    expect(ttsSpeakerBoostForTemplate(true, "zh")).toBe(false);
    expect(ttsSpeakerBoostForTemplate(true, "en")).toBe(true);
    expect(ttsSpeakerBoostForTemplate(false, "zh")).toBe(true);
  });
});
