import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sampleTgBubbleColors } from "../tg-adapter";
import {
  buildTgApplyTranslationResultsInjection,
  buildTgCollectTranslationTargetsInjection
} from "../tg-translation-dom";

const src = readFileSync(join(__dirname, "../tg-translation-dom.ts"), "utf8");

function run<T>(code: string): T {
  return eval(code) as T;
}

function primeTgStore(rows: Array<{ trace_id: string; key: string; mid: string; message_id: string }>): void {
  (window as unknown as {
    __hxTgTrans?: {
      byTrace: Record<string, { key: string; mid: string; message_id: string; text: string }>;
      byKey: Record<string, unknown>;
      expandedOriginalKeys: Record<string, true>;
      timer: ReturnType<typeof setInterval> | null;
    };
  }).__hxTgTrans = {
    byTrace: Object.fromEntries(rows.map((row) => [row.trace_id, { key: row.key, mid: row.mid, message_id: row.message_id, text: "" }])),
    byKey: {},
    expandedOriginalKeys: {},
    timer: null
  };
}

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

  it("injects Telegram original-collapse helpers into apply flow", () => {
    expect(src).toContain("tgOriginalExceedsCollapseLineLimit");
    expect(src).toContain("shouldCollapseTgOriginal");
    expect(src).toContain("applyTgOriginalCollapse");
    expect(src).toContain("展开原文");
    expect(src).toContain("收起原文");
    expect(src).not.toContain("折叠原因");
    const apply = buildTgApplyTranslationResultsInjection([{ trace_id: "trace_tg_101", ok: true, translated_text: "Translated text stays fully visible." }]);
    expect(apply).toContain("applyTgOriginalCollapse");
    expect(apply).toContain("tgOriginalExceedsCollapseLineLimit");
    expect(apply).toContain("countTgHardOriginalLines");
    expect(apply).toContain("readTgTextForCollapseLines");
    expect(apply).toContain("展开原文");
    expect(apply).toContain("收起原文");
    expect(apply).toContain("ensureTgOriginalToggleButton");
    expect(apply).toContain("scheduleTranslationPanelRefresh");
    expect(apply).toContain("applyTgOriginalLineClampStyles");
    expect(apply).toContain("webkitLineClamp");
  });

  it("does not collapse same-language or short Telegram originals", () => {
    document.body.innerHTML = `
      <div id="column-center">
        <div class="chat active" data-peer-id="peer_2">
          <div class="bubbles">
            <div class="bubbles-inner">
              <div class="bubble" data-mid="201">
                <div class="bubble-content"><div class="message"><div class="text-content">第一句。\n第二句。\n第三句。</div></div></div>
              </div>
              <div class="bubble" data-mid="202">
                <div class="bubble-content"><div class="message"><div class="text-content">Short message only.</div></div></div>
              </div>
              <div class="bubble" data-mid="203">
                <div class="bubble-content"><div class="message"><div class="text-content">Is this okay? 12. Kill him.</div></div></div>
              </div>
            </div>
          </div>
        </div>
      </div>`;
    primeTgStore([
      { trace_id: "trace_tg_201", key: "peer_2|201", mid: "201", message_id: "tg_201" },
      { trace_id: "trace_tg_202", key: "peer_2|202", mid: "202", message_id: "tg_202" },
      { trace_id: "trace_tg_203", key: "peer_2|203", mid: "203", message_id: "tg_203" }
    ]);

    run(buildTgApplyTranslationResultsInjection([
      {
        trace_id: "trace_tg_201",
        ok: true,
        translated_text: "已是目标语言，未调用翻译",
        skipped_same_language: true
      },
      {
        trace_id: "trace_tg_202",
        ok: true,
        translated_text: "短消息译文"
      },
      {
        trace_id: "trace_tg_203",
        ok: true,
        translated_text: "这样可以吗？ 12.杀了他。"
      }
    ]));

    expect(document.querySelector('.bubble[data-mid="201"] [data-hx-tg-original-expand-button]')).toBeNull();
    expect(document.querySelector('.bubble[data-mid="202"] [data-hx-tg-original-expand-button]')).toBeNull();
    // 单行多句（含 12.）按行数不折叠
    expect(document.querySelector('.bubble[data-mid="203"] [data-hx-tg-original-expand-button]')).toBeNull();
  });

  it("collapses Telegram originals that exceed two hard lines", () => {
    document.body.innerHTML = `
      <div id="column-center">
        <div class="chat active" data-peer-id="peer_3">
          <div class="bubbles">
            <div class="bubbles-inner">
              <div class="bubble" data-mid="301">
                <div class="bubble-content"><div class="message"><div class="text-content">Line one
Line two
Line three</div></div></div>
              </div>
            </div>
          </div>
        </div>
      </div>`;
    primeTgStore([{ trace_id: "trace_tg_301", key: "peer_3|301", mid: "301", message_id: "tg_301" }]);
    const applied = run<{ applied: number; error?: string }>(buildTgApplyTranslationResultsInjection([
      { trace_id: "trace_tg_301", ok: true, translated_text: "三行译文完整展示" }
    ]));
    expect(applied.error).toBeUndefined();
    expect(applied.applied).toBe(1);
    const expandBtn = document.querySelector('.bubble[data-mid="301"] [data-hx-tg-original-expand-button]') as HTMLButtonElement | null;
    expect(expandBtn?.textContent).toBe("展开原文");
    expect(document.querySelector('.bubble[data-mid="301"] [data-hx-tg-translation-text]')?.textContent).toBe("三行译文完整展示");
  });
});
