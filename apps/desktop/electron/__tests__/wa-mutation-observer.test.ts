import { describe, it, expect, afterEach } from "vitest";
import {
  startVisibleRedactionObserver,
  stopVisibleRedactionObserver,
  isVisibleRedactionObserverRunning
} from "../wa-mutation-observer.js";
import { resetVRStore } from "../__fixtures__/wa-surface-fixture.js";

afterEach(() => {
  stopVisibleRedactionObserver();
  resetVRStore();
  document.body.innerHTML = "";
});

describe("M3.7.2 visible redaction observer (lightweight; full impl in M3.7.3)", () => {
  it("starts on present roots and reports running", () => {
    document.body.innerHTML = '<div id="main"></div><div id="pane-side"></div>';
    const ok = startVisibleRedactionObserver(() => {}, { debounceMs: 10 });
    expect(ok).toBe(true);
    expect(isVisibleRedactionObserverRunning()).toBe(true);
  });

  it("is idempotent: second start does not double-attach", () => {
    document.body.innerHTML = '<div id="main"></div>';
    expect(startVisibleRedactionObserver(() => {})).toBe(true);
    expect(startVisibleRedactionObserver(() => {})).toBe(true);
    expect(isVisibleRedactionObserverRunning()).toBe(true);
  });

  it("stop disconnects", () => {
    document.body.innerHTML = '<div id="main"></div>';
    startVisibleRedactionObserver(() => {});
    stopVisibleRedactionObserver();
    expect(isVisibleRedactionObserverRunning()).toBe(false);
  });

  it("fires debounced callback on subtree mutation", async () => {
    document.body.innerHTML = '<div id="main"></div>';
    let fired = 0;
    startVisibleRedactionObserver(() => { fired++; }, { debounceMs: 5 });
    document.querySelector("#main")!.appendChild(document.createElement("span"));
    await new Promise((r) => setTimeout(r, 30));
    expect(fired).toBeGreaterThan(0);
  });
});
