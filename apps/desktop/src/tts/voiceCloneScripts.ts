import { t } from "../i18n/t";
import type { TtsLanguage } from "../api/ttsApi";

/**
 * ElevenLabs Instant Voice Cloning 采样朗读稿。
 * 设计目标：多段、覆盖元音/辅音/数字/问句，每段约 15–35 秒自然语速。
 * @see https://elevenlabs.io/docs/product-guides/voices/voice-cloning/instant-voice-cloning
 */
export interface VoiceCloneScriptSegment {
  id: string;
  title: string;
  text: string;
  hint: string;
}

export interface VoiceCloneScript {
  language: TtsLanguage;
  title: string;
  intro: string;
  /** 必须全部录完才可提交 */
  requiredSegmentIds: string[];
  segments: VoiceCloneScriptSegment[];
}

export const VOICE_CLONE_MIN_SEGMENT_SEC = 10;
export const VOICE_CLONE_MAX_SEGMENT_SEC = 90;

const ZH_SCRIPT: VoiceCloneScript = {
  language: "zh",
  title: t("中文声纹采集朗读稿"),
  intro: t("请在安静环境、距离麦克风约 15–20 厘米，用自然语速朗读以下三段。每段录完可试听，不满意可重录。"),
  requiredSegmentIds: ["zh-1", "zh-2", "zh-3"],
  segments: [
    {
      id: "zh-1",
      title: t("第一段 · 基础发音"),
      hint: t("平稳叙述，注意「啊、呢、吗、吧」等语气词自然带过。"),
      text:
        t("你好，欢迎使用 HX 翻译客服工作台。今天天气晴朗，微风和煦，温度大约是二十三摄氏度。")
        + t("人们常说要劳逸结合，保持平和的心态，才能更好地服务每一位客户。")
    },
    {
      id: "zh-2",
      title: t("第二段 · 问答语调"),
      hint: t("前半句略上扬，后半句略下降，像真实客服对话。"),
      text:
        t("请问您需要什么帮助？我们的客服团队会在工作时间内尽快回复。")
        + t("您可以通过电话、邮件或在线聊天联系我们，请问还有其他问题吗？")
    },
    {
      id: "zh-3",
      title: t("第三段 · 数字与结束语"),
      hint: t("数字逐字清晰，结束语温和有礼。"),
      text:
        t("您的订单编号是二零二六零七零九，金额为一千二百五十元。")
        + t("感谢您的耐心等待，祝您有美好的一天，再见。")
    }
  ]
};

const EN_SCRIPT: VoiceCloneScript = {
  language: "en",
  title: "English voice sample script",
  intro: "Record in a quiet room, about 6–8 inches from the mic. Read each segment at a natural pace. Re-record any segment if needed.",
  requiredSegmentIds: ["en-1", "en-2", "en-3"],
  segments: [
    {
      id: "en-1",
      title: "Segment 1 · Core sounds",
      hint: "Steady pace; let vowels ring clearly without shouting.",
      text:
        "Hello, welcome to the HX translator customer service platform. "
        + "The weather is clear today with a gentle breeze, around seventy-three degrees Fahrenheit. "
        + "Balance and patience help us serve every customer better."
    },
    {
      id: "en-2",
      title: "Segment 2 · Questions",
      hint: "Raise your tone slightly on questions, then settle on statements.",
      text:
        "How can I help you today? Our support team will respond as soon as possible during business hours. "
        + "You can reach us by phone, email, or live chat. Is there anything else I can assist you with?"
    },
    {
      id: "en-3",
      title: "Segment 3 · Numbers & closing",
      hint: "Speak digits clearly; end with a warm, professional closing.",
      text:
        "Your order number is two zero two six zero seven zero nine, and the total is one thousand two hundred fifty dollars. "
        + "Thank you for your patience, and have a wonderful day. Goodbye."
    }
  ]
};

export const VOICE_CLONE_SCRIPTS: Record<TtsLanguage, VoiceCloneScript> = {
  zh: ZH_SCRIPT,
  en: EN_SCRIPT
};

export function getVoiceCloneScript(language: TtsLanguage): VoiceCloneScript {
  return VOICE_CLONE_SCRIPTS[language];
}
