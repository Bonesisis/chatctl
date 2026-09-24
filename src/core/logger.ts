import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error";

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let logFile: string | null = null;
let minLevel: LogLevel = (process.env.CHATCTL_LOG_LEVEL as LogLevel) ?? "info";

export function configureLogger(opts: { file?: string; level?: LogLevel }): void {
  if (opts.file) logFile = opts.file;
  if (opts.level) minLevel = opts.level;
}

/**
 * Logs are NDJSON on disk and stay off stdout entirely, so `--json` output is
 * never polluted. Failing to write a log line must never break a command.
 */
function write(level: LogLevel, msg: string, fields?: Record<string, unknown>): void {
  if (ORDER[level] < ORDER[minLevel]) return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
  if (logFile) {
    try {
      mkdirSync(dirname(logFile), { recursive: true });
      appendFileSync(logFile, line + "\n", { mode: 0o600 });
    } catch {
      /* logging must never be fatal */
    }
  }
  if (process.env.CHATCTL_LOG_STDERR === "1") process.stderr.write(line + "\n");
}

export const log = {
  debug: (m: string, f?: Record<string, unknown>) => write("debug", m, f),
  info: (m: string, f?: Record<string, unknown>) => write("info", m, f),
  warn: (m: string, f?: Record<string, unknown>) => write("warn", m, f),
  error: (m: string, f?: Record<string, unknown>) => write("error", m, f),
};
