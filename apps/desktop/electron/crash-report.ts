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

/**
 * Crash path only records a small, metadata-only JSONL queue. It deliberately
 * excludes exception messages because they can contain user supplied content.
 */
export class CrashReportQueue {
  constructor(private readonly options: { userDataPath: () => string; appVersion: () => string; platform: string; electronVersion: string }) {}

  private filePath(): string {
    return path.join(this.options.userDataPath(), "crash-reports.jsonl");
  }

  /** Detects native/forced termination that cannot run JavaScript crash handlers. */
  beginRun(): void {
    const marker = path.join(this.options.userDataPath(), "crash-run-active.json");
    try {
      if (fs.existsSync(marker)) {
        this.record({ type: "previous_run_crashed", process: "main", reason: "unclean_exit" });
      }
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, JSON.stringify({ started_at: new Date().toISOString() }), "utf8");
    } catch { /* no impact on startup */ }
  }

  markCleanExit(): void {
    try { fs.rmSync(path.join(this.options.userDataPath(), "crash-run-active.json"), { force: true }); } catch { /* ignore */ }
  }

  record(input: CrashReportInput): void {
    const report: StoredCrashReport = {
      id: randomUUID(),
      occurred_at: new Date().toISOString(),
      app_version: this.options.appVersion(),
      platform: this.options.platform,
      electron_version: this.options.electronVersion,
      ...input,
      stack: sanitizeStack(input.stack)
    };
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

function sanitizeStack(stack: string | undefined): string | undefined {
  if (!stack) return undefined;
  // The first line often embeds Error.message (and therefore may be user input).
  const frames = stack.split("\n").slice(1).filter((line) => /^\s*at\s/.test(line)).slice(0, MAX_STACK_FRAMES);
  return frames.length ? frames.join("\n").slice(0, 4000) : undefined;
}
