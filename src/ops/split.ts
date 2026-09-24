import { randomUUID } from "node:crypto";
import { withConnection } from "../browser/connect.js";
import { preflight } from "../guard/preflight.js";
import { waitForSettled } from "../browser/dom.js";
import { withConnection as connectTo } from "../browser/connect.js";
import { log } from "../core/logger.js";
import { send } from "./send.js";
import { ChatctlError, isChatctlError } from "../core/errors.js";
import type { ResolvedAccount } from "../accounts/registry.js";
import type { TargetSelector } from "../chats/resolve.js";

export interface SplitPartSpec {
  /** Stable identifier used in output and in the job file. */
  id: string;
  account: ResolvedAccount;
  selector: TargetSelector;
  prompt: string;
}

export interface ResolvedPart {
  id: string;
  account: string;
  targetId: string;
  conversationId: string | null;
  chatAlias: string | null;
  url: string;
  resolvedVia: string;
}

export type PartStatus = "completed" | "failed" | "skipped";

export interface SplitPartResult {
  id: string;
  account: string;
  /** Present once the target was resolved; null when resolution itself failed. */
  target: ResolvedPart | null;
  prompt: string;
  status: PartStatus;
  response: string | null;
  /** True when the answer was still streaming at the timeout. */
  truncated: boolean;
  error: { code: string; message: string } | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface SynthesisResult {
  account: string;
  target: ResolvedPart | null;
  prompt: string;
  status: PartStatus;
  response: string | null;
  truncated: boolean;
  error: { code: string; message: string } | null;
  /** Which part ids actually fed the synthesis. */
  basedOn: string[];
  /** Part ids that failed and are therefore missing from it. */
  missing: string[];
}

export interface SplitJob {
  jobId: string;
  startedAt: string;
  finishedAt: string;
  parts: SplitPartResult[];
  synthesis: SynthesisResult | null;
  /** True when every part completed. */
  complete: boolean;
}

export interface SynthesisSpec {
  account: ResolvedAccount;
  selector: TargetSelector;
  /** The original question, so the synthesis knows what it is answering. */
  question?: string;
}

export interface RunSplitOptions {
  parts: SplitPartSpec[];
  timeoutMs?: number;
  synthesis?: SynthesisSpec;
  /**
   * Synthesise even when parts failed. Off by default: a synthesis built from
   * one of two analyses reads exactly like a complete answer, and nothing in
   * the text warns the reader that half the input was missing.
   */
  allowPartialSynthesis?: boolean;
}

/**
 * Sends several independent prompts and collects the answers.
 *
 * Two properties this deliberately guarantees:
 *
 * 1. **Nothing is sent until every target resolves.** A validation pass runs
 *    first, across all parts. If part B is ambiguous, part A must not already
 *    be in someone's conversation -- a half-executed job is worse than a
 *    refused one, because the user cannot tell what landed.
 *
 * 2. **A failing part does not take the others down.** Partial failure is the
 *    normal case here, not an edge case: one chat may be logged out, rate
 *    limited or mid-stream. Every part reports its own status, and the caller
 *    decides what a partial result is worth.
 */
export async function runSplit(opts: RunSplitOptions): Promise<SplitJob> {
  const { parts } = opts;
  const jobId = randomUUID();
  const startedAt = new Date().toISOString();

  if (parts.length === 0) {
    throw new ChatctlError("E_USAGE", "A split needs at least one part.");
  }
  const ids = new Set(parts.map((p) => p.id));
  if (ids.size !== parts.length) {
    throw new ChatctlError("E_USAGE", "Part ids must be unique.");
  }
  for (const p of parts) {
    if (!p.prompt.trim()) {
      throw new ChatctlError("E_USAGE", `Part "${p.id}" has an empty prompt.`);
    }
  }

  // --- Pass 1: resolve every target. Nothing is sent in this pass. ---
  const resolved = new Map<string, ResolvedPart>();
  const resolutionErrors: SplitPartResult[] = [];

  for (const part of parts) {
    try {
      resolved.set(part.id, await resolvePart(part));
    } catch (e) {
      const err = toErr(e);
      resolutionErrors.push({
        id: part.id,
        account: part.account.alias,
        target: null,
        prompt: part.prompt,
        status: "failed",
        response: null,
        truncated: false,
        error: err,
        startedAt: null,
        finishedAt: null,
      });
    }
  }

  // The synthesis target belongs in this pass too. Discovering a bad synthesis
  // alias only after both parts have been sent wastes two real conversations
  // and leaves the job half-done -- the exact failure the two-pass design
  // exists to prevent.
  if (opts.synthesis) {
    try {
      await resolvePart({
        id: "synthesis",
        account: opts.synthesis.account,
        selector: opts.synthesis.selector,
        prompt: "probe",
      });
    } catch (e) {
      const err = toErr(e);
      resolutionErrors.push({
        id: "synthesis",
        account: opts.synthesis.account.alias,
        target: null,
        prompt: "",
        status: "failed",
        response: null,
        truncated: false,
        error: err,
        startedAt: null,
        finishedAt: null,
      });
    }
  }

  if (resolutionErrors.length > 0) {
    // Refuse the whole job rather than sending the steps that happen to work.
    const total = parts.length + (opts.synthesis ? 1 : 0);
    throw new ChatctlError(
      "E_NO_TARGET",
      `${resolutionErrors.length} of ${total} steps could not be targeted. Nothing was sent.`,
      {
        details: resolutionErrors.map((r) => `${r.id} (${r.account}): ${r.error?.code} ${r.error?.message}`),
        hint: "Fix the targets and run the split again. No conversation was touched.",
      },
    );
  }

  // --- Pass 2: execute. ---
  //
  // Parts are grouped by account because the per-account lock is exclusive:
  // two sends on one account would make the second fail with E_LOCKED rather
  // than wait. Groups run in parallel, parts within a group in order.
  const byAccount = new Map<string, SplitPartSpec[]>();
  for (const part of parts) {
    const list = byAccount.get(part.account.alias) ?? [];
    list.push(part);
    byAccount.set(part.account.alias, list);
  }

  const results = new Map<string, SplitPartResult>();

  await Promise.all(
    [...byAccount.values()].map(async (group) => {
      for (const part of group) {
        results.set(part.id, await runPart(part, resolved.get(part.id) as ResolvedPart, opts.timeoutMs));
      }
    }),
  );

  const ordered = parts.map((p) => results.get(p.id) as SplitPartResult);
  const complete = ordered.every((r) => r.status === "completed");

  let synthesis: SynthesisResult | null = null;
  if (opts.synthesis) {
    synthesis = await runSynthesis(opts.synthesis, ordered, opts.allowPartialSynthesis ?? false, opts.timeoutMs);
  }

  return {
    jobId,
    startedAt,
    finishedAt: new Date().toISOString(),
    parts: ordered,
    synthesis,
    complete,
  };
}

export type SynthesisGate =
  | { run: true }
  | { run: false; code: "E_USAGE" | "E_NO_TARGET"; message: string };

/**
 * Whether a synthesis may run at all.
 *
 * Pure, because this is the decision that determines whether a reader is handed
 * a confident-sounding answer built on half the evidence. A synthesis of one of
 * two analyses is textually indistinguishable from a complete one, so the
 * default is to refuse and say why.
 */
export function synthesisGate(
  parts: SplitPartResult[],
  usableCount: number,
  missing: string[],
  allowPartial: boolean,
): SynthesisGate {
  if (usableCount === 0) {
    return { run: false, code: "E_NO_TARGET", message: "Synthesis skipped: no part produced an answer to synthesise." };
  }
  if (missing.length > 0 && !allowPartial) {
    return {
      run: false,
      code: "E_USAGE",
      message:
        `Synthesis skipped: ${missing.length} of ${parts.length} parts did not produce an answer ` +
        `(${missing.join(", ")}). Pass --allow-partial-synthesis to synthesise anyway.`,
    };
  }
  return { run: true };
}

async function runSynthesis(
  spec: SynthesisSpec,
  parts: SplitPartResult[],
  allowPartial: boolean,
  timeoutMs: number | undefined,
): Promise<SynthesisResult> {
  const usable = parts.filter((p) => p.status === "completed" && p.response);
  const missing = parts.filter((p) => !(p.status === "completed" && p.response)).map((p) => p.id);
  const prompt = buildSynthesisPrompt(spec.question ?? null, usable, missing);

  const base = {
    account: spec.account.alias,
    prompt,
    basedOn: usable.map((p) => p.id),
    missing,
  };

  const gate = synthesisGate(parts, usable.length, missing, allowPartial);
  if (!gate.run) {
    return {
      ...base,
      target: null,
      status: "skipped",
      response: null,
      truncated: false,
      error: { code: gate.code, message: gate.message },
    };
  }

  // The synthesis often targets a chat that just answered one of the parts, so
  // it can still be generating. That is not a conflict to refuse -- it is this
  // job's own previous step finishing. Wait for it, bounded, then resolve.
  await waitForTargetIdle(spec, timeoutMs);

  let target: ResolvedPart;
  try {
    target = await resolvePart({ id: "synthesis", account: spec.account, selector: spec.selector, prompt });
  } catch (e) {
    return { ...base, target: null, status: "failed", response: null, truncated: false, error: toErr(e) };
  }

  try {
    const r = await send({
      account: spec.account,
      selector: { target: target.targetId },
      message: prompt,
      wait: true,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
    return {
      ...base,
      target,
      status: "completed",
      response: r.answer?.text ?? null,
      truncated: !r.settled,
      error: null,
    };
  } catch (e) {
    return { ...base, target, status: "failed", response: null, truncated: false, error: toErr(e) };
  }
}

/**
 * The synthesis prompt.
 *
 * Two instructions carry the weight: do not invent anything absent from the
 * inputs, and state contradictions rather than smoothing them over. A merge
 * that quietly resolves a disagreement produces text that reads more confident
 * than the evidence behind it.
 *
 * When parts are missing, the prompt says so explicitly and requires the answer
 * to say so too. Otherwise a synthesis of half the input is indistinguishable
 * from a complete one.
 */
export function buildSynthesisPrompt(
  question: string | null,
  usable: SplitPartResult[],
  missing: string[],
): string {
  const lines: string[] = [
    "Du bist der Synthese-Agent.",
    "",
    `Du erhältst ${usable.length} unabhängige Analysen zur selben Hauptfrage. Führe sie zu einer einzigen Antwort zusammen.`,
  ];

  if (question) lines.push("", "HAUPTFRAGE:", question);

  const truncated = usable.filter((p) => p.truncated).map((p) => p.id);
  if (truncated.length > 0) {
    lines.push(
      "",
      `WICHTIG: Die Analyse(n) ${truncated.join(", ")} wurden abgeschnitten und sind unvollständig. ` +
        "Sage in deiner Antwort, dass diese Grundlage unvollständig ist.",
    );
  }

  if (missing.length > 0) {
    lines.push(
      "",
      `WICHTIG: ${missing.length} Teilanalyse(n) fehlen (${missing.join(", ")}). ` +
        "Sie konnten nicht erstellt werden. Deine Antwort MUSS am Anfang deutlich sagen, " +
        "dass sie auf unvollständiger Grundlage beruht, und benennen, welcher Blickwinkel fehlt.",
    );
  }

  lines.push(
    "",
    "REGELN:",
    "- Entferne Dopplungen.",
    "- Erhalte wichtige Details.",
    "- Erfinde nichts, was in keiner Analyse steht.",
    "- Kennzeichne Widersprüche ausdrücklich, statt sie zu glätten.",
    "- Trenne Fakten, Einschätzungen und Empfehlungen.",
    "- Gib eine klare praktische Empfehlung.",
    "- Wenn die Grundlage unvollständig ist, sage das offen.",
    "",
    "STRUKTUR:",
    "1. Gemeinsame Antwort",
    ...usable.map((p, i) => `${i + 2}. Wichtigste Erkenntnisse aus Analyse ${p.id.toUpperCase()}`),
    `${usable.length + 2}. Übereinstimmungen`,
    `${usable.length + 3}. Widersprüche oder Unsicherheiten`,
    `${usable.length + 4}. Konkrete Empfehlung`,
  );

  for (const p of usable) {
    lines.push("", `===== ANALYSE ${p.id.toUpperCase()} =====`);
    // A truncated analysis is an answer that stopped mid-thought. Passing it in
    // unmarked lets the synthesis treat a cut-off sentence as a conclusion.
    if (p.truncated) {
      lines.push("HINWEIS: Diese Analyse wurde abgeschnitten und ist unvollständig. Behandle sie entsprechend.");
    }
    lines.push(`Frage war: ${p.prompt}`, "", p.response ?? "");
  }

  return lines.join("\n");
}

/** Full guard chain, but no action. Confirms the part is sendable. */
async function resolvePart(part: SplitPartSpec): Promise<ResolvedPart> {
  return withConnection(part.account.debugPort, async (conn) => {
    const pre = await preflight(conn, part.account, { selector: part.selector, requireIdle: true });
    return {
      id: part.id,
      account: part.account.alias,
      targetId: pre.chat.targetId,
      conversationId: pre.chat.conversationId,
      chatAlias: pre.chat.alias,
      url: pre.chat.url,
      resolvedVia: `${pre.resolution.trace.via}="${pre.resolution.trace.input}"`,
    };
  });
}

async function runPart(
  part: SplitPartSpec,
  target: ResolvedPart,
  timeoutMs: number | undefined,
): Promise<SplitPartResult> {
  const startedAt = new Date().toISOString();
  const base = {
    id: part.id,
    account: part.account.alias,
    target,
    prompt: part.prompt,
    startedAt,
  };

  try {
    const r = await send({
      account: part.account,
      // Pin to the exact tab resolved in pass 1. Re-resolving by alias here
      // could land on a different tab if one was opened in between.
      selector: { target: target.targetId },
      message: part.prompt,
      wait: true,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });

    return {
      ...base,
      status: "completed",
      response: r.answer?.text ?? null,
      truncated: !r.settled,
      error: null,
      finishedAt: new Date().toISOString(),
    };
  } catch (e) {
    return {
      ...base,
      status: "failed",
      response: null,
      truncated: false,
      error: toErr(e),
      finishedAt: new Date().toISOString(),
    };
  }
}

function toErr(e: unknown): { code: string; message: string } {
  return isChatctlError(e)
    ? { code: e.code, message: e.message }
    : { code: "E_INTERNAL", message: e instanceof Error ? e.message : String(e) };
}

/**
 * Waits for the synthesis target to stop generating.
 *
 * Bounded and best-effort: failing to settle here is not fatal, because the
 * guard chain runs immediately afterwards and will refuse with E_BUSY anyway.
 * This only removes the self-inflicted collision where the synthesis targets
 * the same chat that just produced part A.
 */
async function waitForTargetIdle(spec: SynthesisSpec, timeoutMs: number | undefined): Promise<void> {
  try {
    await connectTo(spec.account.debugPort, async (conn) => {
      const pre = await preflight(conn, spec.account, { selector: spec.selector });
      const r = await waitForSettled(pre.chat.page, Math.min(timeoutMs ?? 60_000, 60_000));
      if (!r.settled) log.warn("synthesis target still busy after waiting", { account: spec.account.alias });
    });
  } catch (e) {
    log.debug("could not pre-settle the synthesis target", { error: String(e) });
  }
}
