#!/usr/bin/env node
import { buildProgram } from "../cli/program.js";
import { ChatctlError, isChatctlError } from "../core/errors.js";
import { ExitCode } from "../core/exitcodes.js";
import { color, emitJson, isJsonMode, note } from "../cli/output.js";
import { log } from "../core/logger.js";

/**
 * Single place where errors become exit codes and human-readable output, so
 * every command fails the same way: a code a script can branch on, a message a
 * person can read, and a hint saying what to do next.
 */
function reportError(e: unknown): number {
  if (isChatctlError(e)) {
    log.error("command failed", { code: e.code, message: e.message });
    if (isJsonMode()) {
      emitJson(e.toJSON());
    } else {
      note(color.red(`${e.code}: ${e.message}`));
      for (const d of e.details) note(color.dim("  " + d));
      if (e.hint) {
        note("");
        for (const line of e.hint.split("\n")) note(color.cyan(line));
      }
    }
    return e.exitCode;
  }

  const err = e as Error;
  log.error("unexpected failure", { message: err?.message, stack: err?.stack });
  if (isJsonMode()) {
    emitJson({ ok: false, error: { code: "E_INTERNAL", message: err?.message ?? String(e) } });
  } else {
    note(color.red(`Unexpected failure: ${err?.message ?? String(e)}`));
    if (process.env.CHATCTL_DEBUG === "1" && err?.stack) note(color.dim(err.stack));
    else note(color.dim("Re-run with CHATCTL_DEBUG=1 for a stack trace."));
  }
  return ExitCode.USAGE;
}

async function main(): Promise<void> {
  const program = buildProgram();
  program.exitOverride((err) => {
    // commander throws for --help and --version too; those are not failures.
    if (err.code === "commander.helpDisplayed" || err.code === "commander.version" || err.code === "commander.help") {
      process.exit(ExitCode.OK);
    }
    throw new ChatctlError("E_USAGE", err.message.replace(/^error: /, ""));
  });

  try {
    await program.parseAsync(process.argv);
  } catch (e) {
    process.exitCode = reportError(e);
  }
}

main().catch((e) => {
  process.exitCode = reportError(e);
});
