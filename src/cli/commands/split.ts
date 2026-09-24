import { Command } from "commander";
import { writeFileSync } from "node:fs";
import { requireAccount } from "../../accounts/registry.js";
import { runSplit, type SplitJob, type SplitPartSpec } from "../../ops/split.js";
import { fail } from "../../core/errors.js";
import { ExitCode } from "../../core/exitcodes.js";
import type { TargetSelector } from "../../chats/resolve.js";
import { color, emitJson, isJsonMode, note, out } from "../output.js";

interface SplitOpts {
  accountA?: string;
  tabA?: string;
  convA?: string;
  targetA?: string;
  questionA?: string;
  accountB?: string;
  tabB?: string;
  convB?: string;
  targetB?: string;
  questionB?: string;
  synthAccount?: string;
  synthTab?: string;
  synthConv?: string;
  synthTarget?: string;
  question?: string;
  allowPartialSynthesis?: boolean;
  timeout?: number;
  jsonOut?: string;
}

export function splitCommand(): Command {
  return new Command("split")
    .description("send two independent questions to two chats in parallel and collect both answers")
    .option("--account-a <alias>", "account for part A")
    .option("--tab-a <alias>", "chat alias for part A")
    .option("--conv-a <id>", "conversation id for part A")
    .option("--target-a <id>", "CDP target id for part A")
    .option("--question-a <text>", "the prompt for part A")
    .option("--account-b <alias>", "account for part B")
    .option("--tab-b <alias>", "chat alias for part B")
    .option("--conv-b <id>", "conversation id for part B")
    .option("--target-b <id>", "CDP target id for part B")
    .option("--question-b <text>", "the prompt for part B")
    .option("--synth-account <alias>", "account for the synthesis step")
    .option("--synth-tab <alias>", "chat alias for the synthesis step")
    .option("--synth-conv <id>", "conversation id for the synthesis step")
    .option("--synth-target <id>", "CDP target id for the synthesis step")
    .option("--question <text>", "the original question, given to the synthesis for context")
    .option(
      "--allow-partial-synthesis",
      "synthesise even when a part failed (the answer is told to declare the gap)",
    )
    .option("--timeout <ms>", "how long to wait for each answer", (v) => Number.parseInt(v, 10))
    .option("--json-out <file>", "write the full job record to this file")
    .addHelpText(
      "after",
      `
The two questions must be genuinely independent. If part B needs something part
A produces, running them in parallel does not make it faster -- it makes part B
answer without the input it needed.

Nothing is sent until BOTH targets resolve. A half-executed split is worse than
a refused one, because you cannot tell what landed.

With --synth-account a third chat merges both answers. If a part failed, the
synthesis is SKIPPED by default: a merge of one of two analyses reads exactly
like a complete answer and nothing in it warns the reader. Use
--allow-partial-synthesis to run it anyway; the prompt then requires the answer
to state which perspective is missing.

Example:
  chatctl split \\
    --account-a WGonzo1 --tab-a greeting-exchange \\
    --question-a "Untersuche die technischen Vor- und Nachteile lokaler KI-Modelle." \\
    --account-b WGonzo2 --tab-b begruessung \\
    --question-b "Untersuche Kosten, Geschwindigkeit und Wartung." \\
    --json-out /tmp/job.json
`,
    )
    .action(async (o: SplitOpts) => {
      const parts: SplitPartSpec[] = [
        buildPart("a", o.accountA, { tab: o.tabA, conv: o.convA, target: o.targetA }, o.questionA),
        buildPart("b", o.accountB, { tab: o.tabB, conv: o.convB, target: o.targetB }, o.questionB),
      ];

      const synthesis = o.synthAccount
        ? {
            account: requireAccount(o.synthAccount),
            selector: buildSelector("synth", {
              tab: o.synthTab,
              conv: o.synthConv,
              target: o.synthTarget,
            }),
            ...(o.question ? { question: o.question } : {}),
          }
        : undefined;

      const job = await runSplit({
        parts,
        ...(synthesis ? { synthesis } : {}),
        ...(o.allowPartialSynthesis ? { allowPartialSynthesis: true } : {}),
        ...(o.timeout !== undefined ? { timeoutMs: o.timeout } : {}),
      });

      if (o.jsonOut) {
        // The job record carries prompts, answers, aliases and conversation
        // ids -- never cookies, tokens or session data. Keep it that way.
        writeFileSync(o.jsonOut, JSON.stringify(job, null, 2) + "\n", { mode: 0o600 });
      }

      if (isJsonMode()) {
        emitJson({ ok: job.complete, ...job });
      } else {
        render(job);
        if (o.jsonOut) note(color.dim(`\nJob record written to ${o.jsonOut}`));
      }

      // A partial result is not a success, and neither is a synthesis that
      // failed or was skipped. Scripts must be able to branch on both -- a
      // zero exit next to "SYNTHESIS FAILED" is exactly the kind of quiet
      // mismatch this tool exists to avoid.
      const synthesisOk = !job.synthesis || job.synthesis.status === "completed";
      if (!job.complete || !synthesisOk) process.exitCode = ExitCode.GUARD;
    });
}

function buildPart(
  id: string,
  account: string | undefined,
  raw: { tab?: string; conv?: string; target?: string },
  question: string | undefined,
): SplitPartSpec {
  if (!account) fail("E_USAGE", `Part ${id.toUpperCase()} needs --account-${id}.`);
  if (!question) fail("E_USAGE", `Part ${id.toUpperCase()} needs --question-${id}.`);

  return { id, account: requireAccount(account), selector: buildSelector(id, raw), prompt: question };
}

function buildSelector(id: string, raw: { tab?: string; conv?: string; target?: string }): TargetSelector {
  const selector: TargetSelector = {
    ...(raw.target ? { target: raw.target } : {}),
    ...(raw.conv ? { conv: raw.conv } : {}),
    ...(raw.tab ? { tab: raw.tab } : {}),
  };
  if (Object.keys(selector).length === 0) {
    fail("E_USAGE", `"${id}" needs a target: --tab-${id}, --conv-${id} or --target-${id}.`, {
      hint: "A split never falls back to an active chat -- every step says exactly where it goes.",
    });
  }
  return selector;
}

function render(job: SplitJob): void {
  for (const p of job.parts) {
    out("");
    out(color.bold(`===== PART ${p.id.toUpperCase()} =====`));
    if (p.target) {
      out(
        color.dim(
          `account=${p.account}  chat=${p.target.chatAlias ?? "<unaliased>"}  ` +
            `conv=${p.target.conversationId ?? "<unsaved>"}  via=${p.target.resolvedVia}`,
        ),
      );
    } else {
      out(color.dim(`account=${p.account}  (target unresolved)`));
    }
    out("");

    if (p.status === "completed" && p.response) {
      out(p.response);
      if (p.truncated) out(color.yellow("\n(timed out; this answer may be incomplete)"));
    } else if (p.status === "completed") {
      out(color.yellow("(completed, but no answer text was captured)"));
    } else {
      out(color.red(`FAILED  ${p.error?.code}: ${p.error?.message}`));
    }
  }

  const syn = job.synthesis;
  if (syn) {
    out("");
    out(color.bold("===== SYNTHESIS ====="));
    if (syn.target) {
      out(color.dim(`account=${syn.account}  chat=${syn.target.chatAlias ?? "<unaliased>"}  based on: ${syn.basedOn.join(", ") || "nothing"}`));
    }
    out("");
    if (syn.status === "completed" && syn.response) {
      out(syn.response);
      if (syn.truncated) out(color.yellow("\n(timed out; this synthesis may be incomplete)"));
    } else if (syn.status === "skipped") {
      out(color.yellow(`SKIPPED  ${syn.error?.message}`));
    } else {
      out(color.red(`FAILED  ${syn.error?.code}: ${syn.error?.message}`));
    }
  }

  out("");
  out(color.bold("===== SUMMARY ====="));
  for (const p of job.parts) {
    const mark = p.status === "completed" ? (p.truncated ? color.yellow("partial") : color.green("ok")) : color.red("failed");
    out(`  part ${p.id}       ${mark}  ${p.account}`);
  }
  if (syn) {
    const mark =
      syn.status === "completed"
        ? syn.truncated
          ? color.yellow("partial")
          : color.green("ok")
        : syn.status === "skipped"
          ? color.yellow("skipped")
          : color.red("failed");
    out(`  synthesis   ${mark}  ${syn.account}`);
    if (syn.missing.length) out(color.yellow(`             built without: ${syn.missing.join(", ")}`));
  }
  if (!job.complete) {
    out("");
    // Saying which part is missing matters more than the failure itself: a
    // conclusion drawn from half the input is not the answer that was asked for.
    out(color.yellow("This split is incomplete. Treat any conclusion drawn from it accordingly."));
  }
}
