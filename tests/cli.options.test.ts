import { describe, expect, it } from "vitest";
import type { Command } from "commander";
import { buildProgram } from "../src/cli/program.js";

/**
 * Regression guard for a bug that silently dropped user input.
 *
 * `--conv` and `--target` are declared as global options (they mean "which
 * chat"). When a subcommand declares the same long flag, commander lets the
 * program-level option win, so the subcommand's handler reads `undefined` and
 * the value the user typed vanishes without any error.
 *
 * `chatctl chat alias probe --conv <id>` hit exactly this: it reported
 * "Specify what to bind" while the id sat in the global options object.
 *
 * Every collision must therefore be deliberate, and its handler must read the
 * global value as a fallback. This test fails when a new subcommand introduces
 * a collision that nobody has thought about.
 */

const program = buildProgram();

const globalLongFlags = new Set(
  program.options.map((o) => o.long).filter((l): l is string => Boolean(l)),
);

function collect(cmd: Command, path: string[] = []): Array<{ command: string; flag: string }> {
  const out: Array<{ command: string; flag: string }> = [];
  for (const sub of cmd.commands as Command[]) {
    const here = [...path, sub.name()];
    for (const opt of sub.options) {
      if (opt.long && globalLongFlags.has(opt.long)) {
        out.push({ command: here.join(" "), flag: opt.long });
      }
    }
    out.push(...collect(sub, here));
  }
  return out;
}

/** Collisions whose handlers explicitly fall back to the global value. */
const HANDLED = new Set([
  "chat alias --conv",
  "chat alias --target",
  "chat open --conv",
  "find-tab --conv",
]);

describe("CLI option wiring", () => {
  it("declares the global target selectors", () => {
    for (const flag of ["--account", "--tab", "--conv", "--target", "--json", "--quiet"]) {
      expect(globalLongFlags.has(flag), flag).toBe(true);
    }
  });

  it("has no unhandled collision between a subcommand option and a global one", () => {
    const unhandled = collect(program)
      .map((c) => `${c.command} ${c.flag}`)
      .filter((c) => !HANDLED.has(c));
    expect(
      unhandled,
      "These subcommand options are shadowed by a global option of the same name.\n" +
        "Either rename them, or read the global value as a fallback and add them to HANDLED.",
    ).toEqual([]);
  });

  it("keeps every known collision actually present, so HANDLED cannot rot", () => {
    const found = new Set(collect(program).map((c) => `${c.command} ${c.flag}`));
    for (const entry of HANDLED) {
      expect(found.has(entry), `${entry} is listed as handled but no longer exists`).toBe(true);
    }
  });

  it("gives every command a description", () => {
    const walk = (cmd: Command, path: string[] = []): string[] => {
      const missing: string[] = [];
      for (const sub of cmd.commands as Command[]) {
        const here = [...path, sub.name()];
        if (!sub.description()) missing.push(here.join(" "));
        missing.push(...walk(sub, here));
      }
      return missing;
    };
    expect(walk(program)).toEqual([]);
  });
});
