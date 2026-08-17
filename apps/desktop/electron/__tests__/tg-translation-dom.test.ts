import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sampleTgBubbleColors } from "../tg-adapter";
import {
  buildTgApplyTranslationResultsInjection,
  buildTgCollectTranslationTargetsInjection
} from "../tg-translation-dom";

const src = readFileSync(join(__dirname, "../tg-translation-dom.ts"), "utf8");

describe("tg-translation-dom blocked/protected term parity", () => {
  it("injects blocked term patterns like WA", () => {
    expect(src).toContain("configureBlockedTermsDriver");
    expect(src).toContain("__hxBlockedTermPatterns");
    expect(src).toContain("buildTgConfigureBlockedTermsInjection");
  });

  it("renders BLOCKED_TERM_DETECTED instead of silently skipping", () => {
    expect(src).toContain('error_code === "BLOCKED_TERM_DETECTED"');
    expect(src).toContain('isBlocked ? "blocked" : "failed"');
    expect(src).toContain("翻译结果含有黑名单词，已拦截展示");
  });
});

describe("tg translation panel matches chat bubble colors", () => {
  it("injects bubble color sampling into collect/apply", () => {
    expect(src).toContain("sampleTgBubbleColors");
    expect(src).toContain("panelStyleForTone(resolved, colors)");
    expect(src).toContain("border-top:1px solid color-mix");
    const collect = buildTgCollectTranslationTargetsInjection(5);
    const apply = buildTgApplyTranslationResultsInjection([]);
    expect(collect).toContain("sampleTgBubbleColors");
    expect(collect).toContain("--message-background-color");
    expect(collect).toContain("--primary-text-color");
    expect(apply).toContain("sampleTgBubbleColors");
  });

  it("samples incoming bubble fill and text color", () => {
    document.body.innerHTML = "";
    document.documentElement.classList.remove("night", "dark");
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    const content = document.createElement("div");
    content.className = "bubble-content";
    content.style.backgroundColor = "rgb(33, 33, 33)";
    const text = document.createElement("div");
    text.className = "text-content";
    text.style.color = "rgb(250, 250, 250)";
    text.textContent = "hi";
    const message = document.createElement("div");
    message.className = "message";
    message.appendChild(text);
    content.appendChild(message);
    bubble.appendChild(content);
    document.body.appendChild(bubble);

    const colors = sampleTgBubbleColors(bubble);
    expect(colors.bg.replace(/\s/g, "")).toMatch(/rgb\(33,33,33\)|#212121/i);
    expect(colors.color.replace(/\s/g, "")).toMatch(/rgb\(250,250,250\)|#fafafa|#ffffff/i);
  });

  it("samples outgoing bubble css vars when computed fill is transparent", () => {
    document.body.innerHTML = "";
    const chat = document.createElement("div");
    chat.className = "chat";
    chat.style.setProperty("--message-out-background-color", "#eeffde");
    chat.style.setProperty("--message-out-primary-color", "#000000");
    const bubble = document.createElement("div");
    bubble.className = "bubble is-out";
    const content = document.createElement("div");
    content.className = "bubble-content";
    bubble.appendChild(content);
    chat.appendChild(bubble);
    document.body.appendChild(chat);

    const colors = sampleTgBubbleColors(bubble);
    expect(colors.bg.toLowerCase()).toContain("eeffde");
    expect(colors.color.replace(/\s/g, "").toLowerCase()).toMatch(/#000000|rgb\(0,0,0\)/);
  });
});
