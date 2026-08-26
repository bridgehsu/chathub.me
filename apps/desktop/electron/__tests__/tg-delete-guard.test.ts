import { afterEach, describe, expect, it } from "vitest";
import {
  TG_DELETE_GUARD_VERSION,
  TG_HARD_BLOCK_ALL_FINAL_DELETE,
  TG_SHOW_INJECT_BADGE,
  buildTgDeleteGuardEnableInjection,
  drainTgDeleteGuardEvents,
  installTgDeleteGuard,
  uninstallTgDeleteGuard,
  snapshotTgPendingCandidates,
  isTgDeleteChatLabel
} from "../tg-delete-guard";
import { CHAT_OP_DENIED_POPUP_TEXT, DELETE_GUARD_POPUP_TEXT, joinDeleteGuardTriggerTexts } from "../wa-delete-guard";

afterEach(() => {
  uninstallTgDeleteGuard();
  document.body.innerHTML = "";
  delete (window as unknown as { __hxTgDeleteGuard?: unknown }).__hxTgDeleteGuard;
});

describe("tg-delete-guard 1.6 digit + chat ops", () => {
  it("runs digit-only without hardblock badge", () => {
    expect(TG_HARD_BLOCK_ALL_FINAL_DELETE).toBe(false);
    expect(TG_SHOW_INJECT_BADGE).toBe(false);
    expect(TG_DELETE_GUARD_VERSION).toBe("tg-delete-guard-1.6.0");
    installTgDeleteGuard();
    expect(document.querySelector("[data-hx-tg-delete-guard-badge]")).toBeNull();
  });

  it("does not block CANCEL", () => {
    document.body.innerHTML = `
      <div class="bubbles">
        <div class="bubble selected" data-mid="1" aria-selected="true">
          <div class="message"><div class="text-content">hello 12</div></div>
        </div>
      </div>
      <div class="popup"><button id="cancel">CANCEL</button><button id="del">DELETE</button></div>`;
    installTgDeleteGuard();
    const cancel = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("cancel")!.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(false);
  });

  it("blocks DELETE when pending has digits and reports trigger_text", () => {
    document.body.innerHTML = `
      <div class="bubbles">
        <div class="bubble selected" data-mid="3" aria-selected="true">
          <div class="message"><div class="text-content">123</div></div>
        </div>
        <div class="selection-wrapper">1 message
          <button id="trash" class="btn-color-danger"><span class="tgico-delete"></span></button>
        </div>
      </div>`;
    installTgDeleteGuard({ ctx: { account_env_id: "tg_env" } });
    document.getElementById("trash")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(snapshotTgPendingCandidates().some((m) => m.text === "123")).toBe(true);

    const popup = document.createElement("div");
    popup.className = "popup";
    popup.innerHTML = `<div>Delete message</div><button id="cancel">CANCEL</button><button id="del">DELETE</button>`;
    document.body.appendChild(popup);
    installTgDeleteGuard({ ctx: { account_env_id: "tg_env" } });

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("del")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(document.querySelector("[data-hx-delete-guard-dialog]")?.textContent).toContain(DELETE_GUARD_POPUP_TEXT);
    const events = drainTgDeleteGuardEvents();
    expect(events[0]?.trigger_text).toBe("123");
    expect(events[0]?.sensitive_counts?.HAS_DIGIT).toBe(1);
  });

  it("allows DELETE when pending has no digits", () => {
    document.body.innerHTML = `
      <div class="bubbles">
        <div class="bubble selected" data-mid="2" aria-selected="true">
          <div class="message"><div class="text-content">hello</div></div>
        </div>
      </div>`;
    installTgDeleteGuard();
    snapshotTgPendingCandidates();
    const popup = document.createElement("div");
    popup.className = "popup";
    popup.innerHTML = `<div>Delete message</div><button id="del">DELETE</button>`;
    document.body.appendChild(popup);
    installTgDeleteGuard();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("del")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(drainTgDeleteGuardEvents()).toHaveLength(0);
  });

  it("multi-select: trigger_text includes all digit messages only", () => {
    document.body.innerHTML = `
      <div class="bubbles">
        <div class="bubble selected" data-mid="a" aria-selected="true">
          <div class="message"><div class="text-content">order 11</div></div>
        </div>
        <div class="bubble selected" data-mid="b" aria-selected="true">
          <div class="message"><div class="text-content">plain hello</div></div>
        </div>
        <div class="bubble selected" data-mid="c" aria-selected="true">
          <div class="message"><div class="text-content">pin 22</div></div>
        </div>
        <div class="selection-wrapper">3 messages
          <button id="trash" class="btn-color-danger"><span class="tgico-delete"></span></button>
        </div>
      </div>`;
    installTgDeleteGuard({ ctx: { account_env_id: "tg_env" } });
    document.getElementById("trash")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    const popup = document.createElement("div");
    popup.className = "popup";
    popup.innerHTML = `<div>Delete message</div><button id="del">DELETE</button>`;
    document.body.appendChild(popup);
    installTgDeleteGuard({ ctx: { account_env_id: "tg_env" } });

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("del")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const events = drainTgDeleteGuardEvents();
    expect(events[0]?.sensitive_counts?.HAS_DIGIT).toBe(2);
    expect(events[0]?.trigger_text).toBe(joinDeleteGuardTriggerTexts(["order 11", "pin 22"]));
    expect(events[0]?.trigger_text).toContain("order 11");
    expect(events[0]?.trigger_text).toContain("pin 22");
    expect(events[0]?.trigger_text).not.toContain("plain hello");
  });

  it("blocks delete this chat when restricted", () => {
    expect(isTgDeleteChatLabel("删除这个聊天")).toBe(true);
    document.body.innerHTML = `
      <div class="chatlist-chat">
        <div class="peer-title">David</div>
      </div>
      <button id="delchat">删除这个聊天</button>`;
    installTgDeleteGuard({ ctx: { delete_unrestricted: false } });
    document.querySelector(".chatlist-chat")!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("delchat")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(document.querySelector("[data-hx-delete-guard-dialog]")?.textContent).toContain(
      CHAT_OP_DENIED_POPUP_TEXT
    );
    const events = drainTgDeleteGuardEvents();
    expect(events[0]?.reason_code).toBe("违规删除聊天");
    expect(events[0]?.trigger_text).toBe("David");
  });

  it("allows delete chat when unrestricted", () => {
    document.body.innerHTML = `<button id="delchat">Delete this chat</button>`;
    installTgDeleteGuard({ ctx: { delete_unrestricted: true } });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("delchat")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(drainTgDeleteGuardEvents()).toHaveLength(0);
  });

  it("menu Delete is entry (does not block)", () => {
    document.body.innerHTML = `
      <div class="bubbles">
        <div class="bubble selected" data-mid="9" aria-selected="true">
          <div class="message"><div class="text-content">123</div></div>
        </div>
      </div>
      <button id="menu-del">Delete</button>`;
    installTgDeleteGuard();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("menu-del")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(drainTgDeleteGuardEvents()).toHaveLength(0);
  });

  it("injection has no exports / _js_1 and digit-only flags", () => {
    const enable = buildTgDeleteGuardEnableInjection();
    expect(enable).not.toMatch(/\bexports\./);
    expect(enable).not.toMatch(/_js_1\./);
    expect(enable).toContain("TG_HARD_BLOCK_ALL_FINAL_DELETE");
    const result = eval(enable) as { ok?: boolean; hard_block?: boolean };
    expect(result.ok).toBe(true);
    expect(result.hard_block).toBe(false);
  });
});
