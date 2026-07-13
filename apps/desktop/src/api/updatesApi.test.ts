import { describe, expect, it, vi, beforeEach } from "vitest";
import { checkForUpdates } from "./updatesApi.js";
import { ApiClient } from "./apiClient.js";

describe("updatesApi", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("checkForUpdates calls /updates/check without auth", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({
        ok: true,
        data: {
          update_available: true,
          must_update: true,
          latest_version: "1.2.0",
          download_url: "https://example.com/app.dmg"
        }
      }), { status: 200, headers: { "content-type": "application/json" } })
    );

    const client = new ApiClient({ baseUrl: "http://127.0.0.1:4000", fetchFn: fetchMock });
    const result = await checkForUpdates({ platform: "mac_arm64", currentVersion: "1.0.0" }, client);
    expect(result.must_update).toBe(true);
    expect(result.latest_version).toBe("1.2.0");
    expect(fetchMock).toHaveBeenCalledOnce();
    const calledUrl = String((fetchMock.mock.calls as unknown as Array<[string, RequestInit?]>)[0]?.[0] ?? "");
    expect(calledUrl).toContain("/updates/check");
    expect(calledUrl).toContain("platform=mac_arm64");
    expect(calledUrl).toContain("current_version=1.0.0");
  });
});
