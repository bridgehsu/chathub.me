/*
 * M3.7.2 单元测试 fixture：构造一个近似 WhatsApp 的 DOM，覆盖各 surface + 跳过区。
 * 敏感样本仅用于测试，断言脱敏后原文不再出现。
 */

export const SAMPLE = {
  PHONE: "+8613812345678",
  PHONE2: "+8613998887777",
  EMAIL: "john@example.com",
  CRYPTO: "0xabcdef0123456789abcdef0123456789abcdef01",
  MNEMONIC: "abandon ability able about above absent absorb abstract absurd abuse access accident",
  PLAIN: "hello there how are you"
};

export interface FixtureOpts {
  headerTitle?: string; // header 标题文本（默认普通名字；可传手机号测试 header 脱敏）
  withContactProfile?: boolean;
  withGroupProfile?: boolean;
  withGroupMembers?: boolean;
  withSearchResults?: boolean;
  withProcessedBubble?: boolean; // 已被气泡翻译处理的气泡（应被跳过）
}

export function buildWhatsAppFixture(opts: FixtureOpts = {}): void {
  const headerTitle = opts.headerTitle ?? "Alice";
  const contactProfile = opts.withContactProfile
    ? `<div data-testid="drawer-right"><div data-testid="contact-info-drawer">
         <span>${SAMPLE.PHONE}</span><span>About ${SAMPLE.EMAIL}</span></div></div>`
    : "";
  const groupProfile = opts.withGroupProfile
    ? `<div data-testid="drawer-right"><div data-testid="group-info-wrap"><div data-testid="group-info-desc"><span>group desc ${SAMPLE.EMAIL}</span></div></div></div>`
    : "";
  const groupMembers = opts.withGroupMembers
    ? `<div data-testid="group-participant-row"><span>${SAMPLE.PHONE}</span></div>
       <div data-testid="group-participant-row"><span>${SAMPLE.PLAIN}</span></div>`
    : "";
  const searchResults = opts.withSearchResults
    ? `<div data-testid="search-results"><div><span>found ${SAMPLE.PHONE}</span></div></div>`
    : "";
  const processedBubble = opts.withProcessedBubble
    ? `<div data-testid="msg-container" role="row" data-hx-processed="m3.5">
         <span data-hx-orig>+86 ***2345</span><span data-hx-divider>────</span><span data-hx-translated>译文</span>
       </div>`
    : "";

  document.body.innerHTML = `
    <div id="main">
      <header>
        <div><span data-testid="conversation-info-header-chat-title" title="${headerTitle}">${headerTitle}</span></div>
      </header>
      <div data-testid="conversation-panel-messages">
        <div data-testid="msg-container" role="row">
          <div><span class="selectable-text copyable-text"><span>Call me at ${SAMPLE.PHONE} or email ${SAMPLE.EMAIL}</span></span></div>
        </div>
        <div data-testid="msg-container" role="row">
          <div><span class="selectable-text">
            <a href="tel:${SAMPLE.PHONE}" title="${SAMPLE.PHONE}" aria-label="Call ${SAMPLE.PHONE}">${SAMPLE.PHONE}</a>
            <a href="mailto:${SAMPLE.EMAIL}" title="${SAMPLE.EMAIL}">${SAMPLE.EMAIL}</a>
          </span></div>
        </div>
        <div data-testid="msg-container" role="row">
          <div><span class="selectable-text"><span>my wallet ${SAMPLE.CRYPTO} keep safe</span></span></div>
        </div>
        <div data-testid="msg-container" role="row">
          <div><span class="selectable-text"><span>seed ${SAMPLE.MNEMONIC}</span></span></div>
        </div>
        <div data-testid="msg-container" role="row">
          <div><span class="selectable-text"><span>${SAMPLE.PLAIN}</span></span></div>
        </div>
        ${processedBubble}
      </div>
      <footer>
        <div contenteditable="true" data-testid="conversation-compose-box-input">draft ${SAMPLE.PHONE}</div>
        <button data-testid="send"><span data-icon="send"></span>${SAMPLE.PHONE}</button>
      </footer>
    </div>
    <div id="pane-side">
      <div role="listitem">
        <div data-testid="cell-frame-container">
          <div data-testid="cell-frame-title"><span dir="auto" title="${SAMPLE.PHONE2}">${SAMPLE.PHONE2}</span></div>
          <div data-testid="last-msg-status"><span dir="ltr" title="preview ${SAMPLE.EMAIL}">preview ${SAMPLE.EMAIL}</span></div>
        </div>
      </div>
    </div>
    <div data-hx-ui="1"><span>hx widget ${SAMPLE.PHONE}</span></div>
    <div id="skip-zone">
      <script type="text/plain">script ${SAMPLE.PHONE}</script>
      <style>.x{content:"${SAMPLE.PHONE}"}</style>
      <svg><text>${SAMPLE.PHONE}</text></svg>
      <canvas>${SAMPLE.PHONE}</canvas>
      <div aria-hidden="true"><span>${SAMPLE.PHONE}</span></div>
    </div>
    ${contactProfile}
    ${groupProfile}
    <div>${groupMembers}</div>
    ${searchResults}
  `;
}

export function resetVRStore(): void {
  const w = window as unknown as { __hxVR?: unknown };
  delete w.__hxVR;
}
