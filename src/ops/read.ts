import { withConnection } from "../browser/connect.js";
import { isStreaming, lastMessage, rawHtml, waitForSettled, type MessageSnapshot } from "../browser/dom.js";
import { resolveChain, timings } from "../config/selectors.js";
import { preflight, type PreflightResult } from "../guard/preflight.js";
import type { ResolvedAccount } from "../accounts/registry.js";
import type { TargetSelector } from "../chats/resolve.js";

export interface ReadOptions {
  account: ResolvedAccount;
  selector: TargetSelector;
  /** Block until the response finishes instead of returning a partial one. */
  wait?: boolean;
  timeoutMs?: number;
  includeHtml?: boolean;
}

export interface ReadResult {
  preflight: PreflightResult;
  message: MessageSnapshot | null;
  streaming: boolean;
  settled: boolean;
  html: string | null;
}

/**
 * Reads the latest assistant turn. Without --wait this returns whatever is on
 * screen right now, explicitly flagged as `streaming` when the answer is still
 * being written, so a caller can tell a partial answer from a finished one.
 */
export async function read(opts: ReadOptions): Promise<ReadResult> {
  const { account } = opts;
  return withConnection(account.debugPort, async (conn) => {
    const pre = await preflight(conn, account, { selector: opts.selector });
    const page = pre.chat.page;

    let settled = false;
    let message: MessageSnapshot | null;

    if (opts.wait) {
      const r = await waitForSettled(page, opts.timeoutMs ?? timings().defaultReadTimeoutMs);
      settled = r.settled;
      message = r.snapshot;
    } else {
      message = await lastMessage(page, "assistant");
    }

    const streaming = await isStreaming(page);

    let html: string | null = null;
    if (opts.includeHtml) {
      const r = await resolveChain(page, "assistantMessage");
      if (r.hit) {
        const count = await r.locator.count();
        if (count > 0) html = await rawHtml(r.locator.nth(count - 1));
      }
    }

    return { preflight: pre, message, streaming, settled, html };
  });
}
