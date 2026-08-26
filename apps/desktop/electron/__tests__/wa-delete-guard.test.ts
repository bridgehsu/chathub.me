import { afterEach, describe, expect, it } from "vitest";
import {
  DELETE_GUARD_POPUP_TEXT,
  CHAT_OP_DENIED_POPUP_TEXT,
  HARD_BLOCK_ALL_FINAL_DELETE,
  WA_DELETE_GUARD_VERSION,
  buildWaDeleteGuardEnableInjection,
  installWaDeleteGuard,
  uninstallWaDeleteGuard,
  isFinalDeleteConfirmLabel,
  isWaClearChatLabel,
  isWaDeleteChatLabel,
  drainWaDeleteGuardEvents
} from "../wa-delete-guard";

afterEach(() => {
  uninstallWaDeleteGuard();
  document.body.innerHTML = "";
  delete (window as unknown as { __hxDeleteGuard?: unknown }).__hxDeleteGuard;
});

describe("wa-delete-guard 1.6 digit + chat ops", () => {
  it("runs in digit-only mode without hardblock badge", () => {
    expect(HARD_BLOCK_ALL_FINAL_DELETE).toBe(false);
    expect(WA_DELETE_GUARD_VERSION).toBe("wa-delete-guard-1.6.0");
    expect(isFinalDeleteConfirmLabel("从我这端删除")).toBe(true);
    installWaDeleteGuard();
    expect(document.querySelector("[data-hx-delete-guard-badge]")).toBeNull();
  });

  it("does not block 取消", () => {
    document.body.innerHTML = `
      <div id="main">
        <div class="row">
          <div role="checkbox" aria-checked="true"></div>
          <div data-testid="msg-container" data-id="true_x_A">
            <span class="selectable-text">订单12</span>
          </div>
        </div>
      </div>
      <div role="dialog">
        <div>是否删除消息？</div>
        <button id="cancel">取消</button>
        <button id="confirm">从我这端删除</button>
      </div>`;
    installWaDeleteGuard({ ctx: { account_env_id: "e1" } });
    const cancelClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("cancel")!.dispatchEvent(cancelClick);
    expect(cancelClick.defaultPrevented).toBe(false);
  });

  it("blocks confirm when pending text has digits and reports trigger_text", () => {
    document.body.innerHTML = `
      <div id="main">
        <div class="row">
          <div role="checkbox" aria-checked="true"></div>
          <div data-testid="msg-container" data-id="true_x_B">
            <span class="selectable-text">hello 99</span>
          </div>
        </div>
        <div data-testid="selection-toolbar">已选1项
          <button id="trash" aria-label="Delete"><span data-icon="delete"></span></button>
        </div>
      </div>`;
    installWaDeleteGuard({ ctx: { account_env_id: "e1" } });
    document.getElementById("trash")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.innerHTML = `<div>是否删除消息？</div><button id="cancel">取消</button><button id="confirm">从我这端删除</button>`;
    document.body.appendChild(dialog);
    installWaDeleteGuard({ ctx: { account_env_id: "e1" } });

    const confirm = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("confirm")!.dispatchEvent(confirm);
    expect(confirm.defaultPrevented).toBe(true);
    expect(document.querySelector("[data-hx-delete-guard-dialog]")?.textContent).toContain(
      DELETE_GUARD_POPUP_TEXT
    );
    const events = drainWaDeleteGuardEvents();
    expect(events[0]?.trigger_text).toContain("99");
    expect(events[0]?.reason_code).toBe("违规删除");
  });

  it("allows confirm when pending text has no digits", () => {
    document.body.innerHTML = `
      <div id="main">
        <div class="row">
          <div role="checkbox" aria-checked="true"></div>
          <div data-testid="msg-container" data-id="true_x_C">
            <span class="selectable-text">hello world</span>
          </div>
        </div>
      </div>`;
    installWaDeleteGuard();
    const bubble = document.querySelector("[data-id]") as HTMLElement;
    bubble.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));

    const btn = document.createElement("button");
    btn.id = "confirm";
    btn.textContent = "从我这端删除";
    document.body.appendChild(btn);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    btn.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(drainWaDeleteGuardEvents()).toHaveLength(0);
  });

  it("multi-select: trigger_text includes all digit messages only", () => {
    document.body.innerHTML = `
      <div id="main">
        <div class="row">
          <div role="checkbox" aria-checked="true"></div>
          <div data-testid="msg-container" data-id="true_x_D1">
            <span class="selectable-text">order 11</span>
          </div>
        </div>
        <div class="row">
          <div role="checkbox" aria-checked="true"></div>
          <div data-testid="msg-container" data-id="true_x_D2">
            <span class="selectable-text">plain hello</span>
          </div>
        </div>
        <div class="row">
          <div role="checkbox" aria-checked="true"></div>
          <div data-testid="msg-container" data-id="true_x_D3">
            <span class="selectable-text">pin 22</span>
          </div>
        </div>
        <div data-testid="selection-toolbar">已选3项
          <button id="trash" aria-label="Delete"><span data-icon="delete"></span></button>
        </div>
      </div>`;
    installWaDeleteGuard({ ctx: { account_env_id: "e1" } });
    document.getElementById("trash")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.innerHTML = `<div>是否删除消息？</div><button id="cancel">取消</button><button id="confirm">从我这端删除</button>`;
    document.body.appendChild(dialog);
    installWaDeleteGuard({ ctx: { account_env_id: "e1" } });

    const confirm = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("confirm")!.dispatchEvent(confirm);
    expect(confirm.defaultPrevented).toBe(true);
    const events = drainWaDeleteGuardEvents();
    expect(events[0]?.sensitive_counts?.HAS_DIGIT).toBe(2);
    expect(events[0]?.trigger_text).toContain("order 11");
    expect(events[0]?.trigger_text).toContain("pin 22");
    expect(events[0]?.trigger_text).not.toContain("plain hello");
  });

  it("blocks 清空聊天 / 删除聊天 when restricted and reports chat name", () => {
    expect(isWaClearChatLabel("清空聊天")).toBe(true);
    expect(isWaDeleteChatLabel("删除聊天")).toBe(true);
    document.body.innerHTML = `
      <div id="pane-side">
        <div data-testid="cell-frame-container" tabindex="0">
          <span title="文杰 朱">文杰 朱</span>
        </div>
      </div>
      <button id="clear">清空聊天</button>
      <button id="delchat">删除聊天</button>`;
    installWaDeleteGuard({ ctx: { account_env_id: "e1", delete_unrestricted: false } });
    document.querySelector("[data-testid='cell-frame-container']")!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );
    const clearClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("clear")!.dispatchEvent(clearClick);
    expect(clearClick.defaultPrevented).toBe(true);
    expect(document.querySelector("[data-hx-delete-guard-dialog]")?.textContent).toContain(
      CHAT_OP_DENIED_POPUP_TEXT
    );
    const clearEvents = drainWaDeleteGuardEvents();
    expect(clearEvents[0]?.reason_code).toBe("违规清空聊天");
    expect(clearEvents[0]?.trigger_text).toContain("文杰");

    document.querySelector("[data-hx-delete-guard-dialog]")?.remove();
    document.querySelector("[data-testid='cell-frame-container']")!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );
    const delClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("delchat")!.dispatchEvent(delClick);
    expect(delClick.defaultPrevented).toBe(true);
    const delEvents = drainWaDeleteGuardEvents();
    expect(delEvents[0]?.reason_code).toBe("违规删除聊天");
    expect(delEvents[0]?.trigger_text).toContain("文杰");
  });

  it("allows chat ops when delete_unrestricted", () => {
    document.body.innerHTML = `<button id="delchat">删除聊天</button>`;
    installWaDeleteGuard({ ctx: { delete_unrestricted: true } });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("delchat")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(drainWaDeleteGuardEvents()).toHaveLength(0);
  });

  it("injection strips exports and installs without badge", () => {
    const enable = buildWaDeleteGuardEnableInjection();
    expect(enable).not.toMatch(/\bexports\./);
    expect(enable).toContain("HARD_BLOCK_ALL_FINAL_DELETE");
    const result = eval(enable) as { ok?: boolean; hard_block?: boolean };
    expect(result.ok).toBe(true);
    expect(result.hard_block).toBe(false);
    expect(document.querySelector("[data-hx-delete-guard-badge]")).toBeNull();
  });
});
