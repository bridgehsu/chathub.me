import { describe, expect, it } from "vitest";
import { shouldIgnoreArchiveDeleteWhileMediaPending } from "../wa-archive-trace";

describe("shouldIgnoreArchiveDeleteWhileMediaPending", () => {
  it("ignores delete while pending_disk placeholder (outbound video upload)", () => {
    expect(
      shouldIgnoreArchiveDeleteWhileMediaPending({
        event: "deleted",
        previousBody: "__pending_disk__\nwa-video.mp4"
      })
    ).toBe(true);
    expect(
      shouldIgnoreArchiveDeleteWhileMediaPending({
        event: "deleted",
        previousBody: "__pending_disk__"
      })
    ).toBe(true);
    expect(
      shouldIgnoreArchiveDeleteWhileMediaPending({
        event: "deleted",
        previousBody: "__pending_upload__"
      })
    ).toBe(true);
  });

  it("does not ignore real deletes after media is archived", () => {
    expect(
      shouldIgnoreArchiveDeleteWhileMediaPending({
        event: "deleted",
        previousBody: "https://example.com/media/wa-video.mp4"
      })
    ).toBe(false);
    expect(
      shouldIgnoreArchiveDeleteWhileMediaPending({
        event: "deleted",
        previousBody: "hello"
      })
    ).toBe(false);
    expect(
      shouldIgnoreArchiveDeleteWhileMediaPending({
        event: "updated",
        previousBody: "__pending_disk__\nwa-video.mp4"
      })
    ).toBe(false);
  });
});
