import { describe, expect, it } from "vitest";
import { buildProgram } from "../src/cli/program.js";
import type { Command } from "commander";

/**
 * The split command's own wiring. The orchestration in ops/split.ts needs two
 * live browsers, so it is verified by hand; what IS testable here is that the
 * CLI surface cannot drift into an ambiguous shape.
 */
function find(program: Command, name: string): Command {
  const cmd = (program.commands as Command[]).find((c) => c.name() === name);
  if (!cmd) throw new Error(`no command ${name}`);
  return cmd;
}

const program = buildProgram();
const split = find(program, "split");

describe("split command surface", () => {
  it("offers all three target selectors for each part", () => {
    const longs = split.options.map((o) => o.long);
    for (const id of ["a", "b"]) {
      for (const kind of ["tab", "conv", "target"]) {
        expect(longs, `--${kind}-${id}`).toContain(`--${kind}-${id}`);
      }
      expect(longs).toContain(`--account-${id}`);
      expect(longs).toContain(`--question-${id}`);
    }
  });

  /**
   * The per-part flags are deliberately NOT named --conv/--target, which are
   * global. A same-named option would be shadowed by the global one and the
   * value would vanish silently -- the bug already hit once on `chat alias`.
   */
  it("does not collide with the global target selectors", () => {
    const globals = new Set(program.options.map((o) => o.long));
    for (const o of split.options) {
      expect(globals.has(o.long as string), `${o.long} collides with a global option`).toBe(false);
    }
  });

  it("documents the independence requirement in its help", () => {
    const help = split.helpInformation();
    expect(help.toLowerCase()).toContain("independent");
  });
});
