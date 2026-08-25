import { describe, expect, it } from "vitest";
import {
  applyNextHop,
  defaultOutboundSourceLang,
  hopLabel,
  langForChainRole,
  makeEmptyHop,
  makeSendHop,
  oppositeChainRole,
  resolveConfirmSendText
} from "./translateConfirmChain";

describe("translateConfirmChain", () => {
  it("toggles send ↔ verify and maps languages", () => {
    expect(oppositeChainRole("send")).toBe("verify");
    expect(oppositeChainRole("verify")).toBe("send");
    expect(langForChainRole("send", "zh", "en")).toBe("en");
    expect(langForChainRole("verify", "zh", "en")).toBe("zh");
  });

  it("labels send vs verify", () => {
    expect(hopLabel("send")).toBe("发送语");
    expect(hopLabel("verify")).toBe("回译校对");
  });

  it("defaults undetectable source lang to zh", () => {
    expect(defaultOutboundSourceLang("auto")).toBe("zh");
    expect(defaultOutboundSourceLang("")).toBe("zh");
    expect(defaultOutboundSourceLang("en")).toBe("en");
  });

  it("keeps at most two hops", () => {
    const send = makeSendHop("Hello", "en");
    const verify = { ...makeEmptyHop("verify", "zh"), loading: false, text: "你好" };
    const hops = [send, verify];
    const next = { ...makeEmptyHop("verify", "zh"), loading: false, text: "你好啊" };
    const out = applyNextHop(hops, 0, next);
    expect(out).toHaveLength(2);
    expect(out[1]?.text).toBe("你好啊");
    expect(out[1]?.id).toBe(verify.id);
  });

  it("prefers live textarea value over stale hop text when confirming send", () => {
    expect(resolveConfirmSendText({ textareaValue: "1人", hopText: "1" }).trim()).toBe("1人");
    expect(resolveConfirmSendText({ textareaValue: "  ", hopText: "1人" }).trim()).toBe("1人");
    expect(resolveConfirmSendText({ textareaValue: null, hopText: "1" }).trim()).toBe("1");
  });
});
