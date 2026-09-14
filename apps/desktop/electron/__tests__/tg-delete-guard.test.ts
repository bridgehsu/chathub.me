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
  isTgDeleteChatLabel,
  isTgClearHistoryLabel,
  isTgLeaveGroupDialogText,
  isTgLeaveGroupConfirmLabel,
  isTgAmbiguousLeaveConfirmLabel,
  isTgFinalDeleteConfirmLabel
} from "../tg-delete-guard";
import {
  CHAT_OP_DENIED_POPUP_TEXT,
  CLEAR_CHAT_REASON,
  DELETE_CHAT_REASON,
  DELETE_GUARD_POPUP_TEXT,
  LEAVE_GROUP_REASON,
  joinDeleteGuardTriggerTexts
} from "../wa-delete-guard";

afterEach(() => {
  uninstallTgDeleteGuard();
  document.body.innerHTML = "";
  delete (window as unknown as { __hxTgDeleteGuard?: unknown }).__hxTgDeleteGuard;
});

describe("tg-delete-guard 1.7 digit + chat ops + leave group", () => {
  it("runs digit-only without hardblock badge", () => {
    expect(TG_HARD_BLOCK_ALL_FINAL_DELETE).toBe(false);
    expect(TG_SHOW_INJECT_BADGE).toBe(false);
    expect(TG_DELETE_GUARD_VERSION).toBe("tg-delete-guard-1.7.8");
    installTgDeleteGuard();
    expect(document.querySelector("[data-hx-tg-delete-guard-badge]")).toBeNull();
  });

  it("does not treat 删除对话 as delete-chat (leave confirm only)", () => {
    expect(isTgDeleteChatLabel("删除对话")).toBe(false);
    expect(isTgAmbiguousLeaveConfirmLabel("删除对话")).toBe(true);
    expect(isTgLeaveGroupConfirmLabel("退出群组")).toBe(true);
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
      <div class="chat-info"><div class="peer-title">测试群B</div></div>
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
    expect(events[0]?.trigger_text).toContain("违规删除｜");
    expect(events[0]?.trigger_text).toMatch(/单聊|群聊|未知会话/);
    expect(events[0]?.trigger_text).toContain("对方：测试群B");
    expect(events[0]?.trigger_text).toContain("123");
    expect(events[0]?.sensitive_counts?.HAS_DIGIT).toBe(1);
  });

  it("blocks mixed-case Delete confirm inside Delete message dialog (not as entry)", () => {
    expect(isTgFinalDeleteConfirmLabel("DELETE")).toBe(true);
    expect(isTgFinalDeleteConfirmLabel("Delete")).toBe(false);
    document.body.innerHTML = `
      <div class="chat-info"><div class="peer-title">MickeyDiud</div></div>
      <div class="bubbles">
        <div class="bubble selected" data-mid="9" aria-selected="true">
          <div class="message"><div class="text-content">hhhh123</div></div>
        </div>
      </div>
      <div class="popup">
        <div>Delete message</div>
        <div>Are you sure you want to delete this message?</div>
        <button id="cancel">CANCEL</button>
        <button id="del" class="btn-color-danger">Delete</button>
      </div>`;
    installTgDeleteGuard({ ctx: { account_env_id: "tg_env" } });
    snapshotTgPendingCandidates();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("del")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const events = drainTgDeleteGuardEvents();
    expect(events[0]?.reason_code).toBe("违规删除");
    expect(events[0]?.trigger_text).toContain("MickeyDiud");
    expect(events[0]?.trigger_text).toContain("123");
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
    expect(events[0]?.trigger_text).toContain("违规删除｜");
    expect(events[0]?.trigger_text).toContain("对方：");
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
    expect(events[0]?.trigger_text).toContain("删除聊天｜");
    expect(events[0]?.trigger_text).toContain("对方：David");
  });

  it("blocks Clear history / CLEAR HISTORY as 违规清空聊天", () => {
    expect(isTgClearHistoryLabel("Clear history")).toBe(true);
    expect(isTgClearHistoryLabel("CLEAR HISTORY")).toBe(true);
    document.body.innerHTML = `
      <div class="chat-info"><div class="peer-title">David</div></div>
      <div class="popup">
        <div>Clear History</div>
        <div>Are you sure you want to delete all messages in this chat?</div>
        <button id="cancel">取消</button>
        <button id="clear" class="btn-color-danger">CLEAR HISTORY</button>
      </div>`;
    installTgDeleteGuard({ ctx: { delete_unrestricted: false, account_env_id: "tg_env" } });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("clear")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(document.querySelector("[data-hx-delete-guard-dialog]")?.textContent).toContain(
      CHAT_OP_DENIED_POPUP_TEXT
    );
    const events = drainTgDeleteGuardEvents();
    expect(events[0]?.reason_code).toBe(CLEAR_CHAT_REASON);
    expect(events[0]?.policy_action).toBe("block_clear_chat");
    expect(events[0]?.trigger_text).toContain("清空聊天｜");
    expect(events[0]?.trigger_text).toContain("对方：David");
  });

  it("blocks Clear history menu entry", () => {
    document.body.innerHTML = `
      <div class="chatlist-chat"><div class="peer-title">David</div></div>
      <button id="menu-clear">Clear history</button>`;
    installTgDeleteGuard({ ctx: { delete_unrestricted: false } });
    document.querySelector(".chatlist-chat")!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("menu-clear")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const events = drainTgDeleteGuardEvents();
    expect(events[0]?.reason_code).toBe(CLEAR_CHAT_REASON);
    expect(events[0]?.trigger_text).toContain("清空聊天｜");
    expect(events[0]?.trigger_text).toContain("对方：David");
  });

  it("allows English Leave group DELETE CHAT and alerts leave (not chat-delete block)", () => {
    expect(isTgLeaveGroupDialogText("Leave group\nAre you sure you want to delete and leave the group X?")).toBe(
      true
    );
    expect(isTgAmbiguousLeaveConfirmLabel("DELETE CHAT")).toBe(true);
    document.body.innerHTML = `
      <div class="chat-info"><div class="peer-title">测试英文退群监控</div></div>
      <div class="popup">
        <div class="popup-title">Leave group</div>
        <div class="popup-description">Are you sure you want to delete and leave the group 测试英文退群监控?</div>
        <button id="cancel">CANCEL</button>
        <button id="leave" class="btn-color-danger">DELETE CHAT</button>
      </div>`;
    installTgDeleteGuard({ ctx: { delete_unrestricted: false, account_env_id: "tg_env" } });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("leave")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(document.querySelector("[data-hx-delete-guard-dialog]")).toBeNull();
    const events = drainTgDeleteGuardEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.action_type).toBe("DELETE_GUARD_LEAVE_GROUP");
    expect(events[0]?.policy_action).toBe("alert_only");
    expect(events[0]?.reason_code).toBe(LEAVE_GROUP_REASON);
    expect(events[0]?.trigger_text).toContain("测试英文退群监控");
  });

  it("alerts Chinese leave confirm 删除对话 without blocking", () => {
    expect(isTgAmbiguousLeaveConfirmLabel("删除对话")).toBe(true);
    expect(
      isTgLeaveGroupDialogText("退出群组\n您确定要删除并退出 测试英文退出4 群组吗？")
    ).toBe(true);
    document.body.innerHTML = `
      <div class="chat-info"><div class="peer-title">测试英文退出4</div></div>
      <div class="popup">
        <div class="popup-title">退出群组</div>
        <div>您确定要删除并退出 测试英文退出4 群组吗？</div>
        <button id="cancel">取消</button>
        <button id="leave" class="btn-color-danger">删除对话</button>
      </div>`;
    installTgDeleteGuard({ ctx: { account_env_id: "tg_env" } });
    const leaveBtn = document.getElementById("leave")!;
    // 模拟真实手势：pointerdown + click，应只告警一次
    leaveBtn.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    leaveBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    const events = drainTgDeleteGuardEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.reason_code).toBe(LEAVE_GROUP_REASON);
    expect(events[0]?.action_type).toBe("DELETE_GUARD_LEAVE_GROUP");
    expect(events[0]?.trigger_text).toContain("测试英文退出4");
  });

  it("alerts Chinese leave confirm without blocking", () => {
    document.body.innerHTML = `
      <div class="chat-info"><div class="peer-title">中文退群群</div></div>
      <div class="popup">
        <div>退出群组</div>
        <div>确定要删除并退出群组吗？</div>
        <button id="cancel">取消</button>
        <button id="leave">退出群组</button>
      </div>`;
    installTgDeleteGuard({ ctx: { account_env_id: "tg_env" } });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("leave")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    const events = drainTgDeleteGuardEvents();
    expect(events[0]?.reason_code).toBe(LEAVE_GROUP_REASON);
    expect(events[0]?.action_type).toBe("DELETE_GUARD_LEAVE_GROUP");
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
