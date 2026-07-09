import { describe, expect, it } from "vitest";
import { requestPublicBaseUrl } from "../src/tts/utils/public-url.js";

describe("requestPublicBaseUrl", () => {
  it("includes host header port for local dev", () => {
    const url = requestPublicBaseUrl({
      protocol: "http",
      hostname: "127.0.0.1",
      headers: { host: "127.0.0.1:4000" }
    });
    expect(url).toBe("http://127.0.0.1:4000");
  });

  it("prefers x-forwarded-host when present", () => {
    const url = requestPublicBaseUrl({
      protocol: "http",
      hostname: "127.0.0.1",
      headers: { host: "127.0.0.1:4000", "x-forwarded-host": "api.example.com", "x-forwarded-proto": "https" }
    });
    expect(url).toBe("https://api.example.com");
  });
});
