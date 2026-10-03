import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Input, Modal, Select } from "@hx/ui";
import { ApiError } from "../../api/errors";
import {
  cloneTtsVoiceAdmin,
  type TtsApiKey,
  type TtsLanguage
} from "../../api/ttsAdminApi";
import {
  getVoiceCloneScript,
  VOICE_CLONE_MAX_SEGMENT_SEC,
  VOICE_CLONE_MIN_SEGMENT_SEC,
  type VoiceCloneScriptSegment
} from "../../tts/voiceCloneScripts";
import { t, useLocale } from "../../i18n";

interface RecordedSegment {
  segmentId: string;
  blob: Blob;
  previewUrl: string;
  durationSec: number;
  mimeType: string;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function blobToFile(blob: Blob, segmentId: string, index: number): File {
  const ext = blob.type.includes("webm") ? "webm" : "wav";
  return new File([blob], `voice-sample-${index + 1}-${segmentId}.${ext}`, {
    type: blob.type || "audio/webm"
  });
}

export interface TtsVoiceRecordModalProps {
  open: boolean;
  apiKeys: TtsApiKey[];
  onClose: () => void;
  onCompleted: () => void;
}

export function TtsVoiceRecordModal({
  open,
  apiKeys,
  onClose,
  onCompleted
}: TtsVoiceRecordModalProps) {
  const locale = useLocale();
  const enabledKeys = useMemo(() => apiKeys.filter((k) => k.enabled), [apiKeys]);

  const LANGUAGE_OPTS = useMemo(
    () => [
      { value: "zh", label: t("中文") },
      { value: "en", label: t("英文") },
    ],
    [locale]
  );

  const [voiceName, setVoiceName] = useState(() => t("客服专属声音"));
  const [language, setLanguage] = useState<TtsLanguage>("zh");
  const [apiKeyId, setApiKeyId] = useState("");
  const [consent, setConsent] = useState(false);
  const [activeSegmentIndex, setActiveSegmentIndex] = useState(0);
  const [recorded, setRecorded] = useState<RecordedSegment[]>([]);
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeSegmentIdRef = useRef<string>("");
  const elapsedSecRef = useRef(0);

  const script = useMemo(() => getVoiceCloneScript(language), [language]);
  const activeSegment: VoiceCloneScriptSegment | undefined = script.segments[activeSegmentIndex];
  const recordedMap = useMemo(() => new Map(recorded.map((r) => [r.segmentId, r])), [recorded]);
  const requiredDone = script.requiredSegmentIds.every((id) => recordedMap.has(id));
  const totalDurationSec = recorded.reduce((sum, r) => sum + r.durationSec, 0);

  useEffect(() => {
    if (!open) return;
    setVoiceName(t("客服专属声音"));
    setLanguage("zh");
    setApiKeyId(enabledKeys[0]?.id ?? "");
    setConsent(false);
    setActiveSegmentIndex(0);
    setRecorded((prev) => {
      for (const item of prev) URL.revokeObjectURL(item.previewUrl);
      return [];
    });
    setRecording(false);
    setElapsedSec(0);
    setSubmitting(false);
    setError(null);
    setNotice(null);
  }, [open, enabledKeys]);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const clearTimers = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const revokeRecorded = (items: RecordedSegment[]) => {
    for (const item of items) URL.revokeObjectURL(item.previewUrl);
  };

  const resetLiveRecording = () => {
    clearTimers();
    mediaRecorderRef.current = null;
    chunksRef.current = [];
    setRecording(false);
    setElapsedSec(0);
    elapsedSecRef.current = 0;
    stopTracks();
  };

  useEffect(() => () => {
    resetLiveRecording();
    revokeRecorded(recorded);
  }, []);

  useEffect(() => {
    if (!open) resetLiveRecording();
  }, [activeSegmentIndex, language, open]);

  const startRecording = async () => {
    if (!activeSegment) return;
    setError(null);
    setNotice(null);
    resetLiveRecording();
    activeSegmentIdRef.current = activeSegment.id;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      streamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const segmentId = activeSegmentIdRef.current;
        const type = recorder.mimeType || "audio/webm";
        const nextBlob = new Blob(chunksRef.current, { type });
        const duration = elapsedSecRef.current;
        stopTracks();

        if (duration < VOICE_CLONE_MIN_SEGMENT_SEC) {
          setError(
            t("本段录音至少 {sec} 秒，请重新录制。", { sec: VOICE_CLONE_MIN_SEGMENT_SEC })
          );
          return;
        }

        const previewUrl = URL.createObjectURL(nextBlob);
        const segmentTitle = script.segments.find((s) => s.id === segmentId)?.title ?? t("本段");
        setRecorded((prev) => {
          revokeRecorded(prev.filter((r) => r.segmentId === segmentId));
          const without = prev.filter((r) => r.segmentId !== segmentId);
          const next = [
            ...without,
            { segmentId, blob: nextBlob, previewUrl, durationSec: duration, mimeType: type }
          ];
          const currentIdx = script.segments.findIndex((s) => s.id === segmentId);
          const nextIdx = script.segments.findIndex(
            (s, idx) => idx > currentIdx && !next.some((r) => r.segmentId === s.id)
          );
          if (nextIdx >= 0) queueMicrotask(() => setActiveSegmentIndex(nextIdx));
          return next;
        });
        setNotice(t("「{title}」已保存，可试听或继续下一段。", { title: segmentTitle }));
      };
      recorder.start(250);
      setRecording(true);
      setElapsedSec(0);
      elapsedSecRef.current = 0;
      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => {
          const next = prev + 1;
          elapsedSecRef.current = next;
          if (next >= VOICE_CLONE_MAX_SEGMENT_SEC) void stopRecording();
          return next;
        });
      }, 1000);
    } catch {
      setError(t("无法访问麦克风，请检查浏览器权限。"));
      stopTracks();
    }
  };

  const stopRecording = async () => {
    clearTimers();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    setRecording(false);
  };

  const removeSegment = (segmentId: string) => {
    setRecorded((prev) => {
      const target = prev.find((r) => r.segmentId === segmentId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((r) => r.segmentId !== segmentId);
    });
    setNotice(null);
    setError(null);
  };

  const handleLanguageChange = (next: TtsLanguage) => {
    if (next === language) return;
    if (recorded.length > 0 && !window.confirm(t("切换语言将清空已录制的样本，是否继续？"))) return;
    setLanguage(next);
    setRecorded((prev) => {
      revokeRecorded(prev);
      return [];
    });
    setActiveSegmentIndex(0);
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async () => {
    if (!apiKeyId) {
      setError(t("请选择 API Key"));
      return;
    }
    if (!voiceName.trim()) {
      setError(t("请填写声音名称"));
      return;
    }
    if (!consent) {
      setError(t("请确认您已获得本人授权进行声音克隆"));
      return;
    }
    if (!requiredDone) {
      setError(t("请完成全部 {count} 段朗读录音", { count: script.requiredSegmentIds.length }));
      return;
    }

    const ordered = script.segments
      .map((seg) => recordedMap.get(seg.id))
      .filter((r): r is RecordedSegment => Boolean(r));

    setSubmitting(true);
    setError(null);
    setNotice(t("正在提交声音克隆…"));
    try {
      const files = ordered.map((item, index) => blobToFile(item.blob, item.segmentId, index));
      const result = await cloneTtsVoiceAdmin({
        voiceName: voiceName.trim(),
        language,
        apiKeyId,
        consentConfirmed: true,
        durationSec: totalDurationSec,
        samples: files
      });
      setNotice(
        t("录制专属模板「{name}」已提交，待管理员审核启用后方可绑定客服。", {
          name: result.template_name,
        })
      );
      onCompleted();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("声音克隆失败"));
      setNotice(null);
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit =
    !recording && !submitting && requiredDone && consent && Boolean(voiceName.trim()) && Boolean(apiKeyId);

  return (
    <Modal
      open={open}
      title={t("录制人声模板")}
      onClose={() => !submitting && onClose()}
      footer={
        <>
          <Button variant="ghost" disabled={submitting} onClick={onClose}>
            {t("取消")}
          </Button>
          <Button variant="primary" loading={submitting} disabled={!canSubmit} onClick={() => void handleSubmit()}>
            {t("提交 {count} 段样本", { count: script.requiredSegmentIds.length })}
          </Button>
        </>
      }
    >
      <div className="hx-stack">
        <Alert tone="info">
          {t("分段录制与桌面端一致；提交后进入待审核状态，管理员启用模板后方可绑定客服账号。")}
        </Alert>

        <Input
          label={t("声音名称")}
          value={voiceName}
          disabled={submitting || recording}
          onChange={(e) => setVoiceName(e.target.value)}
        />

        <Select
          label="API Key"
          options={enabledKeys.map((k) => ({ value: k.id, label: `${k.name} (${k.masked_api_key})` }))}
          value={apiKeyId}
          disabled={submitting || recording || enabledKeys.length === 0}
          onChange={(e) => setApiKeyId(e.target.value)}
        />

        <Select
          label={t("主要语言")}
          options={LANGUAGE_OPTS}
          value={language}
          disabled={submitting || recording}
          onChange={(e) => handleLanguageChange(e.target.value as TtsLanguage)}
        />

        <div className="hx-tts-script-header">
          <span className="hx-tts-script-header__title">{script.title}</span>
          <Badge tone={requiredDone ? "success" : "warning"}>
            {t("{done}/{total} 段已完成", {
              done: recorded.length,
              total: script.requiredSegmentIds.length,
            })}
          </Badge>
        </div>

        <div className="hx-tts-segment-tabs">
          {script.segments.map((seg, index) => {
            const done = recordedMap.has(seg.id);
            const active = index === activeSegmentIndex;
            return (
              <button
                key={seg.id}
                type="button"
                className={`hx-tts-segment-tab${active ? " hx-tts-segment-tab--active" : ""}${done ? " hx-tts-segment-tab--done" : ""}`}
                disabled={submitting || recording}
                onClick={() => setActiveSegmentIndex(index)}
              >
                {index + 1}. {seg.title.split("·")[0]?.trim() ?? seg.title}
              </button>
            );
          })}
        </div>

        {activeSegment && (
          <div className="hx-tts-script-panel">
            <div className="hx-tts-script-panel__head">
              <strong>{activeSegment.title}</strong>
              <span className="hx-page-sub">{activeSegment.hint}</span>
            </div>
            <p className="hx-tts-script-panel__text">{activeSegment.text}</p>
          </div>
        )}

        <div className="hx-tts-recorder">
          <div className="hx-tts-recorder__timer">{formatDuration(elapsedSec)}</div>
          <div className="hx-row" style={{ gap: "var(--hx-space-2)", flexWrap: "wrap" }}>
            {!recording ? (
              <Button variant="secondary" disabled={submitting} onClick={() => void startRecording()}>
                {recordedMap.has(activeSegment?.id ?? "") ? t("重新录制本段") : t("开始录制本段")}
              </Button>
            ) : (
              <Button variant="danger" onClick={() => void stopRecording()}>
                {t("停止本段")}
              </Button>
            )}
            {activeSegment && recordedMap.has(activeSegment.id) && !recording && (
              <Button variant="ghost" disabled={submitting} onClick={() => removeSegment(activeSegment.id)}>
                {t("删除本段")}
              </Button>
            )}
          </div>
        </div>

        {activeSegment && recordedMap.get(activeSegment.id) && (
          <audio controls src={recordedMap.get(activeSegment.id)!.previewUrl} className="hx-tts-audio" />
        )}

        <label className="hx-tts-consent">
          <input
            type="checkbox"
            checked={consent}
            disabled={submitting || recording}
            onChange={(e) => setConsent(e.target.checked)}
          />
          <span>{t("我确认这是本人声音，或已获得被采样者的明确授权。")}</span>
        </label>

        {error && <Alert tone="danger">{error}</Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}
      </div>
    </Modal>
  );
}
