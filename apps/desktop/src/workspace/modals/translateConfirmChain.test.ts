import { describe, expect, it } from "vitest";
import {
  applyNextHop,
  defaultOutboundSourceLang,
  hopLabel,
  langForChainRole,
  makeEmptyHop,
  makeOriginalHop,
  oppositeChainRole
} from "./translateConfirmChain";

describe("translateConfirmChain", () => {
  it("toggles source ↔ send and maps languages", () => {
    expect(oppositeChainRole("source")).toBe("send");
    expect(oppositeChainRole("send")).toBe("source");
    expect(langForChainRole("send", "zh", "en")).toBe("en");
    expect(langForChainRole("source", "zh", "en")).toBe("zh");
  });

  it("labels original vs send", () => {
    expect(hopLabel("source", 0)).toBe("原文语");
    expect(hopLabel("send", 1)).toBe("发送语");
    expect(hopLabel("source", 2)).toBe("原文语");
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
});
