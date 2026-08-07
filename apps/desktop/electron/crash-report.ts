import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";

const MAX_REPORTS = 20;
const MAX_STACK_FRAMES = 20;

export type CrashReportInput = {
  type: "main_exception" | "main_rejection" | "renderer_exception" | "renderer_rejection" | "renderer_crashed" | "child_process_gone" | "previous_run_crashed";
  process: string;
  error_name?: string;
  stack?: string;
  reason?: string;
  exit_code?: number;
};

type StoredCrashReport = CrashReportInput & {
  id: string;
  occurred_at: string;
  app_version: string;
  platform: string;
  electron_version: string;
};

type LastErrorBreadcrumb = {
  at: string;
  type?: string;
  process?: string;
  error_name?: string;
  reason?: string;
  stack?: string;
  location?: string;
};

/**
 * Crash path only records a small, metadata-only JSONL queue.
 * Exception messages are stripped (may contain user content); stack frames /
 * error names / reason codes are kept so admins can see failure location.
 */
export class CrashReportQueue {
  constructor(private readonly options: { userDataPath: () => string; appVersion: () => string; platform: string; electronVersion: string }) {}

  private filePath(): string {
    return path.join(this.options.userDataPath(), "crash-reports.jsonl");
  }

  private lastErrorPath(): string {
    return path.join(this.options.userDataPath(), "crash-last-error.json");
  }

  /** Detects native/forced termination that cannot run JavaScript crash handlers. */
  beginRun(): void {
    const marker = path.join(this.options.userDataPath(), "crash-run-active.json");
    try {
      if (fs.existsSync(marker)) {
        const last = this.readLastError();
        this.record({
          type: "previous_run_crashed",
          process: last?.process || "main",
          reason: last?.reason ? `unclean_exit:${last.reason}` : "unclean_exit",
          error_name: last?.error_name || "UncleanExit",
          stack: last?.stack
        });
      }
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, JSON.stringify({ started_at: new Date().toISOString() }), "utf8");
    } catch { /* no impact on startup */ }
  }

  markCleanExit(): void {
    try { fs.rmSync(path.join(this.options.userDataPath(), "crash-run-active.json"), { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(this.lastErrorPath(), { force: true }); } catch { /* ignore */ }
  }

  record(input: CrashReportInput): void {
    const stack = sanitizeStack(input.stack);
    const location = firstStackLocation(stack);
    const reason = input.reason || location || undefined;
    const report: StoredCrashReport = {
      id: randomUUID(),
      occurred_at: new Date().toISOString(),
      app_version: this.options.appVersion(),
      platform: this.options.platform,
      electron_version: this.options.electronVersion,
      ...input,
      reason,
      stack
    };
    this.writeLastError({
      at: report.occurred_at,
      type: report.type,
      process: report.process,
      error_name: report.error_name,
      reason: report.reason,
      stack: report.stack,
      location
    });
    try {
      fs.mkdirSync(path.dirname(this.filePath()), { recursive: true });
      const existing = this.read();
      // Keep the queue bounded. Rewriting is only necessary when it is full.
      if (existing.length >= MAX_REPORTS) {
        fs.writeFileSync(this.filePath(), [...existing.slice(-(MAX_REPORTS - 1)), report].map((row) => JSON.stringify(row)).join("\n") + "\n", "utf8");
      } else {
        fs.appendFileSync(this.filePath(), `${JSON.stringify(report)}\n`, "utf8");
      }
    } catch {
      // Crash reporting must never affect the application's normal behavior.
    }
  }

  async flush(baseUrl: string, accessToken: string): Promise<void> {
    const reports = this.read();
    if (!reports.length || !accessToken.trim()) return;
    try {
      const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/client-crash-reports`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken.trim()}` },
        body: JSON.stringify({ reports })
      });
      if (!response.ok) return;
      const body = await response.json() as { data?: { accepted_ids?: unknown } };
      const accepted = new Set(Array.isArray(body.data?.accepted_ids) ? body.data.accepted_ids.filter((id): id is string => typeof id === "string") : []);
      if (!accepted.size) return;
      this.write(reports.filter((report) => !accepted.has(report.id)));
    } catch {
      // Offline/failed uploads remain queued for the next authenticated launch.
    }
  }

  private readLastError(): LastErrorBreadcrumb | null {
    try {
      if (!fs.existsSync(this.lastErrorPath())) return null;
      const value = JSON.parse(fs.readFileSync(this.lastErrorPath(), "utf8")) as LastErrorBreadcrumb;
      return value && typeof value === "object" ? value : null;
    } catch {
      return null;
    }
  }

  private writeLastError(value: LastErrorBreadcrumb): void {
    try {
      fs.mkdirSync(path.dirname(this.lastErrorPath()), { recursive: true });
      fs.writeFileSync(this.lastErrorPath(), JSON.stringify(value), "utf8");
    } catch { /* ignore */ }
  }

  private read(): StoredCrashReport[] {
    try {
      if (!fs.existsSync(this.filePath())) return [];
      return fs.readFileSync(this.filePath(), "utf8").split("\n")
        .filter(Boolean)
        .flatMap((line) => {
          try {
            const value = JSON.parse(line) as StoredCrashReport;
            return typeof value.id === "string" && typeof value.type === "string" ? [value] : [];
          } catch { return []; }
        })
        .slice(-MAX_REPORTS);
    } catch { return []; }
  }

  private write(reports: StoredCrashReport[]): void {
    try {
      if (!reports.length) {
        fs.rmSync(this.filePath(), { force: true });
        return;
      }
      fs.writeFileSync(this.filePath(), `${reports.map((row) => JSON.stringify(row)).join("\n")}\n`, "utf8");
    } catch { /* keep queued reports if cleanup fails */ }
  }
}

/** Keep stack frames (file:line) but drop the Error.message first line. */
export function sanitizeStack(stack: string | undefined): string | undefined {
  if (!stack) return undefined;
  const frames = stack.split("\n").filter((line) => /^\s*at\s/.test(line)).slice(0, MAX_STACK_FRAMES);
  return frames.length ? frames.join("\n").slice(0, 4000) : undefined;
}

/** First frame location for quick admin display (no user message content). */
export function firstStackLocation(stack: string | undefined): string | undefined {
  if (!stack) return undefined;
  const line = stack.split("\n").find((l) => /^\s*at\s/.test(l));
  if (!line) return undefined;
  const m =
    line.match(/\((.+):(\d+):(\d+)\)$/)
    || line.match(/at\s+(.+):(\d+):(\d+)$/);
  if (!m) return line.trim().slice(0, 240);
  const file = m[1].replace(/^file:\/\//, "").replace(/\\/g, "/");
  const base = file.split("/").slice(-2).join("/");
  return `${base}:${m[2]}:${m[3]}`.slice(0, 240);
}

/** Safe error_name for non-Error rejection reasons (type only, never stringify values). */
export function crashErrorNameFromReason(reason: unknown): string {
  if (reason instanceof Error) return reason.name || "Error";
  if (reason == null) return "UnhandledRejection";
  return typeof reason;
}
