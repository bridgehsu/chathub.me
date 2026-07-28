import type { SpeechTaskStatus } from "./types.js";

/** 任务状态机：集中校验合法迁移，避免各 Service 随意改 status。 */
const ALLOWED: Record<SpeechTaskStatus, SpeechTaskStatus[]> = {
  queued: ["uploading", "normalizing", "cancelled", "failed"],
  uploading: ["normalizing", "cancelled", "failed"],
  normalizing: ["segmenting", "cancelled", "failed"],
  segmenting: ["processing", "cancelled", "failed"],
  processing: ["partially_completed", "completed", "cancelled", "failed"],
  partially_completed: ["processing", "completed", "cancelled", "failed"],
  completed: [],
  failed: ["queued", "processing"],
  cancelled: []
};

export class SpeechTaskStateMachine {
  canTransition(current: SpeechTaskStatus, next: SpeechTaskStatus): boolean {
    if (current === next) return true;
    return (ALLOWED[current] || []).includes(next);
  }

  assertTransition(current: SpeechTaskStatus, next: SpeechTaskStatus): void {
    if (!this.canTransition(current, next)) {
      throw new Error(`invalid_speech_status_transition:${current}->${next}`);
    }
  }
}

export const speechTaskStateMachine = new SpeechTaskStateMachine();
