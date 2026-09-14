import { afterEach, describe, expect, it } from "vitest";
import {
  DELETE_GUARD_POPUP_TEXT,
  CHAT_OP_DENIED_POPUP_TEXT,
  HARD_BLOCK_ALL_FINAL_DELETE,
  LEAVE_GROUP_REASON,
  WA_DELETE_GUARD_VERSION,
  buildWaDeleteGuardEnableInjection,
  installWaDeleteGuard,
  uninstallWaDeleteGuard,
  isFinalDeleteConfirmLabel,
  isDeleteEntryLabel,
  isWaClearChatLabel,
  isWaDeleteChatLabel,
  isWaLeaveGroupLabel,
  isWaLeaveGroupDialogText,
  detectWaChatKind,
  drainWaDeleteGuardEvents
} from "../wa-delete-guard";

afterEach(() => {
  uninstallWaDeleteGuard();
  document.body.innerHTML = "";
  delete (window as unknown as { __hxDeleteGuard?: unknown }).__hxDeleteGuard;
});

describe("wa-delete-guard 1.7 digit + chat ops + leave group", () => {
  it("detects WA group vs direct from message data-id", () => {
    document.body.innerHTML = `
      <div id="main">
        <div data-testid="msg-container" data-id="false_120363@g.us_AAA">hi</div>
      </div>`;
    expect(detectWaChatKind()).toBe("group");
    document.body.innerHTML = `
      <div id="main">
        <header>在线</header>
        <div data-testid="msg-container" data-id="true_8613800009058@c.us_BBB">hi</div>
      </div>`;
    expect(detectWaChatKind()).toBe("direct");
  });

  it("runs in digit-only mode without hardblock badge", () => {
    expect(HARD_BLOCK_ALL_FINAL_DELETE).toBe(false);
    expect(WA_DELETE_GUARD_VERSION).toBe("wa-delete-guard-1.7.5");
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
        <header>
          <div data-testid="conversation-info-header">
            <span dir="auto">测试群A</span>
          </div>
        </header>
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
    expect(events[0]?.trigger_text).toContain("违规删除｜");
    expect(events[0]?.trigger_text).toMatch(/单聊|群聊|未知会话/);
    expect(events[0]?.trigger_text).toContain("对方：测试群A");
    expect(events[0]?.trigger_text).toContain("99");
    expect(events[0]?.reason_code).toBe("违规删除");
  });

  it("blocks WA Chinese confirm 从我这里删除 / 要删除消息吗", () => {
    expect(isFinalDeleteConfirmLabel("从我这里删除")).toBe(true);
    expect(isFinalDeleteConfirmLabel("对所有人删除")).toBe(true);
    expect(isDeleteEntryLabel("从我这里删除")).toBe(false);
    document.body.innerHTML = `
      <div id="main">
        <header><div data-testid="conversation-info-header"><span dir="auto">黄杰刘</span></div></header>
        <div class="row">
          <div role="checkbox" aria-checked="true"></div>
          <div data-testid="msg-container" data-id="true_x_new">
            <span class="selectable-text">hhhh123</span>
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
    dialog.innerHTML = `
      <div>要删除消息吗？</div>
      <button id="everyone">对所有人删除</button>
      <button id="forme">从我这里删除</button>
      <button id="cancel">取消</button>`;
    document.body.appendChild(dialog);
    installWaDeleteGuard({ ctx: { account_env_id: "e1" } });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("forme")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const events = drainWaDeleteGuardEvents();
    expect(events[0]?.reason_code).toBe("违规删除");
    expect(events[0]?.trigger_text).toContain("黄杰刘");
    expect(events[0]?.trigger_text).toContain("123");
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
    expect(clearEvents[0]?.trigger_text).toContain("清空聊天｜");
    expect(clearEvents[0]?.trigger_text).toContain("对方：");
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
    expect(delEvents[0]?.trigger_text).toContain("删除聊天｜");
    expect(delEvents[0]?.trigger_text).toContain("对方：");
    expect(delEvents[0]?.trigger_text).toContain("文杰");
  });

  it("resolves clear-chat target from open conversation header when menu is portaled", () => {
    document.body.innerHTML = `
      <div id="main">
        <header>
          <div data-testid="conversation-info-header">
            <span dir="auto" title="+86 13800009058">+86 *** 9058</span>
          </div>
        </header>
      </div>
      <div data-testid="menu-portal">
        <button id="clear">清空聊天</button>
      </div>`;
    installWaDeleteGuard({ ctx: { account_env_id: "e1" } });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("clear")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const events = drainWaDeleteGuardEvents();
    expect(events[0]?.trigger_text).toContain("清空聊天｜");
    expect(events[0]?.trigger_text).toContain("对方：+86 *** 9058");
  });

  it("allows chat ops when delete_unrestricted", () => {
    document.body.innerHTML = `<button id="delchat">删除聊天</button>`;
    installWaDeleteGuard({ ctx: { delete_unrestricted: true } });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("delchat")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(drainWaDeleteGuardEvents()).toHaveLength(0);
  });

  it("alerts English Exit group without blocking", () => {
    expect(isWaLeaveGroupLabel("Exit group")).toBe(true);
    expect(isWaLeaveGroupDialogText("Exit group?\nAre you sure you want to leave this group?")).toBe(true);
    expect(isWaDeleteChatLabel("Exit group")).toBe(false);
    document.body.innerHTML = `
      <div id="pane-side">
        <div data-testid="cell-frame-container" tabindex="0">
          <span title="WA EN Leave Group">WA EN Leave Group</span>
        </div>
      </div>
      <div role="dialog">
        <div>Exit group?</div>
        <div>Are you sure you want to leave the group WA EN Leave Group?</div>
        <button id="cancel">Cancel</button>
        <button id="leave">Exit group</button>
      </div>`;
    installWaDeleteGuard({ ctx: { account_env_id: "wa_env" } });
    document.querySelector("[data-testid='cell-frame-container']")!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );
    const leaveBtn = document.getElementById("leave")!;
    leaveBtn.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    leaveBtn.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(document.querySelector("[data-hx-delete-guard-dialog]")).toBeNull();
    const events = drainWaDeleteGuardEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.action_type).toBe("DELETE_GUARD_LEAVE_GROUP");
    expect(events[0]?.policy_action).toBe("alert_only");
    expect(events[0]?.reason_code).toBe(LEAVE_GROUP_REASON);
    expect(events[0]?.trigger_text).toContain("WA EN Leave Group");
  });

  it("alerts Chinese 退出群组 without blocking (once per gesture)", () => {
    expect(isWaLeaveGroupLabel("退出群组")).toBe(true);
    document.body.innerHTML = `
      <div id="pane-side">
        <div data-testid="cell-frame-container" tabindex="0">
          <span title="中文退群群">中文退群群</span>
        </div>
      </div>
      <div role="dialog">
        <div>退出群组？</div>
        <button id="cancel">取消</button>
        <button id="leave">退出群组</button>
      </div>`;
    installWaDeleteGuard({ ctx: { account_env_id: "wa_env" } });
    document.querySelector("[data-testid='cell-frame-container']")!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );
    const leaveBtn = document.getElementById("leave")!;
    leaveBtn.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    leaveBtn.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, cancelable: true }));
    leaveBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    const events = drainWaDeleteGuardEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.reason_code).toBe(LEAVE_GROUP_REASON);
    expect(events[0]?.action_type).toBe("DELETE_GUARD_LEAVE_GROUP");
    expect(events[0]?.trigger_text).toContain("中文退群群");
  });

  it("resolves leave label when click is nested under data-testid popup shell", () => {
    expect(isWaLeaveGroupLabel("退出并从我这端删除")).toBe(true);
    expect(
      isWaLeaveGroupDialogText('要退出群组“测试英文退出2”吗？你退出群组时，只有管理员会收到相关通知。')
    ).toBe(true);
    document.body.innerHTML = `
      <div id="pane-side">
        <div data-testid="cell-frame-container" tabindex="0">
          <span title="测试英文退出2">测试英文退出2</span>
        </div>
      </div>
      <div data-testid="popup-contents" aria-label="要退出群组测试英文退出2吗？ 退出群组 退出并从我这端删除 取消">
        <div>要退出群组“测试英文退出2”吗？</div>
        <div data-testid="popup-controls">
          <div role="button" tabindex="0"><span id="leave-span">退出群组</span></div>
          <div role="button" tabindex="0" id="leave-delete">退出并从我这端删除</div>
          <div role="button" tabindex="0">取消</div>
        </div>
      </div>`;
    installWaDeleteGuard({ ctx: { account_env_id: "wa_env" } });
    document.querySelector("[data-testid='cell-frame-container']")!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );
    const span = document.getElementById("leave-span")!;
    span.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    span.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    const events = drainWaDeleteGuardEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.reason_code).toBe(LEAVE_GROUP_REASON);
    expect(events[0]?.trigger_text).toContain("测试英文退出2");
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
