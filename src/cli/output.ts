import pc from "picocolors";
import type { GuardStep } from "../guard/preflight.js";
import type { ResolvedAccount } from "../accounts/registry.js";
import type { ChatTarget } from "../chats/model.js";
import { contractTilde } from "../config/paths.js";

const ANSI_PATTERN = new RegExp("\\u001b\\[[0-9;]*m", "g");
const ARROW = "▸";
const CHECK = "✓";
const CROSS = "✗";
const ELLIPSIS = "…";

let jsonMode = false;
let quietBanner = false;

export function setJsonMode(on: boolean): void {
  jsonMode = on;
}
export function setQuietBanner(on: boolean): void {
  quietBanner = on;
}
export function isJsonMode(): boolean {
  return jsonMode;
}

/** stdout carries the payload. Everything else goes to stderr so `--json` stays pipeable. */
export function out(s: string): void {
  process.stdout.write(s + "\n");
}
export function note(s: string): void {
  process.stderr.write(s + "\n");
}

export function emitJson(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
}

/**
 * The target banner. Printed before every command that touches a browser so it
 * is always visible which account, profile and chat were used -- the answer to
 * "are you sure it went to the right place?" should never require guessing.
 */
export function banner(account: ResolvedAccount, pid: number | null, chat?: ChatTarget, via?: string): void {
  if (quietBanner) return;
  const a = [
    `account=${pc.bold(account.alias)}`,
    `profile=${contractTilde(account.profileDir)}`,
    `port=${account.debugPort}`,
    pid ? `pid=${pid}` : null,
  ]
    .filter(Boolean)
    .join("  ");
  note(pc.dim(ARROW + " ") + a);

  if (chat) {
    const c = [
      chat.alias ? `chat=${pc.bold(chat.alias)}` : "chat=<unaliased>",
      `conv=${chat.conversationId ?? "<unsaved>"}`,
      `target=${chat.targetId.slice(0, 12)}`,
      via ? `via=${via}` : null,
    ]
      .filter(Boolean)
      .join("  ");
    note(pc.dim(ARROW + " ") + c);
    note(pc.dim(ARROW + " ") + `url=${chat.url}`);
  }
}

export interface Column<T> {
  header: string;
  get: (row: T) => string;
  align?: "left" | "right";
}

/** Minimal fixed-width table. No dependency, no wrapping surprises in narrow terminals. */
export function table<T>(rows: T[], cols: Column<T>[]): string {
  if (rows.length === 0) return pc.dim("(none)");
  const cells = rows.map((r) => cols.map((c) => c.get(r) ?? ""));
  const widths = cols.map((c, i) => Math.max(stripLen(c.header), ...cells.map((row) => stripLen(row[i] ?? ""))));

  const line = (values: string[]) =>
    values
      .map((v, i) => {
        const w = widths[i] ?? 0;
        const pad = " ".repeat(Math.max(0, w - stripLen(v)));
        return cols[i]?.align === "right" ? pad + v : v + pad;
      })
      .join("  ")
      .trimEnd();

  return [pc.dim(line(cols.map((c) => c.header))), ...cells.map((c) => line(c))].join("\n");
}

/** Column widths must ignore color escapes, or coloured cells break alignment. */
function stripLen(s: string): number {
  return s.replace(ANSI_PATTERN, "").length;
}

export function guardTable(steps: GuardStep[]): string {
  return table(steps, [
    { header: "", get: (s) => statusGlyph(s.status) },
    { header: "ID", get: (s) => s.id },
    { header: "CHECK", get: (s) => s.name },
    { header: "DETAIL", get: (s) => s.detail },
  ]);
}

export function statusGlyph(status: string): string {
  switch (status) {
    case "pass":
    case "ok":
    case "primary":
      return pc.green(CHECK);
    case "warn":
    case "fallback":
      return pc.yellow("!");
    case "fail":
    case "missing":
      return pc.red(CROSS);
    default:
      return pc.dim("-");
  }
}

export function truncate(s: string, n: number): string {
  const one = (s ?? "").replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + ELLIPSIS : one;
}

export const color = pc;
