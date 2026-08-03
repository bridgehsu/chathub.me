import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "../api/apiClient.js";
import { getSpeechTask } from "../api/speechTaskApi.js";

export type SpeechStreamConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "closed";

export interface TranscriptSegmentEvent {
  segmentIndex: number;
  startMs: number;
  endMs: number;
  text: string;
  isFinal?: boolean;
  sequence: number;
  taskId: string;
}

export interface TranslationSegmentEvent {
  segmentIndex: number;
  sourceText: string;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  isFinal?: boolean;
  sequence: number;
  taskId: string;
}

export interface SpeechProgressEvent {
  progress: number;
  completedSegments?: number;
  totalSegments?: number;
  sequence: number;
  taskId: string;
}

export interface SpeechCompletedEvent {
  status: string;
  recognizedText: string;
  translatedText: string;
  sequence: number;
  taskId: string;
}

export interface SpeechFailedEvent {
  status: string;
  errorCode?: string;
  message?: string;
  sequence: number;
  taskId: string;
}

export interface UseSpeechTaskStreamOptions {
  taskId: string;
  enabled: boolean;
  onTranscriptSegment: (event: TranscriptSegmentEvent) => void;
  onTranslationSegment: (event: TranslationSegmentEvent) => void;
  onProgress: (event: SpeechProgressEvent) => void;
  onCompleted: (event: SpeechCompletedEvent) => void;
  onFailed: (event: SpeechFailedEvent) => void;
}

function parseSseChunk(buffer: string): { events: Array<{ event: string; data: string; id?: string }>; rest: string } {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() || "";
  const events: Array<{ event: string; data: string; id?: string }> = [];
  for (const block of parts) {
    if (!block.trim()) continue;
    let event = "message";
    let data = "";
    let id: string | undefined;
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
      else if (line.startsWith("id:")) id = line.slice(3).trim();
    }
    events.push({ event, data, id });
  }
  return { events, rest };
}

/** fetch + ReadableStream 读取 SSE（可带 Authorization）。 */
export async function openSpeechTaskStream(opts: {
  taskId: string;
  lastSequence?: number;
  signal?: AbortSignal;
  onEvent: (event: string, payload: Record<string, unknown>) => void;
}): Promise<void> {
  const token = apiClient.tokens.getAccess();
  const headers: Record<string, string> = {
    Accept: "text/event-stream"
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.lastSequence && opts.lastSequence > 0) headers["Last-Event-ID"] = String(opts.lastSequence);

  const res = await fetch(`${apiClient.baseUrl}/speech/tasks/${opts.taskId}/events`, {
    method: "GET",
    headers,
    signal: opts.signal
  });
  if (!res.ok || !res.body) throw new Error(`speech_sse_http_${res.status}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const parsed = parseSseChunk(buf);
    buf = parsed.rest;
    for (const ev of parsed.events) {
      if (ev.event === "heartbeat") continue;
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(ev.data || "{}") as Record<string, unknown>;
      } catch {
        continue;
      }
      opts.onEvent(ev.event, payload);
    }
  }
}

export function useSpeechTaskStream(options: UseSpeechTaskStreamOptions) {
  const [connectionStatus, setConnectionStatus] = useState<SpeechStreamConnectionStatus>("idle");
  const lastSeqRef = useRef(0);
  const seenRef = useRef<Record<number, true>>({});
  const abortRef = useRef<AbortController | null>(null);
  const reconnectAttempt = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const handlePayload = useCallback((event: string, payload: Record<string, unknown>) => {
    const sequence = Number(payload.sequence || 0);
    if (sequence > 0) {
      if (seenRef.current[sequence]) return;
      seenRef.current[sequence] = true;
      lastSeqRef.current = Math.max(lastSeqRef.current, sequence);
    }
    const o = optionsRef.current;
    const taskId = String(payload.taskId || o.taskId);
    if (event === "transcript.segment") {
      o.onTranscriptSegment({
        taskId,
        sequence,
        segmentIndex: Number(payload.segmentIndex || 0),
        startMs: Number(payload.startMs || 0),
        endMs: Number(payload.endMs || 0),
        text: String(payload.text || ""),
        isFinal: Boolean(payload.isFinal)
      });
    } else if (event === "translation.segment") {
      o.onTranslationSegment({
        taskId,
        sequence,
        segmentIndex: Number(payload.segmentIndex || 0),
        sourceText: String(payload.sourceText || ""),
        translatedText: String(payload.translatedText || ""),
        sourceLanguage: String(payload.sourceLanguage || ""),
        targetLanguage: String(payload.targetLanguage || ""),
        isFinal: Boolean(payload.isFinal)
      });
    } else if (event === "task.progress") {
      o.onProgress({
        taskId,
        sequence,
        progress: Number(payload.progress || 0),
        completedSegments: payload.completedSegments != null ? Number(payload.completedSegments) : undefined,
        totalSegments: payload.totalSegments != null ? Number(payload.totalSegments) : undefined
      });
    } else if (event === "task.completed") {
      o.onCompleted({
        taskId,
        sequence,
        status: String(payload.status || "completed"),
        recognizedText: String(payload.recognizedText || ""),
        translatedText: String(payload.translatedText || "")
      });
    } else if (event === "task.failed" || event === "task.cancelled") {
      o.onFailed({
        taskId,
        sequence,
        status: String(payload.status || event),
        errorCode: payload.errorCode != null ? String(payload.errorCode) : undefined,
        message: payload.message != null ? String(payload.message) : undefined
      });
    }
  }, []);

  const close = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setConnectionStatus("closed");
  }, []);

  const connect = useCallback(async () => {
    if (!options.taskId || !options.enabled) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setConnectionStatus(reconnectAttempt.current > 0 ? "reconnecting" : "connecting");
    try {
      setConnectionStatus("connected");
      await openSpeechTaskStream({
        taskId: options.taskId,
        lastSequence: lastSeqRef.current,
        signal: ac.signal,
        onEvent: handlePayload
      });
      setConnectionStatus("closed");
    } catch (err) {
      if (ac.signal.aborted) return;
      setConnectionStatus("reconnecting");
      try {
        const snap = await getSpeechTask(options.taskId);
        if (snap.recognizedText || snap.translatedText) {
          optionsRef.current.onCompleted({
            taskId: options.taskId,
            sequence: lastSeqRef.current + 1,
            status: snap.status,
            recognizedText: snap.recognizedText,
            translatedText: snap.translatedText
          });
        }
        if (["completed", "partially_completed", "failed", "cancelled"].includes(snap.status)) {
          setConnectionStatus("closed");
          return;
        }
      } catch {
        /* ignore */
      }
      reconnectAttempt.current += 1;
      const delay = Math.min(15_000, 1000 * 2 ** Math.min(4, reconnectAttempt.current));
      await new Promise((r) => setTimeout(r, delay));
      if (!ac.signal.aborted) void connect();
    }
  }, [handlePayload, options.enabled, options.taskId]);

  const reconnect = useCallback(() => {
    reconnectAttempt.current = 0;
    void connect();
  }, [connect]);

  useEffect(() => {
    if (!options.enabled || !options.taskId) return;
    reconnectAttempt.current = 0;
    seenRef.current = {};
    lastSeqRef.current = 0;
    void connect();
    const onVis = () => {
      if (!document.hidden && connectionStatus === "closed") reconnect();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.taskId, options.enabled]);

  return { connectionStatus, reconnect, close };
}
