import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveBaseUrl } from "../src/api/apiClient.js";

describe("resolveBaseUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("prefers explicit baseUrl", () => {
    expect(resolveBaseUrl("https://api.example.com/")).toBe("https://api.example.com");
  });

  it("uses production env in production mode", () => {
    vi.stubEnv("MODE", "production");
    vi.stubEnv("VITE_API_BASE_URL_PROD", "/api");
    expect(resolveBaseUrl()).toBe("/api");
  });

  it("uses test env in test mode", () => {
    vi.stubEnv("MODE", "test");
    vi.stubEnv("VITE_API_BASE_URL_TEST", "http://127.0.0.1:4000/");
    expect(resolveBaseUrl()).toBe("http://127.0.0.1:4000");
  });

  it("falls back to generic env when present", () => {
    vi.stubEnv("MODE", "production");
    vi.stubEnv("VITE_API_BASE_URL", "https://api.generic.example.com/");
    expect(resolveBaseUrl()).toBe("https://api.generic.example.com");
  });
});
