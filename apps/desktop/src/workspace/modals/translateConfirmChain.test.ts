import { describe, expect, it } from "vitest";
import {
  applyNextHop,
  defaultOutboundSourceLang,
  hopLabel,
  langForChainRole,
  makeEmptyHop,
  makeOriginalHop,
  oppositeChainRole,
  resolveConfirmSendText
} from "./translateConfirmChain";

describe("translateConfirmChain", () => {
  it("toggles source ↔ send and maps languages", () => {
    expect(oppositeChainRole("source")).toBe("send");
    expect(oppositeChainRole("send")).toBe("source");
    expect(langForChainRole("send", "zh", "en")).toBe("en");
    expect(langForChainRole("source", "zh", "en")).toBe("zh");
  });

  it("labels original vs send", () => {
    expect(hopLabel("source")).toBe("原文语");
    expect(hopLabel("send")).toBe("发送语");
    expect(hopLabel("source")).toBe("原文语");
  });

  it("defaults undetectable source lang to zh", () => {
    expect(defaultOutboundSourceLang("auto")).toBe("zh");
    expect(defaultOutboundSourceLang("")).toBe("zh");
    expect(defaultOutboundSourceLang("en")).toBe("en");
  });

  it("updates the next hop and drops stale chain after it", () => {
    const original = makeOriginalHop("你好", "zh");
    const send = { ...makeEmptyHop("send", "en"), loading: false, text: "Hello" };
    const back = { ...makeEmptyHop("source", "zh"), loading: false, text: "你好啊" };
    const hops = [original, send, back];
    const next = { ...makeEmptyHop("send", "en"), loading: false, text: "Hi there" };
    const out = applyNextHop(hops, 0, next);
    expect(out).toHaveLength(2);
    expect(out[1]?.text).toBe("Hi there");
    expect(out[1]?.id).toBe(send.id);
  });

  it("prefers live textarea value over stale hop text when confirming send", () => {
    expect(resolveConfirmSendText({ textareaValue: "1人", hopText: "1" }).trim()).toBe("1人");
    expect(resolveConfirmSendText({ textareaValue: "  ", hopText: "1人" }).trim()).toBe("1人");
    expect(resolveConfirmSendText({ textareaValue: null, hopText: "1" }).trim()).toBe("1");
  });
});
