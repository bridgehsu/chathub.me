import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installTgRecentDlp,
  uninstallTgRecentDlp,
  readTgRecentMessages,
  scanTgRecentWindow,
  getTgRecentDlpStatus
} from "../tg-recent-dlp.js";

const L1_RECENT_POLICIES = [{ id: "tg_recent_l1", level: "LEVEL_1_LOCK_CHAT", threshold: 9 }];

function resetStore(): void {
  (window as unknown as { __hxTgRecentDlp?: unknown }).__hxTgRecentDlp = undefined;
}

function buildTgFixtureWithoutDataMid(messages: string[]): void {
  const rows = messages
    .map(
      (t) => `
        <div class="bubble">
          <div class="bubble-content">
            <div class="message">
              <div class="text-content">${t}</div>
              <span class="time">15:45</span>
            </div>
          </div>
        </div>`
    )
    .join("");
  document.body.innerHTML = `
    <div id="column-center">
      <div class="bubbles">
        <div class="bubbles-inner">${rows}</div>
      </div>
      <div class="chat-input">
        <div id="editable-message-text" contenteditable="true"></div>
        <button class="btn-send">send</button>
      </div>
    </div>`;
}

beforeEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

afterEach(() => {
  uninstallTgRecentDlp();
  resetStore();
  document.body.innerHTML = "";
});

describe("tg-recent-dlp DOM fallback", () => {
  it("reads recent bubbles even when data-mid is absent", () => {
    buildTgFixtureWithoutDataMid(["hello", "my number is 1234567890", "thanks"]);
    const msgs = readTgRecentMessages();
    expect(msgs).toContain("my number is 1234567890");
    expect(msgs).not.toContain("15:45");
  });

  it("locks Telegram chat for recent numeric risk without data-mid", () => {
    buildTgFixtureWithoutDataMid(["hello", "my number is 1234567890", "thanks"]);
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    const scan = scanTgRecentWindow();
    expect(scan.risk_detected).toBe(true);
    expect(getTgRecentDlpStatus().locked).toBe(true);
  });

  it("preserves recent policies when reinstall omits recentPolicies", () => {
    installTgRecentDlp({ recentPolicies: L1_RECENT_POLICIES });
    installTgRecentDlp({ ctx: { user_id: "u1" } });
    expect(getTgRecentDlpStatus().recent_policy_count).toBe(1);
  });
});
