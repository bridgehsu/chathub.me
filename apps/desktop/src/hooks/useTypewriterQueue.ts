import { useCallback, useEffect, useRef, useState } from "react";

export interface TypewriterQueueOptions {
  initialText?: string;
  minIntervalMs?: number;
  maxIntervalMs?: number;
  maxQueueLength?: number;
}

const TYPEWRITER_CONFIG = {
  chineseIntervalMs: 35,
  latinIntervalMs: 18,
  punctuationPauseMs: 100,
  maxPendingCharacters: 300,
  flushAt: 1000
};

function charInterval(ch: string): number {
  if (/[。！？.!?，,]/.test(ch)) return TYPEWRITER_CONFIG.punctuationPauseMs;
  if (/[\u4e00-\u9fff]/.test(ch)) return TYPEWRITER_CONFIG.chineseIntervalMs;
  return TYPEWRITER_CONFIG.latinIntervalMs;
}

/** 通用打字机队列：后端推片段，前端逐字展示。 */
export function useTypewriterQueue(options?: TypewriterQueueOptions) {
  const [displayText, setDisplayText] = useState(options?.initialText || "");
  const confirmedRef = useRef(options?.initialText || "");
  const queueRef = useRef<string[]>([]);
  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef(0);
  const hiddenRef = useRef(false);

  const pump = useCallback((ts: number) => {
    if (hiddenRef.current) {
      rafRef.current = requestAnimationFrame(pump);
      return;
    }
    const pending = queueRef.current;
    if (pending.length === 0) {
      rafRef.current = null;
      return;
    }
    if (pending.length > TYPEWRITER_CONFIG.flushAt) {
      confirmedRef.current += pending.splice(0).join("");
      setDisplayText(confirmedRef.current);
      rafRef.current = null;
      return;
    }
    const speedUp = pending.length > TYPEWRITER_CONFIG.maxPendingCharacters ? 0.35 : 1;
    const next = pending[0]!;
    const wait = Math.max(options?.minIntervalMs ?? 8, charInterval(next) * speedUp);
    if (ts - lastTickRef.current >= wait) {
      pending.shift();
      confirmedRef.current += next;
      setDisplayText(confirmedRef.current);
      lastTickRef.current = ts;
    }
    rafRef.current = requestAnimationFrame(pump);
  }, [options?.minIntervalMs]);

  const ensurePump = useCallback(() => {
    if (rafRef.current != null) return;
    lastTickRef.current = performance.now();
    rafRef.current = requestAnimationFrame(pump);
  }, [pump]);

  const append = useCallback((text: string) => {
    const chars = Array.from(text || "");
    if (!chars.length) return;
    queueRef.current.push(...chars);
    ensurePump();
  }, [ensurePump]);

  const flush = useCallback(() => {
    if (queueRef.current.length) {
      confirmedRef.current += queueRef.current.splice(0).join("");
      setDisplayText(confirmedRef.current);
    }
  }, []);

  const reset = useCallback((text = "") => {
    queueRef.current = [];
    confirmedRef.current = text;
    setDisplayText(text);
  }, []);

  useEffect(() => {
    const onVis = () => {
      hiddenRef.current = document.hidden;
      if (!document.hidden) ensurePump();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [ensurePump]);

  return {
    displayText,
    append,
    flush,
    reset,
    pendingLength: queueRef.current.length
  };
}

/** 非 React 场景（ClientShell 轮询）用的打字机。 */
export function createTypewriterController(onUpdate: (text: string) => void) {
  let confirmed = "";
  let queue: string[] = [];
  let raf: number | null = null;
  let last = 0;
  let hidden = false;

  const pump = (ts: number) => {
    if (hidden) {
      raf = requestAnimationFrame(pump);
      return;
    }
    if (!queue.length) {
      raf = null;
      return;
    }
    if (queue.length > TYPEWRITER_CONFIG.flushAt) {
      confirmed += queue.splice(0).join("");
      onUpdate(confirmed);
      raf = null;
      return;
    }
    const speedUp = queue.length > TYPEWRITER_CONFIG.maxPendingCharacters ? 0.35 : 1;
    const next = queue[0]!;
    if (ts - last >= charInterval(next) * speedUp) {
      queue.shift();
      confirmed += next;
      onUpdate(confirmed);
      last = ts;
    }
    raf = requestAnimationFrame(pump);
  };

  const ensure = () => {
    if (raf != null) return;
    last = performance.now();
    raf = requestAnimationFrame(pump);
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      hidden = document.hidden;
      if (!hidden) ensure();
    });
  }

  return {
    append(text: string) {
      const chars = Array.from(text || "");
      if (!chars.length) return;
      queue.push(...chars);
      ensure();
    },
    flush() {
      if (queue.length) {
        confirmed += queue.splice(0).join("");
        onUpdate(confirmed);
      }
    },
    reset(text = "") {
      queue = [];
      confirmed = text;
      onUpdate(confirmed);
    },
    get text() {
      return confirmed;
    }
  };
}
