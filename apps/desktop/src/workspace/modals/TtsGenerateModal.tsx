import { useEffect, useState } from "react";
import { Alert, Button, Modal, Select, Textarea } from "@hx/ui";
import { ApiError } from "../../api/errors";
import { generateTts, listTtsTemplates, type TtsLanguage, type TtsTemplateOption } from "../../api/ttsApi";
import { recordDesktopAudit } from "../../api/auditApi";

const LANGUAGE_OPTS = [
  { value: "zh", label: "中文" },
  { value: "en", label: "英文" }
];

type ProgressPhase =
  | "idle"
  | "clearing"
  | "synthesizing"
  | "downloading"
  | "converting"
  | "sending"
  | "sending_fallback"
  | "done";

const PHASE_LABELS: Record<ProgressPhase, string> = {
  idle: "",
  clearing: "正在清空输入框…",
  synthesizing: "正在合成语音…",
  downloading: "正在下载音频…",
  converting: "正在转换语音格式…",
  sending: "正在发送到 WhatsApp…",
  sending_fallback: "正在自动发送音频…",
  done: "完成"
};

function resolveTtsPreviewUrl(audioUrl: string): string {
  try {
    const apiBase = (typeof import.meta !== "undefined" ? import.meta.env?.VITE_API_BASE_URL : undefined) as
      | string
      | undefined;
    const base = (apiBase && apiBase.length > 0 ? apiBase : "http://127.0.0.1:4000/api").replace(/\/+$/, "");
    const target = new URL(audioUrl, base.startsWith("/") ? "http://localhost" : `${base}/`);
    const preview = target.pathname.match(/\/(?:api\/)?tts\/preview\/([^/]+)\/?$/);
    if (preview) {
      return base.startsWith("/")
        ? `/api/tts/preview/${preview[1]}`
        : `${base}/tts/preview/${preview[1]}`;
    }
    const backend = new URL(base.startsWith("/") ? "http://localhost/" : `${base}/`);
    const sameHost = target.hostname === backend.hostname
      || (target.hostname === "localhost" && backend.hostname === "127.0.0.1")
      || (target.hostname === "127.0.0.1" && backend.hostname === "localhost");
    if (sameHost && target.pathname.startsWith("/media/") && !target.port && backend.port) {
      target.port = backend.port;
      return target.toString();
    }
  } catch {
    /* ignore */
  }
  return audioUrl;
}

export interface TtsGenerateModalProps {
  open: boolean;
  accountEnvId: string;
  waMode: boolean;
  backendOnline: boolean;
  initialText?: string;
  presetTemplateId?: string;
  onClose: () => void;
}

export function TtsGenerateModal({
  open,
  accountEnvId,
  waMode,
  backendOnline,
  initialText = "",
  presetTemplateId,
  onClose
}: TtsGenerateModalProps) {
  const [templates, setTemplates] = useState<TtsTemplateOption[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const [language, setLanguage] = useState<TtsLanguage>("zh");
  const [text, setText] = useState(initialText);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<ProgressPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setText(initialText);
    setError(null);
    setNotice(null);
    setPreviewUrl(null);
    setProgress(0);
    setPhase("idle");
    setLoadingTemplates(true);
    void listTtsTemplates()
      .then((items) => {
        setTemplates(items);
        const preferred = presetTemplateId && items.some((t) => t.id === presetTemplateId)
          ? presetTemplateId
          : items[0]?.id;
        if (preferred) {
          const picked = items.find((t) => t.id === preferred)!;
          setTemplateId(picked.id);
          setLanguage(picked.language);
        } else {
          setTemplateId("");
        }
      })
      .catch((e) => {
        setTemplates([]);
        setError(e instanceof ApiError ? e.message : "加载模板失败");
      })
      .finally(() => setLoadingTemplates(false));
  }, [open, initialText, presetTemplateId]);

  useEffect(() => {
    if (!open || !generating) return;
    const unsub = window.hx?.tts?.onProgress?.((p) => {
      if (typeof p.percent === "number") setProgress(Math.max(0, Math.min(100, p.percent)));
      if (p.phase && p.phase in PHASE_LABELS) setPhase(p.phase as ProgressPhase);
    });
    return () => { unsub?.(); };
  }, [open, generating]);

  const selectedTemplate = templates.find((t) => t.id === templateId) ?? null;

  useEffect(() => {
    if (selectedTemplate) setLanguage(selectedTemplate.language);
  }, [selectedTemplate?.id]);

  const readFromWhatsApp = async () => {
    const bridge = window.hx?.wa;
    if (!bridge?.readComposeText) {
      setError("当前环境无法读取 WhatsApp 输入框");
      return;
    }
    setError(null);
    const res = await bridge.readComposeText();
    if (!res.ok || !res.text) {
      setError(res.reason ?? res.error ?? "WhatsApp 输入框为空或读取失败");
      return;
    }
    setText(res.text);
  };

  const handleGenerate = async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError("请输入要转换的文字");
      return;
    }
    if (!templateId) {
      setError("请选择语音模板");
      return;
    }
    if (!backendOnline) {
      setError("后端不可用，无法生成语音");
      return;
    }
    if (selectedTemplate && language !== selectedTemplate.language) {
      setError(`语言需与模板一致（${selectedTemplate.language === "zh" ? "中文" : "英文"}）`);
      return;
    }

    setGenerating(true);
    setError(null);
    setNotice(null);
    setPreviewUrl(null);
    setProgress(5);
    setPhase(waMode ? "clearing" : "synthesizing");
    try {
      // 生成前先清空 WA 输入框，避免「读了文字 → 发语音 → 输入框草稿又被当文本发出」
      if (waMode && window.hx?.wa?.clearComposeText) {
        await window.hx.wa.clearComposeText();
        setProgress(12);
      }

      setPhase("synthesizing");
      setProgress(20);
      const result = await generateTts({
        templateId,
        language,
        text: trimmed,
        chatId: accountEnvId,
        autoSend: true
      });

      if (!result.audioUrl) {
        setError("语音生成失败：未返回音频地址");
        return;
      }

      const preview = resolveTtsPreviewUrl(result.audioUrl);
      setPreviewUrl(preview);
      setProgress(50);
      await recordDesktopAudit({
        action_type: "TTS_GENERATE_SUCCESS",
        metadata: {
          account_env_id: accountEnvId,
          template_id: templateId,
          language,
          duration: result.duration,
          file_size: result.size,
          no_chat_text_logged: true
        }
      });

      if (!waMode) {
        setProgress(100);
        setPhase("done");
        setNotice("语音已生成（mock 模式不发送到 WhatsApp）。");
        return;
      }

      const ttsBridge = window.hx?.tts;
      if (!ttsBridge?.sendAudioToWhatsApp) {
        setNotice("语音已生成，但当前环境无法发送到 WhatsApp。");
        return;
      }

      setPhase("sending");
      setProgress(55);
      const sendRes = await ttsBridge.sendAudioToWhatsApp({
        audio_url: preview,
        account_env_id: accountEnvId,
        clear_compose: true
      });

      if (sendRes.sent) {
        setProgress(100);
        setPhase("done");
        setNotice("语音已生成并自动发送到 WhatsApp（音频消息，非文字）。");
        setText("");
        await recordDesktopAudit({
          action_type: "TTS_AUDIO_SENT",
          metadata: {
            account_env_id: accountEnvId,
            template_id: templateId,
            sent_to_platform: true,
            send_mode: sendRes.send_mode ?? "voice_note",
            no_chat_text_logged: true
          }
        });
        // 成功后自动关闭，让用户看到聊天里的语音
        window.setTimeout(() => onClose(), 900);
      } else if (sendRes.attached) {
        setProgress(95);
        setError(
          `语音已附加到 WhatsApp，但未能自动点击发送（${sendRes.reason ?? "等待发送按钮"}）。请在聊天窗口确认发送音频，勿发送输入框文字。`
        );
        await recordDesktopAudit({
          action_type: "TTS_SEND_FAILED",
          metadata: {
            account_env_id: accountEnvId,
            template_id: templateId,
            error_code: "attach_only",
            no_chat_text_logged: true
          }
        });
      } else {
        setError(
          sendRes.error === "audio_download_failed"
            ? "语音已生成，但下载音频失败（请确认后端地址含端口，如 http://127.0.0.1:4000）。"
            : (sendRes.error ?? sendRes.reason ?? "语音已生成，但发送到 WhatsApp 失败")
        );
        await recordDesktopAudit({
          action_type: "TTS_SEND_FAILED",
          metadata: {
            account_env_id: accountEnvId,
            template_id: templateId,
            error_code: sendRes.error ?? sendRes.reason ?? "send_failed",
            no_chat_text_logged: true
          }
        });
      }
    } catch (e) {
      const msg = e instanceof ApiError ? `${e.message}${e.reasonCode ? ` (${e.reasonCode})` : ""}` : "生成失败";
      setError(msg);
      await recordDesktopAudit({
        action_type: "TTS_GENERATE_FAILED",
        metadata: {
          account_env_id: accountEnvId,
          template_id: templateId,
          error_code: e instanceof ApiError ? (e.reasonCode ?? e.code) : "unknown",
          no_chat_text_logged: true
        }
      });
    } finally {
      setGenerating(false);
    }
  };

  const hasTemplates = templates.length > 0;
  const canSubmit = hasTemplates && backendOnline && !generating;

  return (
    <Modal
      open={open}
      title="文字转语音"
      onClose={onClose}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={generating}>取消</Button>
          <Button
            variant="primary"
            loading={generating}
            disabled={!canSubmit}
            onClick={() => void handleGenerate()}
          >
            {waMode ? "生成并发送" : "生成预览"}
          </Button>
        </>
      )}
    >
      <div className="hx-stack">
        {!backendOnline && <Alert tone="warning">后端离线，无法生成语音。</Alert>}
        {!waMode && open && <Alert tone="info">当前为 mock 模式，仅可生成预览，不会发送到 WhatsApp。</Alert>}
        {waMode && (
          <Alert tone="info">
            将生成语音并自动发送为 WhatsApp 语音消息。若从输入框读取文字，发送前会清空草稿，避免误发文字。
          </Alert>
        )}
        {!loadingTemplates && !hasTemplates && (
          <Alert tone="warning">暂无可用 TTS 模板。请联系管理员在后台配置并绑定您的账号。</Alert>
        )}

        <Select
          label="语音模板"
          options={templates.map((t) => ({
            value: t.id,
            label: `${t.template_name} · ${t.voice_name}${t.is_personal ? "（专属）" : ""} (${t.language === "zh" ? "中文" : "英文"})`
          }))}
          value={templateId}
          disabled={!hasTemplates || generating}
          onChange={(e) => setTemplateId(e.target.value)}
        />

        <Select
          label="语言"
          options={LANGUAGE_OPTS}
          value={language}
          disabled={!hasTemplates || generating || Boolean(selectedTemplate)}
          onChange={(e) => setLanguage(e.target.value as TtsLanguage)}
        />

        <Textarea
          label="待转换文本"
          value={text}
          rows={4}
          disabled={generating}
          onChange={(e) => setText(e.target.value)}
          placeholder="输入或从 WhatsApp 输入框读取文字…"
        />

        {waMode && (
          <Button variant="secondary" disabled={generating} onClick={() => void readFromWhatsApp()}>
            从 WhatsApp 输入框读取
          </Button>
        )}

        {(generating || phase === "done") && progress > 0 && (
          <div className="hx-tts-progress" aria-live="polite">
            <div className="hx-tts-progress__label">
              <span>{PHASE_LABELS[phase] || "处理中…"}</span>
              <span>{Math.round(progress)}%</span>
            </div>
            <div className="hx-tts-progress__track">
              <div className="hx-tts-progress__bar" style={{ width: `${Math.max(4, progress)}%` }} />
            </div>
          </div>
        )}

        {error && <Alert tone="danger">{error}</Alert>}
        {notice && <Alert tone="info">{notice}</Alert>}
        {previewUrl && !waMode && (
          <div className="hx-stack">
            <span className="hx-page-sub">生成预览</span>
            <audio controls src={previewUrl} className="hx-tts-audio" />
          </div>
        )}
      </div>
    </Modal>
  );
}
