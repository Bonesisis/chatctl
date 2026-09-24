import { withConnection } from "../browser/connect.js";
import { resolveChain } from "../config/selectors.js";
import { loadSelectors } from "../config/load.js";
import { preflight, type GuardStep } from "../guard/preflight.js";
import { ChatctlError, isChatctlError } from "../core/errors.js";
import type { ResolvedAccount } from "../accounts/registry.js";
import type { TargetSelector } from "../chats/resolve.js";

export interface SelectorReport {
  chain: string;
  status: "primary" | "fallback" | "missing";
  selector: string | null;
  matches: number;
}

export interface InspectResult {
  account: string;
  steps: GuardStep[];
  selectors: SelectorReport[];
  url: string | null;
  targetId: string | null;
  conversationId: string | null;
  /**
   * True only when the page is actually a logged-in chat surface. On a login
   * wall or a bot check the chat selectors are *expected* to miss, so the
   * selector report says nothing about UI drift and must not be read as if
   * it did.
   */
  selectorsMeaningful: boolean;
  failures: Array<{ code: string; message: string }>;
}

/**
 * Full diagnostic: runs every guard without aborting on the first failure and
 * reports each selector chain individually.
 *
 * This is the command to run when something breaks. The selector report is the
 * early-warning system for UI drift: a chain answering "fallback" means the
 * primary selector has stopped matching and config/default.selectors.json is
 * due an update before that chain fails outright.
 */
export async function inspect(account: ResolvedAccount, selector: TargetSelector): Promise<InspectResult> {
  return withConnection(account.debugPort, async (conn) => {
    try {
      const pre = await preflight(conn, account, { selector, collectOnly: true });
      const selectors = await reportSelectors(pre.chat.page);
      return {
        account: account.alias,
        steps: pre.steps,
        selectors,
        url: pre.chat.url,
        targetId: pre.chat.targetId,
        conversationId: pre.chat.conversationId,
        selectorsMeaningful: pre.shape.ok,
        failures: pre.failures.map((f) => ({ code: f.code, message: f.message })),
      };
    } catch (e) {
      // Target resolution failing is itself the diagnosis; report it as such
      // rather than letting the command look like a crash.
      const err: ChatctlError | null = isChatctlError(e) ? e : null;
      return {
        account: account.alias,
        steps: [],
        selectors: [],
        url: null,
        targetId: null,
        conversationId: null,
        selectorsMeaningful: false,
        failures: [{ code: err?.code ?? "E_INTERNAL", message: err?.message ?? String(e) }],
      };
    }
  });
}

async function reportSelectors(page: import("playwright-core").Page): Promise<SelectorReport[]> {
  const chains = Object.keys(loadSelectors().chains);
  const out: SelectorReport[] = [];
  for (const chain of chains) {
    const r = await resolveChain(page, chain);
    out.push(
      r.hit
        ? {
            chain,
            status: r.hit.drift ? "fallback" : "primary",
            selector: r.hit.selector,
            matches: r.hit.count,
          }
        : { chain, status: "missing", selector: null, matches: 0 },
    );
  }
  return out;
}
