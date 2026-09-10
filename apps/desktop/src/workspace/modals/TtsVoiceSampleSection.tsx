import { t } from "../../i18n/t";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Input, Select } from "@hx/ui";
import { ApiError } from "../../api/errors";
import { cloneTtsVoice, type TtsLanguage } from "../../api/ttsApi";
import { recordDesktopAudit } from "../../api/auditApi";
import {
  getVoiceCloneScript,
  VOICE_CLONE_MAX_SEGMENT_SEC,
  VOICE_CLONE_MIN_SEGMENT_SEC,
  type VoiceCloneScriptSegment
} from "../../tts/voiceCloneScripts";

const LANGUAGE_OPTS = [
  { value: "zh", label: "中文" },
  { value: "en", label: "英文" }
];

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

export interface TtsVoiceSampleSectionProps {
  accountEnvId: string;
  backendOnline: boolean;
  /** 克隆提交成功后回调（可刷新模板列表并切回合成页） */
  onCompleted?: (templateId: string) => void;
}

/** 文字转语音弹窗内嵌：分段录制并后台提交克隆任务。 */
export function TtsVoiceSampleSection({
  accountEnvId,
  backendOnline,
  onCompleted
}: TtsVoiceSampleSectionProps) {
  const [voiceName, setVoiceName] = useState(t("我的客服声音"));
  const [language, setLanguage] = useState<TtsLanguage>("zh");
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

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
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
    resetLiveRecording();
  }, [activeSegmentIndex, language]);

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
          setError(`本段录音至少 ${VOICE_CLONE_MIN_SEGMENT_SEC} 秒，请重新录制。`);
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
        setNotice(`「${segmentTitle}」已保存，可试听或继续下一段。`);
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
      setError(t("无法访问麦克风，请检查系统权限。"));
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
    if (!backendOnline) {
      setError(t("后端不可用，无法提交采样"));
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
      setError(`请完成全部 ${script.requiredSegmentIds.length} 段朗读录音`);
      return;
    }

    const ordered = script.segments
      .map((seg) => recordedMap.get(seg.id))
      .filter((r): r is RecordedSegment => Boolean(r));

    setSubmitting(true);
    setError(null);
    setNotice(t("正在后台提交声音克隆，您可切回「合成语音」继续操作…"));
    try {
      const files = ordered.map((item, index) => blobToFile(item.blob, item.segmentId, index));
      const result = await cloneTtsVoice({
        voiceName: voiceName.trim(),
        language,
        consentConfirmed: true,
        durationSec: totalDurationSec,
        samples: files
      });
      setNotice(
        `声音克隆已完成（${files.length} 段）。专属模板「${result.template_name}」已提交，待管理员审核启用并绑定账号后方可选用。`
      );
      await recordDesktopAudit({
        action_type: "TTS_VOICE_CLONE_CREATED",
        metadata: {
          account_env_id: accountEnvId,
          template_id: result.template_id,
          clone_id: result.clone_id,
          sample_count: files.length,
          total_duration_sec: totalDurationSec,
          no_chat_text_logged: true
        }
      });
      onCompleted?.(result.template_id);
    } catch (e) {
      const msg = e instanceof ApiError ? `${e.message}${e.reasonCode ? ` (${e.reasonCode})` : ""}` : t("声音克隆失败");
      setError(msg);
      setNotice(null);
      await recordDesktopAudit({
        action_type: "TTS_VOICE_CLONE_FAILED",
        metadata: {
          account_env_id: accountEnvId,
          error_code: e instanceof ApiError ? (e.reasonCode ?? e.code) : "unknown",
          no_chat_text_logged: true
        }
      });
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit =
    backendOnline && !recording && !submitting && requiredDone && consent && Boolean(voiceName.trim());

  return (
    <div className="hx-stack">
      <Alert tone="info">
        {t("在文字转语音弹窗内完成分段录制；提交后进入待审核，管理员启用并绑定您的账号后方可选用。")}
      </Alert>
      {!backendOnline && <Alert tone="warning">{t("后端离线，无法提交采样。")}</Alert>}

      <Input
        label={t("声音名称")}
        value={voiceName}
        disabled={submitting || recording}
        onChange={(e) => setVoiceName(e.target.value)}
        placeholder={t("例如：我的客服声音")}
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
          {recorded.length}/{script.requiredSegmentIds.length} 段已完成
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
            <Button variant="danger" onClick={() => void stopRecording()}>{t("停止本段")}</Button>
          )}
          {activeSegment && recordedMap.has(activeSegment.id) && !recording && (
            <Button variant="ghost" disabled={submitting} onClick={() => removeSegment(activeSegment.id)}>
              {t("删除本段")}
            </Button>
          )}
        </div>
        {recording && (
          <span className="hx-page-sub">
            请朗读上方文稿，本段建议 {VOICE_CLONE_MIN_SEGMENT_SEC}–{VOICE_CLONE_MAX_SEGMENT_SEC} 秒
          </span>
        )}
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

      <Button variant="primary" loading={submitting} disabled={!canSubmit} onClick={() => void handleSubmit()}>
        后台提交 {script.requiredSegmentIds.length} 段样本
      </Button>

      {error && <Alert tone="danger">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
    </div>
  );
}
