import { randomUUID } from "node:crypto";
import { withConnection } from "../browser/connect.js";
import { preflight } from "../guard/preflight.js";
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

export interface SplitJob {
  jobId: string;
  startedAt: string;
  finishedAt: string;
  parts: SplitPartResult[];
  /** True when every part completed. */
  complete: boolean;
}

export interface RunSplitOptions {
  parts: SplitPartSpec[];
  timeoutMs?: number;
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

  if (resolutionErrors.length > 0) {
    // Refuse the whole job rather than sending the parts that happen to work.
    throw new ChatctlError(
      "E_NO_TARGET",
      `${resolutionErrors.length} of ${parts.length} parts could not be targeted. Nothing was sent.`,
      {
        details: resolutionErrors.map((r) => `part ${r.id} (${r.account}): ${r.error?.code} ${r.error?.message}`),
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

  return {
    jobId,
    startedAt,
    finishedAt: new Date().toISOString(),
    parts: ordered,
    complete: ordered.every((r) => r.status === "completed"),
  };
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
